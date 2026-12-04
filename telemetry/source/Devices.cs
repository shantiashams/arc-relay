using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Net.NetworkInformation;
using System.Threading;
using Windows.Devices.Bluetooth;
using Windows.Devices.Enumeration;
using Windows.Media.Devices;
using Windows.Networking.Connectivity;

namespace ArcRelay {
    // Device identifiers stay inside the process. The wallpaper receives display names and transitions.
    internal sealed class Devices : IDisposable {
        const string Connected = "System.Devices.Aep.IsConnected";
        const string Address = "System.Devices.Aep.DeviceAddress";
        const string Container = "System.Devices.ContainerId";
        const string UsbSelector = "System.Devices.InterfaceClassGuid:=\"{A5DCBF10-6530-11D2-901F-00C04FB951ED}\" AND System.Devices.InterfaceEnabled:=System.StructuredQueryType.Boolean#True";
        readonly object gate = new object();
        internal static readonly string StreamId = Guid.NewGuid().ToString("N");
        readonly Queue<object> events = new Queue<object>();
        readonly Dictionary<string,Source> active = new Dictionary<string,Source>();
        readonly List<Source> pending = new List<Source>();
        readonly Dictionary<string,string> routes = new Dictionary<string,string>();
        Dictionary<string,string> wifi;
        HashSet<string> namedWifi;
        Dictionary<Guid,EthernetLink> ethernet;
        bool? charger;
        DateTime previousLinkSample;
        DateTime nextRetry;
        static long latestId;
        bool disposed;

        sealed class Source {
            public string slot, kind;
            public DeviceWatcher watcher;
            public bool ready, stopped;
            public readonly Dictionary<string,DeviceInformation> items = new Dictionary<string,DeviceInformation>(StringComparer.OrdinalIgnoreCase);
        }
        static string Property(DeviceInformation item, string key) {
            object v;
            return item.Properties.TryGetValue(key,out v) && v!=null ? v.ToString() : null;
        }
        static string DisplayName(string value,string fallback) {
            if(String.IsNullOrWhiteSpace(value)) return fallback;
            var clean=new string(value.Where(c=>!Char.IsControl(c)).Take(100).ToArray()).Trim();
            return clean.Length>0?clean:fallback;
        }
        static Dictionary<string,string> Map() {
            return new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
        }
        Dictionary<string,string> Inventory(string kind) {
            var result=Map();
            foreach(var s in active.Values.Where(x=>x.ready && !x.stopped && x.kind==kind)) {
                foreach(var item in s.items.Values) {
                    string id=item.Id, name=item.Name;
                    if(kind=="bluetooth") {
                        if(!String.Equals(Property(item,Connected),"True",StringComparison.OrdinalIgnoreCase)) continue;
                        id=Property(item,Address)??id;
                    } else if(kind=="usb") {
                        if(id.IndexOf("#VID_",StringComparison.OrdinalIgnoreCase)<0) continue;
                        string container=Property(item,Container);
                        if(!String.IsNullOrEmpty(container) && container!="00000000-0000-0000-ffff-ffffffffffff" && container!=Guid.Empty.ToString()) id=container;
                        if(String.IsNullOrEmpty(name) || name.StartsWith(Environment.MachineName,StringComparison.OrdinalIgnoreCase)) name="USB device";
                    }
                    result[id]=DisplayName(name,kind+" device");
                }
            }
            return result;
        }
        void Emit(string kind,string action,string name) {
            events.Enqueue(new {id=++latestId,timeMs=RecordedSample.Milliseconds(DateTime.UtcNow),kind,action,name});
            while(events.Count>64) events.Dequeue();
        }
        void Compare(string kind,Dictionary<string,string> before,Dictionary<string,string> after) {
            foreach(var p in before) if(!after.ContainsKey(p.Key)) Emit(kind,"disconnected",p.Value);
            foreach(var p in after) if(!before.ContainsKey(p.Key)) Emit(kind,"connected",p.Value);
        }
        void Change(Source s,Action mutation) {
            lock(gate) {
                if(disposed || s.stopped) return;
                Source live;
                bool announce=s.ready && active.TryGetValue(s.slot,out live) && live==s;
                var before=announce?Inventory(s.kind):null;
                mutation();
                if(announce) Compare(s.kind,before,Inventory(s.kind));
            }
        }
        static void Stop(Source s) {
            try {
                var status=s.watcher.Status;
                if(status==DeviceWatcherStatus.Started || status==DeviceWatcherStatus.EnumerationCompleted) s.watcher.Stop();
            } catch(Exception) { /* The OS may already have stopped the watcher. */ }
        }
        void Ready(Source s) {
            Source old=null;
            lock(gate) {
                if(disposed || s.stopped || !pending.Remove(s)) return;
                bool reconcile=active.TryGetValue(s.slot,out old) && !old.stopped;
                var before=reconcile?Inventory(s.kind):null;
                active[s.slot]=s;s.ready=true;
                if(reconcile) Compare(s.kind,before,Inventory(s.kind));
                Monitor.PulseAll(gate);
            }
            if(old!=null) Stop(old);
        }
        void Begin(string slot,string kind,Func<DeviceWatcher> create) {
            var s=new Source {slot=slot,kind=kind};
            try {
                s.watcher=create();
                s.watcher.Added+=(w,i)=>Change(s,()=>s.items[i.Id]=i);
                s.watcher.Removed+=(w,i)=>Change(s,()=>s.items.Remove(i.Id));
                s.watcher.Updated+=(w,u)=>Change(s,()=>{
                    DeviceInformation i;
                    if(s.items.TryGetValue(u.Id,out i)) {
                        try {i.Update(u);} catch(System.Runtime.InteropServices.COMException) {}
                    }
                });
                s.watcher.EnumerationCompleted+=(w,a)=>Ready(s);
                s.watcher.Stopped+=(w,a)=>{lock(gate){s.stopped=true;pending.Remove(s);Monitor.PulseAll(gate);}};
                lock(gate) pending.Add(s);
                s.watcher.Start();
            } catch(Exception) { lock(gate) {s.stopped=true;pending.Remove(s);} }
        }
        public void Rescan() {
            // Keep the old watchers live until Windows finishes enumerating their replacements.
            Source[] obsolete;
            lock(gate) {obsolete=pending.ToArray();pending.Clear();}
            foreach(var s in obsolete) Stop(s);
            Begin("usb","usb",()=>DeviceInformation.CreateWatcher(UsbSelector,new[]{Container}));
            Begin("render","audio",()=>DeviceInformation.CreateWatcher(MediaDevice.GetAudioRenderSelector()));
            Begin("capture","audio",()=>DeviceInformation.CreateWatcher(MediaDevice.GetAudioCaptureSelector()));
            var properties=new[]{Address,Connected};
            Begin("classic","bluetooth",()=>DeviceInformation.CreateWatcher(
                BluetoothDevice.GetDeviceSelectorFromConnectionStatus(BluetoothConnectionStatus.Connected),properties,DeviceInformationKind.AssociationEndpoint));
            Begin("le","bluetooth",()=>DeviceInformation.CreateWatcher(
                BluetoothLEDevice.GetDeviceSelectorFromConnectionStatus(BluetoothConnectionStatus.Connected),properties,DeviceInformationKind.AssociationEndpoint));
            var watch=Stopwatch.StartNew();
            lock(gate) {
                while(pending.Count>0 && watch.ElapsedMilliseconds<2200) Monitor.Wait(gate,Math.Max(1,2200-(int)watch.ElapsedMilliseconds));
                nextRetry=DateTime.UtcNow.AddMinutes(1);
            }
        }
        void ReadWifi() {
            try {
                var current=Map();
                var names=Map();
                try {
                    foreach(var profile in Windows.Networking.Connectivity.NetworkInformation.GetConnectionProfiles()) {
                        if(!profile.IsWlanConnectionProfile || profile.GetNetworkConnectivityLevel()==NetworkConnectivityLevel.None) continue;
                        var adapter=profile.NetworkAdapter;
                        if(adapter!=null) names[adapter.NetworkAdapterId.ToString()]=DisplayName(profile.ProfileName,"Wi-Fi network");
                    }
                } catch(Exception) { /* Windows can restrict profile names. The link stays observable. */ }
                foreach(var adapter in NetworkInterface.GetAllNetworkInterfaces()) {
                    if(adapter.NetworkInterfaceType!=NetworkInterfaceType.Wireless80211 || adapter.OperationalStatus!=OperationalStatus.Up) continue;
                    string id=adapter.Id.Trim('{','}');
                    string name;
                    if(!names.TryGetValue(id,out name)) name=DisplayName(adapter.Name,"Wi-Fi network");
                    current[id]=name;
                }
                lock(gate) {
                    if(wifi!=null) {
                        Compare("wifi",wifi,current);
                        foreach(var p in current) {
                            string previous;
                            if(namedWifi.Contains(p.Key) && names.ContainsKey(p.Key) && wifi.TryGetValue(p.Key,out previous) && previous!=p.Value) {
                                Emit("wifi","disconnected",previous);
                                Emit("wifi","connected",p.Value);
                            }
                        }
                    }
                    wifi=current;
                    namedWifi=new HashSet<string>(names.Keys,StringComparer.OrdinalIgnoreCase);
                }
            } catch(Exception) {lock(gate) wifi=null;}
        }
        void ReadRoute(string slot,Func<string> get) {
            try {
                string now=get()??"";
                lock(gate) {
                    Source source;
                    if(!active.TryGetValue(slot,out source) || source.stopped) {routes.Remove(slot);return;}
                    string old;
                    if(routes.TryGetValue(slot,out old) && !String.Equals(old,now,StringComparison.OrdinalIgnoreCase) && now.Length>0) {
                        DeviceInformation item;
                        var name=source.items.TryGetValue(now,out item)?item.Name:null;
                        Emit("audio","selected",DisplayName(name,slot=="render"?"Default audio output":"Default audio input"));
                    }
                    routes[slot]=now;
                }
            } catch(Exception) {lock(gate) routes.Remove(slot);}
        }
        int? Count(string kind,int expected) {
            return active.Values.Count(s=>s.kind==kind && s.ready && !s.stopped)==expected?(int?)Inventory(kind).Count:null;
        }
        void ObserveLinks(DateTime now,Dictionary<Guid,EthernetLink> current,bool? ac) {
            // The first sample after start, sleep or a failed read establishes a baseline.
            var interval=now-previousLinkSample;
            var nextBaseline=current;
            if(interval>TimeSpan.Zero && interval<=TimeSpan.FromSeconds(12)) {
                if(ethernet!=null && current!=null) {
                    foreach(var p in ethernet) {
                        EthernetLink next;
                        if(p.Value.Connected==true && (!current.TryGetValue(p.Key,out next) || next.Connected==false))
                            Emit("ethernet","disconnected",DisplayName(p.Value.Name,"Ethernet adapter"));
                    }
                    foreach(var p in current) {
                        EthernetLink prior;
                        bool existed=ethernet.TryGetValue(p.Key,out prior);
                        if(p.Value.Connected==true && (!existed || prior.Connected==false))
                            Emit("ethernet","connected",DisplayName(p.Value.Name,"Ethernet adapter"));
                        if(!p.Value.Connected.HasValue) {
                            // Cable negotiation can briefly return unknown between two confirmed states.
                            if(nextBaseline==current) nextBaseline=new Dictionary<Guid,EthernetLink>(current);
                            nextBaseline[p.Key]=existed?prior:new EthernetLink {Name=p.Value.Name,Connected=false};
                        }
                    }
                }
                if(ac.HasValue && charger.HasValue && ac!=charger) Emit("charger",ac.Value?"connected":"disconnected","AC adapter");
            }
            ethernet=nextBaseline;charger=ac;previousLinkSample=now;
        }
        public object Read(DateTime now,bool? ac) {
            bool retry;
            lock(gate) retry=DateTime.UtcNow>=nextRetry && (active.Count!=5 || active.Values.Any(s=>s.stopped));
            if(retry) Rescan();
            ReadWifi();
            ReadRoute("render",()=>MediaDevice.GetDefaultAudioRenderId(AudioDeviceRole.Default));
            ReadRoute("capture",()=>MediaDevice.GetDefaultAudioCaptureId(AudioDeviceRole.Default));
            var wired=EthernetLink.Read();
            lock(gate) {
                ObserveLinks(now,wired,ac);
                return new {streamId=StreamId,latestId,events=events.ToArray(),counts=new {
                    usb=Count("usb",1), audio=Count("audio",2), bluetooth=Count("bluetooth",2), wifi=wifi==null?(int?)null:wifi.Count,
                    ethernet=wired==null || wired.Values.Any(link=>!link.Connected.HasValue)?(int?)null:wired.Values.Count(link=>link.Connected==true),
                    charger=ac.HasValue?(int?)(ac.Value?1:0):null
                }};
            }
        }
        public void Dispose() {
            Source[] all;
            lock(gate) {disposed=true;all=active.Values.Concat(pending).Distinct().ToArray();pending.Clear();}
            foreach(var s in all) Stop(s);
        }
    }
}

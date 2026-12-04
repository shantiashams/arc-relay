using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Management;
using System.Net.NetworkInformation;
using System.Runtime.InteropServices;

namespace ArcRelay {
    internal sealed class Sensors : IDisposable {
        [StructLayout(LayoutKind.Sequential)] struct MemoryStatus {
            public uint size, load;
            public ulong total, available, pageTotal, pageFree, virtualTotal, virtualFree, extendedFree;
        }
        [StructLayout(LayoutKind.Sequential)] struct PowerStatus {
            public byte ac, flags, percent, saver;
            public int seconds, fullSeconds;
        }
        [DllImport("kernel32.dll")] static extern bool GlobalMemoryStatusEx(ref MemoryStatus status);
        [DllImport("kernel32.dll")] static extern bool GetSystemPowerStatus(out PowerStatus status);
        [DllImport("kernel32.dll")] static extern ulong GetTickCount64();

        Pdh counters;
        Nvidia nvidia;
        AsusSensors firmware;
        string processor, os, model, graphics;
        int logical;
        int? physical, memoryModuleCount;
        double? memorySpeed;
        string memoryType;
        object[] displays = new object[0];
        readonly Volumes volumes = new Volumes();
        string monitorNamespace;
        bool monitorSearched;
        double? monitorTemp, chargeW, dischargeW, voltageV;
        NetworkInterface adapter;
        long priorIn, priorOut;
        long priorNetworkTick;
        DateTime nextInventory, nextNet, nextAuxiliary, nextMonitorSearch;

        static IEnumerable<Dictionary<string, object>> Rows(string space, string query) {
            var rows = new List<Dictionary<string,object>>();
            try {
                var options = new EnumerationOptions { Timeout = TimeSpan.FromSeconds(2), ReturnImmediately = true };
                using (var search = new ManagementObjectSearcher(new ManagementScope(space), new ObjectQuery(query), options))
                using (var result = search.Get()) {
                    foreach (ManagementBaseObject row in result) using (row) {
                        var values = new Dictionary<string,object>(StringComparer.OrdinalIgnoreCase);
                        foreach (PropertyData property in row.Properties) values[property.Name] = property.Value;
                        rows.Add(values);
                    }
                }
            } catch (ManagementException) {} catch (UnauthorizedAccessException) {} catch (COMException) {}
            return rows;
        }
        static object Get(Dictionary<string,object> row, string name) {
            object v;
            return row != null && row.TryGetValue(name, out v) ? v : null;
        }
        static string Str(Dictionary<string,object> row, string name) { return Get(row, name) as string; }
        static double? Number(Dictionary<string,object> row, string name) {
            object value = Get(row, name);
            if (value == null) return null;
            return Convert.ToDouble(value);
        }
        static double? percent(double? value) {
            return value.HasValue ? (double?)Math.Round(Math.Min(100, Math.Max(0, value.Value)),1) : null;
        }
        static double? Round(double? value, int decimals) {
            return value.HasValue ? (double?)Math.Round(value.Value, decimals) : null;
        }

        public Sensors() { Rescan(); }

        public void Rescan() {
            volumes.Refresh();
            int oldLogical=logical;
            physical=memoryModuleCount=null;
            memorySpeed=null;memoryType=null;
            nextInventory=nextNet=nextAuxiliary=DateTime.MinValue;
            monitorSearched=false;monitorTemp=null;
            const string cim = @"root\cimv2";
            var processors = Rows(cim, "SELECT Name,NumberOfCores,NumberOfLogicalProcessors FROM Win32_Processor").ToList();
            processor = Str(processors.FirstOrDefault(), "Name");
            logical = processors.Sum(x => (int)(Number(x, "NumberOfLogicalProcessors") ?? 0));
            if (logical < 1) logical = Environment.ProcessorCount;
            var coreNumbers = processors.Select(x => Number(x, "NumberOfCores")).ToList();
            if (coreNumbers.Any() && coreNumbers.All(x => x.HasValue)) physical = (int)coreNumbers.Sum(x => x.Value);
            var pc = Rows(cim, "SELECT Manufacturer, Model FROM Win32_ComputerSystem").FirstOrDefault();
            model = Str(pc,"Model");
            var maker = Str(pc,"Manufacturer") ?? "";
            var system = Rows(cim, "SELECT Caption FROM Win32_OperatingSystem").FirstOrDefault();
            os = Str(system, "Caption");
            var modules = Rows(cim, "SELECT ConfiguredClockSpeed,SMBIOSMemoryType FROM Win32_PhysicalMemory").ToArray();
            if (modules.Length > 0) {
                memoryModuleCount = modules.Length;
                var speeds = modules.Select(row => Number(row,"ConfiguredClockSpeed")).Distinct().ToArray();
                if (speeds.Length == 1 && speeds[0] > 0) memorySpeed = speeds[0];
                var types = modules.Select(row => (int)(Number(row,"SMBIOSMemoryType") ?? 0)).Distinct().ToArray();
                if (types.Length == 1) {
                    switch (types[0]) {
                        case 18: memoryType = "DDR"; break;
                        case 19: memoryType = "DDR2"; break;
                        case 24: memoryType = "DDR3"; break;
                        case 26: memoryType = "DDR4"; break;
                        case 27: memoryType = "LPDDR"; break;
                        case 28: memoryType = "LPDDR2"; break;
                        case 29: memoryType = "LPDDR3"; break;
                        case 30: memoryType = "LPDDR4"; break;
                        case 34: memoryType = "DDR5"; break;
                        case 35: memoryType = "LPDDR5"; break;
                    }
                }
            }
            var controllers = Rows(cim, "SELECT Name FROM Win32_VideoController").Select(x=>Str(x,"Name")).Where(x=>x!=null).ToList();
            graphics = controllers.FirstOrDefault(g => g.IndexOf("NVIDIA", StringComparison.OrdinalIgnoreCase)>=0) ?? controllers.FirstOrDefault();
            if(firmware!=null) firmware.Dispose();
            firmware = new AsusSensors(maker.IndexOf("ASUS", StringComparison.OrdinalIgnoreCase)>=0);
            if(counters==null || oldLogical!=logical) {
                if(counters!=null) counters.Dispose();
                counters = new Pdh(logical);
            }
            if(nvidia!=null) nvidia.Dispose();
            nvidia = new Nvidia();
        }

        void UpdateNetwork(DateTime now) {
            if (now < nextNet && adapter != null && adapter.OperationalStatus == OperationalStatus.Up) return;
            nextNet = now.AddSeconds(20);
            var active = NetworkInterface.GetAllNetworkInterfaces().Where(n =>
                n.OperationalStatus == OperationalStatus.Up && n.NetworkInterfaceType != NetworkInterfaceType.Loopback &&
                n.Supports(NetworkInterfaceComponent.IPv4) && n.GetIPProperties().UnicastAddresses.Count > 0)
                .Select(n => new {
                    card = n,
                    gateway = n.GetIPProperties().GatewayAddresses.Count > 0,
                    physical = n.NetworkInterfaceType == NetworkInterfaceType.Ethernet || n.NetworkInterfaceType == NetworkInterfaceType.Wireless80211,
                    virtualCard = n.Description.IndexOf("virtual", StringComparison.OrdinalIgnoreCase) >= 0
                })
                .OrderByDescending(n => n.physical && !n.virtualCard && n.gateway)
                .ThenByDescending(n => n.gateway).ThenByDescending(n=>n.physical && !n.virtualCard).FirstOrDefault();
            var candidate = active == null ? null : active.card;
            if (candidate == null || adapter == null || candidate.Id != adapter.Id) priorNetworkTick = 0;
            adapter = candidate;
        }

        Dictionary<string,object> ReadNetwork(DateTime now) {
            var data = new Dictionary<string,object> {{"name",null},{"rxBps",null},{"txBps",null},{"linkMbps",null}};
            try {
                UpdateNetwork(now);
                if (adapter == null) return data;
                var stats = adapter.GetIPStatistics();
                long received = stats.BytesReceived, sent = stats.BytesSent;
                long tick = Stopwatch.GetTimestamp();
                double seconds = (tick - priorNetworkTick)/(double)Stopwatch.Frequency;
                if (priorNetworkTick > 0 && seconds > 0 && seconds < 15 && received >= priorIn && sent >= priorOut) {
                    data["rxBps"] = Math.Round((received - priorIn) / seconds);
                    data["txBps"] = Math.Round((sent - priorOut) / seconds);
                }
                data["name"] = adapter.Name;
                if (adapter.Speed > 0) data["linkMbps"] = Math.Round(adapter.Speed / 1000000d,1);
                priorIn = received;
                priorOut = sent;
                priorNetworkTick = tick;
            } catch (NetworkInformationException) { adapter = null; priorNetworkTick = 0; }
            return data;
        }

        void ReadAuxiliary(DateTime now, bool cpuThermalsNeeded) {
            const string query = "SELECT ChargeRate,DischargeRate,Voltage FROM BatteryStatus WHERE Active=True";
            var battery = Rows(@"root\wmi", query).FirstOrDefault();
            double? charging = Number(battery,"ChargeRate"), discharging = Number(battery,"DischargeRate"), voltage = Number(battery,"Voltage");
            chargeW = charging < 1000000 ? Round(charging/1000,1) : null;
            dischargeW = discharging < 1000000 ? Round(discharging/1000,1) : null;
            voltageV = voltage > 0 && voltage < 100000 ? Round(voltage/1000,2) : null;
            if (!cpuThermalsNeeded) return;
            if (!monitorSearched || now > nextMonitorSearch) {
                monitorSearched = true;
                nextMonitorSearch = now.AddMinutes(3);
                monitorNamespace = new[]{@"root\LibreHardwareMonitor",@"root\OpenHardwareMonitor"}.FirstOrDefault(ns =>
                    Rows(ns,"SELECT Identifier FROM Hardware").Any());
            }
            if (monitorNamespace == null) { monitorTemp = null; return; }
            var temperatures = Rows(monitorNamespace,"SELECT Name,Value,Identifier FROM Sensor WHERE SensorType='Temperature'")
                .Where(row => (Str(row,"Identifier") ?? "").IndexOf("cpu",StringComparison.OrdinalIgnoreCase)>=0 &&
                    Number(row,"Value") > 0 && Number(row,"Value") < 130).ToList();
            var package = temperatures.FirstOrDefault(row => {
                string n = Str(row,"Name") ?? "";
                return n.IndexOf("package",StringComparison.OrdinalIgnoreCase)>=0 || n.IndexOf("Tctl",StringComparison.OrdinalIgnoreCase)>=0;
            });
            monitorTemp = package != null ? Number(package,"Value") : temperatures.Select(row=>Number(row,"Value")).Max();
        }

        public object Read(DateTime now, Queue<object> history, long sessionId, long scanId, Devices deviceMonitor, out RecordedSample recorded) {
            volumes.Refresh();
            counters.Sample();
            var cpuTemp = (double?)firmware.CpuTemperature();
            if (now >= nextAuxiliary) {
                nextAuxiliary = now.AddSeconds(15);
                ReadAuxiliary(now, !cpuTemp.HasValue);
            }
            if (now >= nextInventory) {
                nextInventory = now.AddSeconds(12);
                displays = Displays.Read();
            }
            cpuTemp = cpuTemp ?? monitorTemp;
            var network = ReadNetwork(now);
            var gpu = nvidia.Read(graphics);
            var memory = new MemoryStatus();
            memory.size = (uint)Marshal.SizeOf(typeof(MemoryStatus));
            bool ramOk = GlobalMemoryStatusEx(ref memory) && memory.total > 0;
            double? total = ramOk ? (double?)memory.total : null;
            double? available = ramOk ? (double?)memory.available : null;
            var memPct = percent((total-available)*100/total);
            PowerStatus power;
            bool hasPower = GetSystemPowerStatus(out power);
            bool present = hasPower && power.percent <= 100 && (power.flags & 128) == 0;
            bool? ac = hasPower && power.ac <= 1 ? (bool?)(power.ac==1) : null;
            bool batteryReported=hasPower && (power.flags==255?power.percent<=100:(power.flags&128)==0);
            var devices=deviceMonitor.Read(now,batteryReported?ac:null);
            string state = !hasPower ? null : (power.flags & 128)!=0 && power.flags!=255 ? "No battery" : !present ? null :
                (power.flags & 8)!=0 && power.flags!=255 ? "Charging" : ac==true ? (power.percent==100 ? "Full" : "On AC") : ac==false ? "Discharging" : null;
            var usage = percent(counters.Value("cpu"));
            var coreLoad = Enumerable.Range(0,logical).Select(i=>percent(counters.Value("lp"+i))).ToArray();
            var read = counters.Value("read");
            var write = counters.Value("write");
            var frequency = counters.Value("clock");
            var perf = counters.Value("performance");
            var clock = frequency > 0 && perf > 0 ? Round(frequency * perf / 100,0) : frequency;
            var timestamp = now.ToString("yyyy-MM-ddTHH:mm:ss.fffZ",System.Globalization.CultureInfo.InvariantCulture);
            var cpuFan = firmware.CpuFan();
            var gpuFan = firmware.GpuFan();
            var midFan = firmware.MidFan();
            int? batteryPercent = present ? (int?)power.percent : null;
            recorded = new RecordedSample(RecordedSample.Milliseconds(now), sessionId,
                usage, Number(gpu,"loadPct"), memPct, cpuTemp, Number(gpu,"tempC"), Number(gpu,"powerW"),
                Number(gpu,"clockMHz"), clock, cpuFan, gpuFan, midFan,
                Number(network,"rxBps"), Number(network,"txBps"), read, write, batteryPercent, Number(gpu,"usedMB"));
            history.Enqueue(recorded.Json);
            while (history.Count>60) history.Dequeue();
            return new {
                version=1, recorderVersion=2, scanId, devices, timestamp, sampleMs=Recorder.SampleMs, uptimeSec=GetTickCount64()/1000,
                cpu=new {name=processor,loadPct=usage,cores=physical,threads=logical,clockMHz=clock,tempC=cpuTemp,perCorePct=coreLoad},
                memory=new {usedGB=Round((total-available)/1073741824,2),totalGB=Round(total/1073741824,2),
                    loadPct=memPct,availableGB=Round(available/1073741824,2),moduleCount=memoryModuleCount,type=memoryType,speedMTs=memorySpeed},
                gpu, network, disks=volumes.Snapshot,
                battery=new {percent=batteryPercent,ac,status=state,remainingMin=present && power.seconds>=0?(int?)(power.seconds/60):null,
                    voltageV,chargeW,dischargeW},
                fans=new {cpuRPM=cpuFan,gpuRPM=gpuFan,midRPM=midFan},
                storage=new {readBps=read,writeBps=write,activePct=percent(100-counters.Value("diskIdle"))},
                system=new {os,model,displays,processes=Round(counters.Value("processes"),0),threads=Round(counters.Value("threads"),0),
                    contextSwitchesPerSec=counters.Value("switches")},
                history=history.ToArray()
            };
        }
        public void Dispose() { nvidia.Dispose(); counters.Dispose(); firmware.Dispose(); }
    }
}

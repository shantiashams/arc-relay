using System;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

namespace ArcRelay {
    // A short hover lease lets the wallpaper scroll even when Explorer receives the wheel.
    internal static class SettingsWheel {
        static readonly object gate=new object();
        static readonly Stopwatch clock=Stopwatch.StartNew();
        static readonly Regex ticketPattern=new Regex(@"\A[0-9a-f]{24}\z");
        static long expires;
        static string owner;
        static Rectangle monitor,area;
        static int pending;
        static bool running;

        public static void Poll(string path,out string status,out byte[] body) {
            status="400 Bad Request";body=new byte[0];
            var parts=path.Split('/');
            if(parts.Length!=5 || !ticketPattern.IsMatch(parts[3])) return;
            var fields=parts[4].Split(',');
            var rect=new int[4];
            if(fields.Length!=4) return;
            for(int i=0;i<4;i++) if(!Int32.TryParse(fields[i],NumberStyles.None,CultureInfo.InvariantCulture,out rect[i]) || rect[i]>10000) return;
            if(rect[2]<=rect[0] || rect[3]<=rect[1]) return;
            int delta=0;
            lock(gate) {
                long now=clock.ElapsedMilliseconds;
                var cursor=Cursor.Position;
                if(owner==parts[3] || now>=expires || !area.Contains(cursor)) {
                    if(owner!=parts[3] || now>=expires) {
                        monitor=Screen.FromPoint(cursor).Bounds;
                        owner=parts[3];pending=0;
                    }
                    area=Rectangle.FromLTRB(monitor.Left+rect[0]*monitor.Width/10000,monitor.Top+rect[1]*monitor.Height/10000,
                                             monitor.Left+rect[2]*monitor.Width/10000,monitor.Top+rect[3]*monitor.Height/10000);
                    expires=now+900;
                    delta=pending;pending=0;
                    if(!running) {
                        var thread=new Thread(Listen){IsBackground=true,Name="Configure wheel"};
                        thread.SetApartmentState(ApartmentState.STA);running=true;thread.Start();
                    }
                }
            }
            status="200 OK";
            body=Encoding.ASCII.GetBytes(String.Format(CultureInfo.InvariantCulture,"{{\"delta\":{0},\"lines\":{1}}}",delta,SystemInformation.MouseWheelScrollLines));
        }
        static void Listen() {
            try {
                using(var listener=new Receiver())
                using(var timer=new System.Windows.Forms.Timer {Interval=200}) {
                    if(!listener.Register()) return;
                    timer.Tick+=(s,e)=>{lock(gate) if(clock.ElapsedMilliseconds>=expires) Application.ExitThread();};
                    timer.Start();Application.Run();
                }
            } catch(System.ComponentModel.Win32Exception) { }
            finally {lock(gate) running=false;}
        }
        [StructLayout(LayoutKind.Sequential)]
        struct Device {public ushort Page,Usage;public uint Flags;public IntPtr Window;}
        [StructLayout(LayoutKind.Sequential)]
        struct Header {public uint Type,Size;public IntPtr Device,Param;}
        [StructLayout(LayoutKind.Sequential)]
        struct MousePacket {
            public Header Header;
            public ushort Flags,Padding,Buttons;
            public short Delta;
            public uint RawButtons;
            public int X,Y;
            public uint Extra;
        }
        [DllImport("user32")] static extern bool RegisterRawInputDevices(ref Device device,uint count,uint size);
        [DllImport("user32")] static extern uint GetRawInputData(IntPtr handle,uint command,out MousePacket data,ref uint size,uint headerSize);
        [DllImport("user32")] static extern IntPtr WindowFromPoint(Point point);
        [DllImport("user32")] static extern IntPtr GetAncestor(IntPtr hwnd,uint flags);
        [DllImport("user32",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd,StringBuilder name,int capacity);
        [DllImport("user32")] static extern short GetAsyncKeyState(int key);

        sealed class Receiver : NativeWindow,IDisposable {
            static readonly uint packetSize=(uint)Marshal.SizeOf(typeof(MousePacket)),headerSize=(uint)Marshal.SizeOf(typeof(Header));
            readonly StringBuilder name=new StringBuilder(80);
            bool registered;
            public bool Register() {
                CreateHandle(new CreateParams {Parent=new IntPtr(-3)});
                var device=new Device {Page=1,Usage=2,Flags=0x100,Window=Handle}; // RIDEV_INPUTSINK
                registered=RegisterRawInputDevices(ref device,1,(uint)Marshal.SizeOf(typeof(Device)));
                return registered;
            }
            protected override void WndProc(ref Message message) {
                if(message.Msg==0xFF) {
                    MousePacket mouse;uint size=packetSize;
                    if(GetRawInputData(message.LParam,0x10000003,out mouse,ref size,headerSize)==packetSize &&
                       mouse.Header.Type==0 && (mouse.Buttons&0x0400)!=0 && GetAsyncKeyState(0x11)>=0) {
                        var point=Cursor.Position;
                        lock(gate) if(clock.ElapsedMilliseconds<expires && area.Contains(point)) {
                            name.Clear();
                            GetClassName(GetAncestor(WindowFromPoint(point),2),name,name.Capacity);
                            var root=name.ToString();
                            if(root=="Progman" || root=="WorkerW") pending+=mouse.Delta;
                        }
                    }
                }
                base.WndProc(ref message);
            }
            public void Dispose() {
                if(registered) {
                    var remove=new Device {Page=1,Usage=2,Flags=1}; // RIDEV_REMOVE
                    RegisterRawInputDevices(ref remove,1,(uint)Marshal.SizeOf(typeof(Device)));
                }
                DestroyHandle();
            }
        }
    }
}

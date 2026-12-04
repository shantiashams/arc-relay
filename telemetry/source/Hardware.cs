using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32;
using Microsoft.Win32.SafeHandles;

namespace ArcRelay {
    internal sealed class Pdh : IDisposable {
        [StructLayout(LayoutKind.Explicit, Size=16)]
        struct FormattedValue {
            [FieldOffset(0)] public uint status;
            [FieldOffset(8)] public double number;
        }
        [DllImport("pdh.dll", CharSet=CharSet.Unicode)] static extern uint PdhOpenQuery(string source, UIntPtr user, out IntPtr query);
        [DllImport("pdh.dll", CharSet=CharSet.Unicode)] static extern uint PdhAddEnglishCounter(IntPtr q, string path, UIntPtr user, out IntPtr counter);
        [DllImport("pdh.dll")] static extern uint PdhCollectQueryData(IntPtr q);
        [DllImport("pdh.dll")] static extern uint PdhGetFormattedCounterValue(IntPtr counter, uint format, IntPtr type, out FormattedValue value);
        [DllImport("pdh.dll")] static extern uint PdhCloseQuery(IntPtr q);
        IntPtr query;
        readonly Dictionary<string, IntPtr> handles = new Dictionary<string, IntPtr>();
        public Pdh(int threads) {
            if (PdhOpenQuery(null, UIntPtr.Zero, out query) != 0) return;
            Add("cpu", @"\Processor(_Total)\% Processor Time");
            Add("clock", @"\Processor Information(_Total)\Processor Frequency");
            Add("performance", @"\Processor Information(_Total)\% Processor Performance");
            Add("read", @"\PhysicalDisk(_Total)\Disk Read Bytes/sec");
            Add("write", @"\PhysicalDisk(_Total)\Disk Write Bytes/sec");
            Add("diskIdle", @"\PhysicalDisk(_Total)\% Idle Time");
            Add("processes", @"\System\Processes");
            Add("threads", @"\System\Threads");
            Add("switches", @"\System\Context Switches/sec");
            for (int i = 0; i < threads; i++) Add("lp" + i, @"\Processor(" + i + @")\% Processor Time");
            Sample();
        }
        void Add(string name, string path) {
            IntPtr handle;
            if (PdhAddEnglishCounter(query, path, UIntPtr.Zero, out handle) == 0) handles[name] = handle;
        }
        public void Sample() { if (query != IntPtr.Zero) PdhCollectQueryData(query); }
        public double? Value(string name) {
            IntPtr h; FormattedValue v;
            if (!handles.TryGetValue(name, out h) || PdhGetFormattedCounterValue(h, 0x200 | 0x8000, IntPtr.Zero, out v) != 0 ||
                v.status > 1 || double.IsNaN(v.number) || double.IsInfinity(v.number)) return null;
            return Math.Round(v.number, 1);
        }
        public void Dispose() { if (query != IntPtr.Zero) PdhCloseQuery(query); }
    }

    internal sealed class AsusSensors : IDisposable {
        [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern SafeFileHandle CreateFile(
            string path, uint access, uint sharing, IntPtr security, uint disposition, uint flags, IntPtr template);
        [DllImport("kernel32.dll", SetLastError=true)] static extern bool DeviceIoControl(
            SafeFileHandle handle, uint code, byte[] request, int inputLength, byte[] response, int outputLength, out int returned, IntPtr overlapped);
        readonly SafeFileHandle handle;
        public AsusSensors(bool asus) {
            // A zero-access handle suffices for this firmware's read-status method.
            if (asus) handle = CreateFile(@"\\.\ATKACPI", 0, 3, IntPtr.Zero, 3, 0, IntPtr.Zero);
        }
        int? Read(uint sensor, int max) {
            if (handle == null || handle.IsInvalid) return null;
            byte[] request = new byte[16], result = new byte[16];
            BitConverter.GetBytes(0x53545344u).CopyTo(request, 0); // DSTS (device status)
            BitConverter.GetBytes(8u).CopyTo(request, 4);
            BitConverter.GetBytes(sensor).CopyTo(request, 8);
            int returned;
            if (!DeviceIoControl(handle, 0x0022240C, request, request.Length, result, result.Length, out returned, IntPtr.Zero) || returned < 4) return null;
            uint word = BitConverter.ToUInt32(result, 0);
            if ((word & 0x10000u) == 0 || (word & 0xffffu) > max) return null;
            return (int)(word & 0xffffu);
        }
        public int? CpuTemperature() {
            int? value = Read(0x00120094, 125);
            return value > 0 ? value : null;
        }
        public int? CpuFan() { return Read(0x00110013, 120) * 100; }
        public int? GpuFan() { return Read(0x00110014, 120) * 100; }
        public int? MidFan() { return Read(0x00110031, 120) * 100; }
        public void Dispose() { if (handle != null) handle.Dispose(); }
    }

    internal sealed class Nvidia : IDisposable {
        [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern IntPtr LoadLibraryEx(string name, IntPtr file, uint flags);
        [DllImport("kernel32.dll", CharSet=CharSet.Ansi, ExactSpelling=true)] static extern IntPtr GetProcAddress(IntPtr library, string name);
        [DllImport("kernel32.dll")] static extern bool FreeLibrary(IntPtr library);
        [StructLayout(LayoutKind.Sequential)] struct Usage { public uint gpu, memory; }
        [StructLayout(LayoutKind.Sequential)] struct Memory { public ulong total, free, used; }
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] delegate int Basic();
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] delegate int Handle(uint index, out IntPtr device);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] delegate int Text(IntPtr d, StringBuilder text, uint capacity);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] delegate int Reading(IntPtr d, out uint value);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] delegate int ReadingAt(IntPtr d, uint kind, out uint value);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] delegate int Util(IntPtr d, out Usage value);
        [UnmanagedFunctionPointer(CallingConvention.Cdecl)] delegate int Vram(IntPtr d, out Memory value);
        IntPtr library, device;
        Basic close;
        Reading fan, watts, pState;
        ReadingAt clock, temperature;
        Util utilization;
        Vram memory;
        string name;
        double? busWidthBits, pcieMaxGen, pcieMaxLanes;
        T Find<T>(string symbol) where T : class {
            var ptr = GetProcAddress(library, symbol);
            return ptr == IntPtr.Zero ? null : Marshal.GetDelegateForFunctionPointer(ptr, typeof(T)) as T;
        }
        static IEnumerable<string> Libraries() {
            string system = Environment.SystemDirectory;
            yield return Path.Combine(system, "nvml.dll");
            string driver = Registry.GetValue(@"HKEY_LOCAL_MACHINE\SYSTEM\CurrentControlSet\Services\nvlddmkm", "ImagePath", null) as string;
            if (driver != null) {
                string prefix = @"\SystemRoot\";
                if (driver.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) driver = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), driver.Substring(prefix.Length));
                if (driver.StartsWith(@"\??\", StringComparison.Ordinal)) driver = driver.Substring(4);
                if (driver.StartsWith(system + "\\", StringComparison.OrdinalIgnoreCase)) yield return Path.Combine(Path.GetDirectoryName(driver), "nvml.dll");
            }
            yield return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"NVIDIA Corporation\NVSMI\nvml.dll");
        }
        public Nvidia() {
            foreach (var path in Libraries()) {
                if (File.Exists(path)) library = LoadLibraryEx(path, IntPtr.Zero, 0x1100); // DLL directory and system defaults
                if (library != IntPtr.Zero) break;
            }
            if (library == IntPtr.Zero) return;
            var init = Find<Basic>("nvmlInit_v2");
            var getHandle = Find<Handle>("nvmlDeviceGetHandleByIndex_v2");
            if (init == null || getHandle == null || init() != 0) return;
            close = Find<Basic>("nvmlShutdown");
            if (getHandle(0, out device) != 0) { device = IntPtr.Zero; return; }
            var getName = Find<Text>("nvmlDeviceGetName");
            var buf = new StringBuilder(128);
            if (getName != null && getName(device, buf, 128) == 0) name = buf.ToString();
            watts = Find<Reading>("nvmlDeviceGetPowerUsage");
            fan = Find<Reading>("nvmlDeviceGetFanSpeed");
            pState = Find<Reading>("nvmlDeviceGetPerformanceState");
            clock = Find<ReadingAt>("nvmlDeviceGetClockInfo");
            temperature = Find<ReadingAt>("nvmlDeviceGetTemperature");
            utilization = Find<Util>("nvmlDeviceGetUtilizationRates");
            memory = Find<Vram>("nvmlDeviceGetMemoryInfo");
            busWidthBits = Read(Find<Reading>("nvmlDeviceGetMemoryBusWidth"), 1);
            pcieMaxGen = Read(Find<Reading>("nvmlDeviceGetMaxPcieLinkGeneration"), 1);
            pcieMaxLanes = Read(Find<Reading>("nvmlDeviceGetMaxPcieLinkWidth"), 1);
        }
        double? Read(Reading getter, double divisor) {
            uint v;
            return getter != null && getter(device, out v) == 0 ? (double?)Math.Round(v/divisor,1) : null;
        }
        double? Read(ReadingAt getter, uint index) {
            uint v;
            return getter != null && getter(device, index, out v) == 0 ? (double?)v : null;
        }
        public Dictionary<string,object> Read(string fallback) {
            var gpu = new Dictionary<string,object> {
                {"name",name ?? fallback},{"loadPct",null},{"tempC",null},{"usedMB",null},{"totalMB",null},
                {"powerW",null},{"clockMHz",null},{"memoryClockMHz",null},{"fanPct",null},{"pState",null},
                {"busWidthBits",busWidthBits},{"pcieMaxGen",pcieMaxGen},{"pcieMaxLanes",pcieMaxLanes}
            };
            if (device == IntPtr.Zero) return gpu;
            gpu["powerW"] = Read(watts, 1000);
            gpu["tempC"] = Read(temperature, 0);
            gpu["clockMHz"] = Read(clock, 0);
            gpu["memoryClockMHz"] = Read(clock, 2);
            gpu["fanPct"] = Read(fan, 1);
            var ps = Read(pState, 1);
            if (ps.HasValue && ps <= 15) gpu["pState"] = "P" + (int)ps.Value;
            Usage u; Memory m;
            if (utilization != null && utilization(device, out u) == 0) gpu["loadPct"] = u.gpu;
            if (memory != null && memory(device, out m) == 0) {
                gpu["usedMB"] = m.used/1048576UL;
                gpu["totalMB"] = m.total/1048576UL;
            }
            return gpu;
        }
        public void Dispose() { if (close != null) close(); if (library != IntPtr.Zero) FreeLibrary(library); }
    }
}

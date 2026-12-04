using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices;

namespace ArcRelay {
    // QueryDisplayConfig returns the active physical modes even when desktop scaling is enabled.
    internal static class Displays {
        [StructLayout(LayoutKind.Sequential, Pack=4)]
        struct Source { public long adapter; public uint id, modeIndex, status; }
        [StructLayout(LayoutKind.Sequential, Pack=4)]
        struct Target {
            public long adapter;
            public uint id, modeIndex, technology, rotation, scaling, hzNumerator, hzDenominator, scan, available, status;
        }
        [StructLayout(LayoutKind.Sequential, Pack=4)]
        struct ActivePath { public Source source; public Target target; public uint flags; }
        [StructLayout(LayoutKind.Explicit, Size=64)]
        struct Mode {
            [FieldOffset(0)] public uint type;
            [FieldOffset(16)] public uint width;
            [FieldOffset(20)] public uint height;
            [FieldOffset(28)] public int posX;
            [FieldOffset(32)] public int posY;
            [FieldOffset(32)] public uint vSyncNumerator;
            [FieldOffset(36)] public uint vSyncDenominator;
        }
        [StructLayout(LayoutKind.Sequential, Pack=4, CharSet=CharSet.Unicode)]
        struct TargetName {
            public uint type, size;
            public long adapter;
            public uint id, flags, technology;
            public ushort manufacturer, product;
            public uint connector;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst=64)] public string friendlyName;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst=128)] public string devicePath;
        }
        [DllImport("user32.dll")] static extern int GetDisplayConfigBufferSizes(uint flags, out uint paths, out uint modes);
        [DllImport("user32.dll")] static extern int QueryDisplayConfig(uint flags, ref uint paths, [Out] ActivePath[] pathArray,
            ref uint modes, [Out] Mode[] modeArray, IntPtr topology);
        [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int DisplayConfigGetDeviceInfo(ref TargetName request);

        public static object[] Read() {
            // A monitor may be connected between sizing and enumeration.
            for (int attempt=0; attempt<2; attempt++) {
                uint pathCount,modeCount;
                if (GetDisplayConfigBufferSizes(2,out pathCount,out modeCount)!=0 || pathCount>256 || modeCount>1024) break;
                var paths=new ActivePath[pathCount];
                var modes=new Mode[modeCount];
                int result=QueryDisplayConfig(2,ref pathCount,paths,ref modeCount,modes,IntPtr.Zero);
                if (result==122) continue;
                if (result!=0) break;
                var displays=new List<Panel>();
                for (int i=0; i<pathCount; i++) {
                    var path=paths[i];
                    if (path.source.modeIndex>=modeCount) continue;
                    var source=modes[path.source.modeIndex];
                    if (source.type!=1 || source.width==0 || source.height==0) continue;
                    uint num=path.target.hzNumerator, den=path.target.hzDenominator;
                    if ((num==0 || den==0) && path.target.modeIndex<modeCount) {
                        var signal=modes[path.target.modeIndex];
                        if (signal.type==2) {num=signal.vSyncNumerator; den=signal.vSyncDenominator;}
                    }
                    var target=new TargetName {type=2,size=(uint)Marshal.SizeOf(typeof(TargetName)),adapter=path.target.adapter,id=path.target.id};
                    var name=DisplayConfigGetDeviceInfo(ref target)==0 ? target.friendlyName : null;
                    if (String.IsNullOrWhiteSpace(name)) name="Display "+(i+1);
                    displays.Add(new Panel {
                        name=name, width=source.width, height=source.height, primary=source.posX==0 && source.posY==0,
                        hz=(num>0 && den>0) ? (double?)Math.Round((double)num/den,2) : null
                    });
                }
                return displays.OrderByDescending(d=>d.primary).Cast<object>().ToArray();
            }
            return new object[0];
        }
        sealed class Panel {
            public string name; public uint width,height; public double? hz; public bool primary;
        }
    }
}

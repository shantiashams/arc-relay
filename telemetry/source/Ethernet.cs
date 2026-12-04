using System;
using System.Collections.Generic;
using System.Net.NetworkInformation;
using System.Runtime.InteropServices;

namespace ArcRelay {
    internal sealed class EthernetLink {
        public string Name;
        public bool? Connected;

        // Mirrors the Windows SDK's MIB_IF_ROW2 and MIB_IF_TABLE2, including native alignment.
        [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
        struct InterfaceRow {
            public ulong Luid;
            public uint Index;
            public Guid Id;
            [MarshalAs(UnmanagedType.ByValTStr,SizeConst=257)] public string Alias;
            [MarshalAs(UnmanagedType.ByValTStr,SizeConst=257)] public string Description;
            public uint AddressLength;
            [MarshalAs(UnmanagedType.ByValArray,SizeConst=32)] public byte[] Address;
            [MarshalAs(UnmanagedType.ByValArray,SizeConst=32)] public byte[] PermanentAddress;
            public uint Mtu;
            public NetworkInterfaceType Type;
            public uint Tunnel,Medium,PhysicalMedium,Access,Direction;
            public byte Flags;
            public uint OperStatus,AdminStatus,MediaConnectState;
            public Guid Network;
            public uint ConnectionType;
            [MarshalAs(UnmanagedType.ByValArray,SizeConst=20)] public ulong[] Statistics;
        }
        [StructLayout(LayoutKind.Sequential)]
        struct InterfaceTable { public uint Count; public InterfaceRow First; }
        [DllImport("iphlpapi.dll")] static extern uint GetIfTable2Ex(int level,out IntPtr table);
        [DllImport("iphlpapi.dll")] static extern void FreeMibTable(IntPtr table);
        static readonly int firstOffset=Marshal.OffsetOf(typeof(InterfaceTable),"First").ToInt32();
        static readonly int stride=Marshal.SizeOf(typeof(InterfaceRow));

        public static Dictionary<Guid,EthernetLink> Read() {
            IntPtr table;
            // Raw NDIS media state follows the cable even with no IP address or Internet route.
            const int rawInterfaceTable=1;
            if(GetIfTable2Ex(rawInterfaceTable,out table)!=0) return null;
            try {
                var links=new Dictionary<Guid,EthernetLink>();
                var rowPtr=IntPtr.Add(table,firstOffset);
                int rows=Marshal.ReadInt32(table);
                for(int i=0;i<rows;i++,rowPtr=IntPtr.Add(rowPtr,stride)) {
                    var row=(InterfaceRow)Marshal.PtrToStructure(rowPtr,typeof(InterfaceRow));
                    const int hardware=1, filter=2, endpoint=128;
                    if((row.Flags&(hardware|filter|endpoint))!=hardware) continue;
                    if(row.OperStatus==(uint)OperationalStatus.NotPresent) continue;
                    if(row.Type!=NetworkInterfaceType.Ethernet && row.Type!=NetworkInterfaceType.GigabitEthernet &&
                       row.Type!=NetworkInterfaceType.FastEthernetT && row.Type!=NetworkInterfaceType.FastEthernetFx &&
                       row.Type!=NetworkInterfaceType.Ethernet3Megabit) continue;
                    // Some Bluetooth PAN drivers report Ethernet type. Keep 802.3 and older unspecified drivers.
                    if(row.PhysicalMedium!=14 && row.PhysicalMedium!=0) continue;
                    var name=String.IsNullOrWhiteSpace(row.Alias)?row.Description:row.Alias;
                    links[row.Id]=new EthernetLink {Name=name,Connected=row.MediaConnectState==1?(bool?)true:row.MediaConnectState==2?(bool?)false:null};
                }
                return links;
            } finally { FreeMibTable(table); }
        }
    }
}

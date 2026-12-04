using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace ArcRelay {
    internal sealed class Volumes {
        [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern IntPtr FindFirstVolume(StringBuilder volume,int capacity);
        [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern bool FindNextVolume(IntPtr handle,StringBuilder volume,int capacity);
        [DllImport("kernel32.dll")] static extern bool FindVolumeClose(IntPtr handle);
        [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool GetVolumePathNamesForVolumeName(
            string volume,[Out] char[] paths,int capacity,out int required);
        [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern DriveType GetDriveType(string path);
        [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern bool GetDiskFreeSpaceEx(
            string path,out ulong available,out ulong total,out ulong free);
        [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern bool GetVolumeInformation(
            string path,StringBuilder label,int capacity,IntPtr serial,IntPtr maxComponent,IntPtr flags,IntPtr fileSystem,int fsCapacity);
        [DllImport("kernel32.dll")] static extern uint GetThreadErrorMode();
        [DllImport("kernel32.dll")] static extern bool SetThreadErrorMode(uint mode,out uint previous);

        int scanning;
        volatile object[] snapshot;
        public object[] Snapshot { get { return snapshot; } }

        public void Refresh() {
            if (Interlocked.CompareExchange(ref scanning,1,0)!=0) return;
            // Capacity queries may wait for a sleeping or ejecting device. Keep them off the sensor thread.
            ThreadPool.QueueUserWorkItem(delegate {
                uint savedMode;
                bool quiet=SetThreadErrorMode(GetThreadErrorMode()|1,out savedMode);
                try {
                    snapshot=MountedPaths().Select(ReadVolume).Where(row=>row!=null).ToArray();
                } catch (IOException) {} catch (UnauthorizedAccessException) {}
                finally {
                    if (quiet) { uint ignored; SetThreadErrorMode(savedMode,out ignored); }
                    Interlocked.Exchange(ref scanning,0);
                }
            });
        }

        static string[] MountPaths(string volume) {
            var buffer=new char[512];
            int required;
            if (!GetVolumePathNamesForVolumeName(volume,buffer,buffer.Length,out required)) {
                if (Marshal.GetLastWin32Error()!=234 || required<=buffer.Length) return new string[0];
                buffer=new char[required];
                if (!GetVolumePathNamesForVolumeName(volume,buffer,buffer.Length,out required)) return new string[0];
            }
            return new string(buffer,0,Math.Min(buffer.Length,required)).Split(new[]{'\0'},StringSplitOptions.RemoveEmptyEntries);
        }

        static IEnumerable<string> MountedPaths() {
            var roots=new SortedSet<string>(DriveInfo.GetDrives().Select(d=>d.Name),StringComparer.OrdinalIgnoreCase);
            // Windows can mount a volume inside a directory without assigning it a drive letter.
            var volume=new StringBuilder(64);
            IntPtr scan=FindFirstVolume(volume,volume.Capacity);
            if (scan!=new IntPtr(-1)) {
                try {
                    do {
                        string[] paths=MountPaths(volume.ToString());
                        if (paths.Length!=0 && !paths.Any(p=>p.Length==3 && p[1]==':'))
                            roots.Add(paths.OrderBy(p=>p.Length).ThenBy(p=>p,StringComparer.OrdinalIgnoreCase).First());
                    } while (FindNextVolume(scan,volume,volume.Capacity));
                } finally { FindVolumeClose(scan); }
            }
            return roots;
        }

        static object ReadVolume(string path) {
            DriveType type=GetDriveType(path);
            if (type!=DriveType.Fixed && type!=DriveType.Removable) return null;
            ulong available,total,free;
            if (!GetDiskFreeSpaceEx(path,out available,out total,out free) || total==0) return null;
            // Windows reports total and available bytes for the same user, including any disk quota.
            ulong used=total-Math.Min(total,available);
            var label=new StringBuilder(261);
            bool named=GetVolumeInformation(path,label,label.Capacity,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero,0);
            return new {
                name=path.TrimEnd('\\'), label=named?label.ToString():String.Empty,
                driveType=type==DriveType.Removable?"removable":"fixed", usedBytes=used, totalBytes=total,
                usedGB=Math.Round(used/1073741824.0,1), totalGB=Math.Round(total/1073741824.0,1),
                loadPct=Math.Round(100.0*used/total,1)
            };
        }
    }
}

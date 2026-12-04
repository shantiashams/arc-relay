using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Web.Script.Serialization;

namespace ArcRelay {
    internal sealed class RecordedSample {
        // Column order is the on-disk format. A new format requires a new file name and signature.
        static readonly string[] Channels = {
            "cpuPct", "gpuPct", "memoryPct", "cpuTempC", "gpuTempC", "gpuPowerW",
            "gpuClockMHz", "cpuClockMHz", "cpuRPM", "gpuRPM", "midRPM",
            "rxBps", "txBps", "readBps", "writeBps", "batteryPct", "vramUsedMB"
        };
        static readonly DateTime Epoch = new DateTime(1970,1,1,0,0,0,DateTimeKind.Utc);
        const int Magic = 0x32435241;  // ARC2
        internal const int ByteCount = 4 + 8 + 8 + 17 * 4 + 4;
        internal readonly long TimeMs, SessionId;
        readonly double?[] readings;
        internal readonly Dictionary<string,object> Json;

        internal static long Milliseconds(DateTime utc) { return (utc.Ticks - Epoch.Ticks) / TimeSpan.TicksPerMillisecond; }

        internal RecordedSample(long timeMs, long sessionId, params double?[] values) {
            if (values.Length != Channels.Length) throw new ArgumentException("Unexpected recorder channels.");
            TimeMs = timeMs;
            SessionId = sessionId;
            readings = values;
            Json = new Dictionary<string,object>(Channels.Length + 3) {
                {"timeMs", timeMs}, {"sessionId", sessionId},
                {"timestamp", Epoch.AddMilliseconds(timeMs).ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture)}
            };
            for (int i=0; i<values.Length; i++) Json.Add(Channels[i], values[i]);
        }

        // Detect interrupted slot writes. Empty or partially committed slots are ignored.
        static uint Checksum(byte[] bytes) {
            uint hash = 2166136261u;
            for (int i=0; i<ByteCount-4; i++) hash = unchecked((hash ^ bytes[i]) * 16777619u);
            return hash;
        }
        internal byte[] Encode() {
            var bytes = new byte[ByteCount];
            using (var writer = new BinaryWriter(new MemoryStream(bytes))) {
                writer.Write(Magic); writer.Write(TimeMs); writer.Write(SessionId);
                foreach (var value in readings) writer.Write(value.HasValue ? (float)value.Value : float.NaN);
                writer.Write(Checksum(bytes));
            }
            return bytes;
        }
        internal static RecordedSample Decode(byte[] bytes, long earliest, long latest) {
            if (bytes.Length != ByteCount || BitConverter.ToInt32(bytes,0) != Magic ||
                BitConverter.ToUInt32(bytes,ByteCount-4) != Checksum(bytes)) return null;
            long time = BitConverter.ToInt64(bytes,4), session = BitConverter.ToInt64(bytes,12);
            if (time < earliest || time > latest || session <= 0 || session > time) return null;
            var values = new double?[Channels.Length];
            for (int i=0; i<values.Length; i++) {
                float value = BitConverter.ToSingle(bytes,20+i*4);
                if (!float.IsNaN(value) && !float.IsInfinity(value)) values[i] = Math.Round((double)value,1);
            }
            return new RecordedSample(time,session,values);
        }
    }

    internal sealed class Recorder {
        internal const int SampleMs = 2000, RetentionMinutes = 240;
        const int Capacity = RetentionMinutes * 60000 / SampleMs;
        const int FileBytes = Capacity * RecordedSample.ByteCount;
        readonly Queue<RecordedSample> history = new Queue<RecordedSample>();
        readonly Queue<RecordedSample> pending = new Queue<RecordedSample>();
        readonly object gate = new object();
        readonly string path;
        int writeSlot;
        long lastTimestamp;
        DateTime nextFlush = DateTime.MinValue;
        volatile bool storageAvailable;

        internal Recorder(string filePath) {
            path = filePath;
            Restore();
        }
        internal static string DefaultPath {
            get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Arc Relay", "history-v2.bin"); }
        }
        static long WindowStart(long now, int minutes) { return now - minutes * 60000L; }
        void Restore() {
            long now = RecordedSample.Milliseconds(DateTime.UtcNow);
            var loaded = new SortedDictionary<long,RecordedSample>();
            try {
                using (var input = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
                using (var reader = new BinaryReader(input)) {
                    if (input.Length != FileBytes) return;
                    for (int i=0; i<Capacity; i++) {
                        var frame = RecordedSample.Decode(reader.ReadBytes(RecordedSample.ByteCount), WindowStart(now,RetentionMinutes), now);
                        if (frame == null) continue;
                        loaded[frame.TimeMs] = frame;
                        if (frame.TimeMs > lastTimestamp) {
                            lastTimestamp = frame.TimeMs;
                            writeSlot = (i+1) % Capacity;
                        }
                    }
                }
                storageAvailable = true;
            } catch (IOException) {} catch (UnauthorizedAccessException) {}
            foreach (var frame in loaded.Values) history.Enqueue(frame);
        }
        internal void Add(RecordedSample frame) {
            lock (gate) {
                // Treat a backward clock adjustment as a new timeline. Future samples never join it.
                if (frame.TimeMs <= lastTimestamp) {
                    var past = history.Where(s => s.TimeMs < frame.TimeMs).ToArray();
                    history.Clear();
                    foreach (var item in past) history.Enqueue(item);
                }
                lastTimestamp = frame.TimeMs;
                long earliest = WindowStart(frame.TimeMs,RetentionMinutes);
                while (history.Count>0 && (history.Count>=Capacity || history.Peek().TimeMs<earliest)) history.Dequeue();
                history.Enqueue(frame);
            }
            // Only the sampler writes. Keep queries responsive while the disk is flushing.
            while (pending.Count>=Capacity) pending.Dequeue();
            pending.Enqueue(frame);
            var now = DateTime.UtcNow;
            if (now >= nextFlush || nextFlush - now > TimeSpan.FromSeconds(30)) {
                nextFlush = now.AddSeconds(20);
                Flush();
            }
        }
        internal void Flush() {
            if (pending.Count==0) return;
            try {
                Directory.CreateDirectory(Path.GetDirectoryName(path));
                using (var output = new FileStream(path,FileMode.OpenOrCreate,FileAccess.Write,FileShare.Read)) {
                    if (output.Length!=FileBytes) { output.SetLength(0); output.SetLength(FileBytes); writeSlot=0; }
                    int slot = writeSlot;
                    var retained = pending.ToArray();
                    output.Position = slot * RecordedSample.ByteCount;
                    foreach (var sample in retained) {
                        var bytes = sample.Encode();
                        output.Write(bytes,0,bytes.Length);
                        slot = (slot+1) % Capacity;
                        if (slot==0) output.Position=0;
                    }
                    output.Flush();
                    writeSlot=slot;
                    pending.Clear();
                }
                storageAvailable = true;
            } catch (IOException) { storageAvailable=false; }
              catch (UnauthorizedAccessException) { storageAvailable=false; }
        }
        internal object Query(int minutes, long since) {
            long earliest=WindowStart(RecordedSample.Milliseconds(DateTime.UtcNow),minutes);
            Dictionary<string,object>[] samples;
            lock (gate) samples=history.Where(s=>s.TimeMs>=earliest && s.TimeMs>since).Select(s=>s.Json).ToArray();
            return new {version=2, sampleMs=SampleMs, retentionMinutes=RetentionMinutes, storage=storageAvailable?"disk":"memory", samples};
        }
    }
}

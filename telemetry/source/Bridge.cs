using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

[assembly: AssemblyTitle("Arc Relay Telemetry")]
[assembly: AssemblyProduct("Arc Relay")]
[assembly: AssemblyDescription("Read-only local hardware monitor for the Arc Relay wallpaper")]
[assembly: AssemblyVersion("3.3.3.0")]

namespace ArcRelay {
    internal static class Bridge {
        const int Port = 47831;
        const string StopEvent = @"Local\ArcRelayTelemetry.Stop.V1";
        const string SingleInstance = @"Local\ArcRelayTelemetry.Instance.V1";
        static readonly object JsonLock = new object();
        static byte[] latest;
        static readonly SemaphoreSlim Clients = new SemaphoreSlim(8);
        static Recorder recorder;
        static long requestedScan;
        static readonly AutoResetEvent RescanRequested = new AutoResetEvent(false);
        public static int Main(string[] args) {
            if (args.Length == 1 && args[0] == "--keyboard") return KeyboardInput.RequestWindow();
            if (args.Length == 1 && args[0] == "--stop") {
                try { using (var e = EventWaitHandle.OpenExisting(StopEvent)) e.Set(); }
                catch (WaitHandleCannotBeOpenedException) {}
                return 0;
            }
            bool first;
            using (var mutex = new Mutex(false, SingleInstance, out first)) {
                if (!first) return 0;
                using (var stop = new EventWaitHandle(false, EventResetMode.ManualReset, StopEvent)) {
                    var listener = new TcpListener(IPAddress.Loopback, Port);
                    listener.Server.ExclusiveAddressUse = true;
                    try { listener.Start(12); } catch (SocketException) { return 2; }
                    recorder = new Recorder(Recorder.DefaultPath);
                    KeyboardInput.Start();
                    var sampler = new Thread(() => Collect(stop)) { IsBackground = true, Name = "Hardware sampling" };
                    sampler.Start();
                    var acceptor = new Thread(() => {
                        while (!stop.WaitOne(0)) {
                            TcpClient client;
                            try { client = listener.AcceptTcpClient(); } catch (SocketException) { break; } catch (ObjectDisposedException) { break; }
                            if (!Clients.Wait(0)) { client.Close(); continue; }
                            ThreadPool.QueueUserWorkItem(delegate {
                                try { using (client) Serve(client); } catch (IOException) {} catch (SocketException) {}
                                finally { Clients.Release(); }
                            });
                        }
                    }) { IsBackground = true };
                    acceptor.Start();
                    stop.WaitOne();
                    listener.Stop();
                    KeyboardInput.Stop();
                    WelcomeVoice.Stop();
                    sampler.Join(3500);
                }
            }
            return 0;
        }

        static void Collect(EventWaitHandle stop) {
            var serializer = new JavaScriptSerializer();
            try { while (!stop.WaitOne(0)) {
                try {
                    long completedScan=Interlocked.Read(ref requestedScan);
                    using (var sensors = new Sensors())
                    using (var devices = new Devices()) {
                        devices.Rescan();
                        var history = new Queue<object>();
                        var previous = DateTime.MinValue;
                        long sessionId = 0;
                        while (!stop.WaitOne(0)) {
                            var clock = Stopwatch.StartNew();
                            long wanted=Interlocked.Read(ref requestedScan);
                            if(wanted!=completedScan) {
                                sensors.Rescan();
                                devices.Rescan();
                                completedScan=wanted;
                            }
                            var now = DateTime.UtcNow;
                            if (now <= previous || (now - previous).TotalSeconds > 12) {
                                history.Clear();
                                sessionId = RecordedSample.Milliseconds(now);
                            }
                            previous = now;
                            RecordedSample recorded;
                            var snapshot = sensors.Read(now, history, sessionId, completedScan, devices, out recorded);
                            recorder.Add(recorded);
                            var payload = Encoding.UTF8.GetBytes(serializer.Serialize(snapshot));
                            lock (JsonLock) latest = payload;
                            WaitHandle.WaitAny(new WaitHandle[]{stop,RescanRequested},Math.Max(0, Recorder.SampleMs - (int)clock.ElapsedMilliseconds));
                        }
                    }
                } catch (Exception) {
                    lock (JsonLock) latest = null;
                    stop.WaitOne(3000);
                }
            }} finally { recorder.Flush(); }
        }

        static bool ParseHistoryQuery(string target, out int minutes, out long since) {
            minutes = 30;
            since = 0;
            int start = target.IndexOf('?');
            if (start < 0 || start == target.Length-1) return true;
            foreach (var pair in target.Substring(start+1).Split('&')) {
                var parts = pair.Split('=');
                if (parts.Length!=2) return false;
                if (parts[0]=="minutes") {
                    if (!int.TryParse(parts[1],NumberStyles.None,CultureInfo.InvariantCulture,out minutes) ||
                        minutes < 1 || minutes > Recorder.RetentionMinutes) return false;
                } else if (parts[0]=="since") {
                    if (!long.TryParse(parts[1],NumberStyles.None,CultureInfo.InvariantCulture,out since)) return false;
                } else return false;
            }
            return true;
        }

        static string ReadHeader(NetworkStream stream) {
            // Requests are small, and the endpoint accepts no body.
            var buffer = new byte[4096];
            int count = 0, matched = 0;
            byte[] end = {13, 10, 13, 10};
            while (count < buffer.Length) {
                int received = stream.Read(buffer, count, buffer.Length - count);
                if (received == 0) return null;
                int limit = count + received;
                for (int i = count; i < limit; i++) {
                    matched = buffer[i] == end[matched] ? matched + 1 : (buffer[i] == 13 ? 1 : 0);
                    if (matched == end.Length) return Encoding.ASCII.GetString(buffer, 0, i + 1);
                }
                count = limit;
            }
            return null;
        }

        static bool IsLocalOrigin(string origin) {
            if (origin == "null" || origin == "file://") return true;
            Uri address;
            if (!Uri.TryCreate(origin, UriKind.Absolute, out address)) return false;
            return (address.Scheme == "http" || address.Scheme == "https") &&
                (address.Host == "127.0.0.1" || address.Host == "localhost" || address.Host == "[::1]");
        }

        static void Serve(TcpClient client) {
            client.ReceiveTimeout = 2000;
            client.SendTimeout = 2000;
            using (var stream = client.GetStream()) {
                var header = ReadHeader(stream);
                if (header == null) return;
                var lines = header.Split(new[] {"\r\n"}, StringSplitOptions.RemoveEmptyEntries);
                var request = lines[0].Split(' ');
                string origin = null, host = null, inputHeader = null, scanHeader=null,voiceHeader=null;
                foreach (var line in lines.Skip(1)) {
                    int colon = line.IndexOf(':');
                    if (colon < 0) continue;
                    var name = line.Substring(0, colon).Trim();
                    var value = line.Substring(colon + 1).Trim();
                    if (name.Equals("Origin", StringComparison.OrdinalIgnoreCase)) origin = value;
                    if (name.Equals("Host", StringComparison.OrdinalIgnoreCase)) host = value;
                    if (name.Equals("X-Arc-Input", StringComparison.OrdinalIgnoreCase)) inputHeader = value;
                    if (name.Equals("X-Arc-Scan", StringComparison.OrdinalIgnoreCase)) scanHeader = value;
                    if (name.Equals("X-Arc-Voice", StringComparison.OrdinalIgnoreCase)) voiceHeader = value;
                }
                var status = "200 OK";
                byte[] body = new byte[0];
                bool originOk = origin == null || IsLocalOrigin(origin);
                string path = request.Length == 3 ? request[1].Split('?')[0] : "";
                bool keyboard = path.StartsWith("/input/",StringComparison.Ordinal);
                bool voice = path.StartsWith("/voice/",StringComparison.Ordinal);
                if (!originOk || (host != "127.0.0.1:" + Port && host != "localhost:" + Port)) status = "403 Forbidden";
                else if(path=="/rescan") {
                    if(request[0]=="OPTIONS") status="204 No Content";
                    else if(request[0]!="POST") status="405 Method Not Allowed";
                    else if(scanHeader!="1") status="403 Forbidden";
                    else {
                        long id=Interlocked.Increment(ref requestedScan);
                        RescanRequested.Set();
                        status="202 Accepted";
                        body=Encoding.UTF8.GetBytes("{\"scanId\":"+id.ToString(CultureInfo.InvariantCulture)+",\"streamId\":\""+Devices.StreamId+"\"}");
                    }
                }
                else if (keyboard) {
                    if (request[0] == "POST" && inputHeader != "1") status = "403 Forbidden";
                    else if(path.StartsWith("/input/wheel/",StringComparison.Ordinal)) {
                        if(request[0]=="OPTIONS") status="204 No Content";
                        else if(request[0]!="POST") status="405 Method Not Allowed";
                        else SettingsWheel.Poll(path,out status,out body);
                    }
                    else KeyboardInput.Handle(request[0],request[1],out status,out body);
                }
                else if (voice) {
                    if (request[0]=="POST" && voiceHeader!="1") status="403 Forbidden";
                    else WelcomeVoice.Handle(request[0],request[1],out status,out body);
                }
                else if (path != "/telemetry" && path != "/history") status = "404 Not Found";
                else if (request[0] == "OPTIONS") status = "204 No Content";
                else if (request[0] != "GET") status = "405 Method Not Allowed";
                else if (path == "/history") {
                    int minutes;
                    long since;
                    if (!ParseHistoryQuery(request[1], out minutes, out since)) {
                        status = "400 Bad Request";
                    } else {
                        var serializer = new JavaScriptSerializer { MaxJsonLength=8*1024*1024 };
                        body = Encoding.UTF8.GetBytes(serializer.Serialize(recorder.Query(minutes,since)));
                    }
                }
                else {
                    lock (JsonLock) body = latest;
                    if (body == null) {
                        status = "503 Service Unavailable";
                        body = Encoding.UTF8.GetBytes("{\"status\":\"initializing\"}");
                    }
                }
                var response = new StringBuilder("HTTP/1.1 ").Append(status).Append("\r\n");
                response.Append("Content-Type: application/json; charset=utf-8\r\nCache-Control: no-store\r\nConnection: close\r\nVary: Origin\r\n");
                if (origin != null && originOk) {
                    response.Append("Access-Control-Allow-Origin: ").Append(origin).Append("\r\n");
                    response.Append(keyboard ? "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: X-Arc-Input\r\n" :
                        voice ? "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: X-Arc-Voice\r\n" :
                        path=="/rescan" ? "Access-Control-Allow-Methods: POST, OPTIONS\r\nAccess-Control-Allow-Headers: X-Arc-Scan\r\n" :
                        "Access-Control-Allow-Methods: GET, OPTIONS\r\n");
                    response.Append("Access-Control-Allow-Private-Network: true\r\n");
                }
                response.Append("Content-Length: ").Append(body.Length.ToString(CultureInfo.InvariantCulture)).Append("\r\n\r\n");
                var responseHeader = Encoding.ASCII.GetBytes(response.ToString());
                stream.Write(responseHeader, 0, responseHeader.Length);
                if (body.Length != 0) stream.Write(body, 0, body.Length);
            }
        }
    }
}

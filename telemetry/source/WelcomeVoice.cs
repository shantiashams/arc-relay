using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Speech.Synthesis;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;

namespace ArcRelay {
    // One wallpaper owns the speaker for the duration of its welcome briefing.
    internal static class WelcomeVoice {
        sealed class Clause {
            public string Ticket,Part,Text,Voice,State="queued";
            public int Sequence,Rate,Volume;
            public long Created,LastPoll;
            public string[] Lines;
            public int[] Offsets, CueTimes;
            public int Cue;
            public long AudioStarted;
        }
        sealed class Retired {
            public string Ticket;
            public long At;
        }
        const int PollLeaseMs=6000, MaxClauseMs=65000;
        static readonly object Gate=new object();
        static readonly AutoResetEvent Changed=new AutoResetEvent(false);
        static readonly ManualResetEvent CatalogReady=new ManualResetEvent(false);
        static readonly Stopwatch Clock=Stopwatch.StartNew();
        static readonly Regex TicketFormat=new Regex(@"\A[a-f0-9]{32}\z",RegexOptions.CultureInvariant);
        static readonly Queue<Retired> retired=new Queue<Retired>();
        static readonly byte[] noVoices=Json(new {voices=new object[0],defaultVoice=""});
        static byte[] catalog=noVoices;
        static bool available,closed;
        static Clause active;
        static Thread worker;
        const string Fable="Kokoro Fable";
        static readonly string FableFolder=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"ArcRelay","Fable");
        // Launch the interpreter directly so cancelling speech also stops audio on Windows.
        static string FablePython() {
            var config=Path.Combine(FableFolder,"venv","pyvenv.cfg");
            if(!File.Exists(config)) return null;
            foreach(string line in File.ReadLines(config)) {
                if(line.StartsWith("home = ",StringComparison.OrdinalIgnoreCase))
                    return Path.Combine(line.Substring(7).Trim(),"python.exe");
            }
            return null;
        }
        static readonly string FableScript=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"fable","voice.py");
        static Process fableProcess;

        static byte[] Json(object value) {
            return Encoding.UTF8.GetBytes(new JavaScriptSerializer().Serialize(value));
        }
        static bool Finished(Clause c) { return c.State=="done" || c.State=="error"; }
        static void Retire(string ticket,long now) {
            if(!retired.Any(r=>r.Ticket==ticket)) {
                if(retired.Count==128) retired.Dequeue();
                retired.Enqueue(new Retired {Ticket=ticket,At=now});
            }
            if(active!=null && active.Ticket==ticket) active=null;
        }
        static void Expire(long now) {
            while(retired.Count>0 && now-retired.Peek().At>120000) retired.Dequeue();
            if(active==null) return;
            if(now-active.LastPoll>PollLeaseMs) Retire(active.Ticket,now);
            else if(!Finished(active) && now-active.Created>MaxClauseMs) active.State="error";
        }
        static void EnsureWorker() {
            lock(Gate) {
                if(worker!=null || closed) return;
                worker=new Thread(Run) {IsBackground=true,Name="Welcome speech"};
                worker.SetApartmentState(ApartmentState.MTA);
                worker.Start();
            }
        }
        static void LoadCatalog() {
            try {
                using(var synth=new SpeechSynthesizer()) {
                    var installed=synth.GetInstalledVoices().Where(v=>v.Enabled).Select(v=>v.VoiceInfo).ToArray();
                    var voices=installed.Select(v=>new {id=v.Name,name=v.Name,lang=v.Culture.Name,
                        gender=v.Gender.ToString().ToLowerInvariant()}).ToList();
                    if(File.Exists(FablePython()) && File.Exists(FableScript) &&
                        File.Exists(Path.Combine(FableFolder,"fable.npz")) && File.Exists(Path.Combine(FableFolder,"model_quantized.onnx")))
                        voices.Insert(0,new {id=Fable,name=Fable,lang="en-GB",gender="male"});
                    var selected="";
                    if(voices.Count>0) {
                        try {selected=synth.Voice.Name;} catch(InvalidOperationException) {selected=voices[0].id;}
                    }
                    lock(Gate) {catalog=Json(new {voices,defaultVoice=selected,continuous=true}); available=voices.Count>0;}
                }
            } catch(Exception) { /* A missing Windows voice leaves the visual briefing available. */ }
            finally {CatalogReady.Set();}
        }
        static void Run() {
            LoadCatalog();
            while(true) {
                Clause job;
                lock(Gate) {
                    Expire(Clock.ElapsedMilliseconds);
                    if(closed) {CloseFable();return;}
                    job=active!=null && active.State=="queued" ? active : null;
                }
                if(job==null) {
                    if(!Changed.WaitOne(fableProcess==null?Timeout.Infinite:30000)) CloseFable();
                    continue;
                }
                Play(job);
            }
        }
        static void CloseFable() {
            if(fableProcess==null) return;
            try {if(!fableProcess.HasExited) fableProcess.Kill();} catch(InvalidOperationException) {}
            finally {fableProcess.Dispose();fableProcess=null;}
        }
        static void PlayFable(Clause job) {
            if(fableProcess==null || fableProcess.HasExited) {
                CloseFable();
                var info=new ProcessStartInfo(FablePython(),"-I -S -B -u \""+FableScript+"\"") {
                    CreateNoWindow=true,UseShellExecute=false,RedirectStandardInput=true,RedirectStandardOutput=true,
                    WorkingDirectory=FableFolder
                };
                fableProcess=Process.Start(info);
            }
            var request=Json(new {text=job.Text,lines=job.Lines,rate=job.Rate,volume=job.Volume});
            fableProcess.StandardInput.WriteLine(Convert.ToBase64String(request));
            fableProcess.StandardInput.Flush();
            var line=fableProcess.StandardOutput.ReadLineAsync();
            while(true) {
                lock(Gate) {
                    Expire(Clock.ElapsedMilliseconds);
                    if(closed || active!=job || Finished(job)) {CloseFable();return;}
                    if(line.IsCompleted) {
                        string state=line.GetAwaiter().GetResult();
                        if(state=="done" && job.State=="speaking") {job.State="done";return;}
                        if(state!=null && state.StartsWith("times ") && job.State=="queued" && job.Lines!=null) {
                            job.CueTimes=state.Substring(6).Split(',').Select(s=>Int32.Parse(s,CultureInfo.InvariantCulture)).ToArray();
                            if(job.CueTimes.Length!=job.Lines.Length) throw new IOException("Invalid Fable timing.");
                            line=fableProcess.StandardOutput.ReadLineAsync();
                            continue;
                        }
                        if(state!="speaking" || job.State!="queued") throw new IOException("Fable playback failed.");
                        job.AudioStarted=Clock.ElapsedMilliseconds;
                        job.State=state;line=fableProcess.StandardOutput.ReadLineAsync();
                    }
                }
                Changed.WaitOne(35);
            }
        }
        static void Play(Clause job) {
            try {
                if(job.Voice==Fable) {PlayFable(job);return;}
                using(var synth=new SpeechSynthesizer()) {
                    if(job.Voice.Length>0) synth.SelectVoice(job.Voice);
                    synth.Rate=job.Rate;
                    synth.Volume=job.Volume;
                    synth.SetOutputToDefaultAudioDevice();
                    synth.SpeakProgress+=(sender,args)=>{
                        lock(Gate) if(active==job && job.Offsets!=null) {
                            while(job.Cue+1<job.Offsets.Length && job.Offsets[job.Cue+1]<=args.CharacterPosition) job.Cue++;
                        }
                    };
                    synth.SpeakStarted+=(sender,args)=>{
                        lock(Gate) if(active==job && !Finished(job)) job.State="speaking";
                    };
                    synth.SpeakCompleted+=(sender,args)=>{
                        lock(Gate) if(active==job && !Finished(job)) job.State=args.Cancelled||args.Error!=null?"error":"done";
                        Changed.Set();
                    };
                    lock(Gate) {
                        Expire(Clock.ElapsedMilliseconds);
                        if(closed || active!=job || Finished(job)) return;
                        // Explicit text format keeps names and captions literal.
                        synth.SpeakAsync(new Prompt(job.Text,SynthesisTextFormat.Text));
                    }
                    while(true) {
                        lock(Gate) {
                            Expire(Clock.ElapsedMilliseconds);
                            if(closed || active!=job || Finished(job)) break;
                        }
                        Changed.WaitOne(200);
                    }
                    if(job.State!="done") synth.SpeakAsyncCancelAll();
                }
            } catch(Exception) {
                if(job.Voice==Fable) CloseFable();
                lock(Gate) if(active==job) job.State="error";
            }
        }
        public static void Stop() {
            lock(Gate) {closed=true;active=null;}
            Changed.Set();
            var t=worker;
            if(t!=null) t.Join(1000);
        }

        static bool ReadQuery(string query,out Dictionary<string,string> fields) {
            fields=new Dictionary<string,string>(StringComparer.Ordinal);
            foreach(var pair in query.Split('&')) {
                int pos=pair.IndexOf('=');
                if(pos<1) return false;
                string key=pair.Substring(0,pos);
                if(fields.ContainsKey(key) || !(key=="part"||key=="text"||key=="voice"||key=="rate"||key=="volume")) return false;
                string val=Uri.UnescapeDataString(pair.Substring(pos+1).Replace('+',' '));
                if(val.Any(Char.IsControl)) return false;
                fields.Add(key,val);
            }
            return true;
        }
        static bool Number(Dictionary<string,string> fields,string key,int min,int max,int fallback,out int n) {
            n=fallback;
            string value;
            return !fields.TryGetValue(key,out value) || (Int32.TryParse(value,NumberStyles.AllowLeadingSign,
                CultureInfo.InvariantCulture,out n) && n>=min && n<=max);
        }
        static Clause ParseClause(string ticket,int seq,string query) {
            Dictionary<string,string> fields;
            if(!ReadQuery(query,out fields)) return null;
            string part,text,voice;
            if(!fields.TryGetValue("part",out part) || !new[]{"identity","greeting","weather","high","low","thermal","briefing"}.Contains(part) ||
               !fields.TryGetValue("text",out text) || String.IsNullOrWhiteSpace(text) || text.Length>(part=="briefing"?1200:320)) return null;
            string[] lines=null;
            int[] offsets=null;
            if(part=="briefing") {
                try {lines=new JavaScriptSerializer().Deserialize<string[]>(text);}
                catch(ArgumentException) {return null;} catch(InvalidOperationException) {return null;}
                if(lines==null || lines.Length<1 || lines.Length>6 ||
                    lines.Any(s=>String.IsNullOrWhiteSpace(s)||s.Length>320||s.Any(Char.IsControl))) return null;
                offsets=new int[lines.Length];
                for(int i=1;i<lines.Length;i++) offsets[i]=offsets[i-1]+lines[i-1].Length+1;
                text=String.Join(" ",lines);
            }
            fields.TryGetValue("voice",out voice);
            int rate,volume;
            if((voice!=null && voice.Length>160) || !Number(fields,"rate",-10,10,0,out rate) ||
                !Number(fields,"volume",0,100,65,out volume)) return null;
            return new Clause {Ticket=ticket,Sequence=seq,Part=part,Text=text,Voice=voice??"",Rate=rate,Volume=volume,Lines=lines,Offsets=offsets};
        }
        public static void Handle(string method,string target,out string status,out byte[] body) {
            status="404 Not Found";body=new byte[0];
            if(method=="OPTIONS") {status="204 No Content";return;}
            int question=target.IndexOf('?');
            string[] path=(question<0?target:target.Substring(0,question)).Split('/');
            string query=question<0?"":target.Substring(question+1);
            if(path.Length==3 && path[2]=="voices") {
                if(method!="GET") {status="405 Method Not Allowed";return;}
                EnsureWorker();
                if(!CatalogReady.WaitOne(1800)) {status="503 Service Unavailable";body=noVoices;return;}
                lock(Gate) {status="200 OK";body=catalog;}
                return;
            }
            if(path.Length!=4 || !TicketFormat.IsMatch(path[2])) return;
            string ticket=path[2];
            if(path[3]=="cancel" && method=="POST") {
                lock(Gate) {long now=Clock.ElapsedMilliseconds;Expire(now);Retire(ticket,now);}
                Changed.Set();status="204 No Content";return;
            }
            int seq;
            if(!Int32.TryParse(path[3],NumberStyles.None,CultureInfo.InvariantCulture,out seq) || seq<0 || seq>63) return;
            Clause next=null;
            if(method=="POST") {
                next=ParseClause(ticket,seq,query);
                if(next==null) {status="400 Bad Request";return;}
                EnsureWorker();
                if(!CatalogReady.WaitOne(1800)) {status="503 Service Unavailable";return;}
            } else if(method!="GET") {status="405 Method Not Allowed";return;}
            lock(Gate) {
                long now=Clock.ElapsedMilliseconds;
                Expire(now);
                if(retired.Any(r=>r.Ticket==ticket)) {
                    status=method=="POST"?"410 Gone":"200 OK";body=Json(new {state="cancelled"});return;
                }
                if(method=="GET") {
                    if(active!=null && active.Ticket==ticket && active.Sequence==seq) {
                        if(active.CueTimes!=null && active.State=="speaking") {
                            while(active.Cue+1<active.CueTimes.Length && now-active.AudioStarted>=active.CueTimes[active.Cue+1]) active.Cue++;
                        }
                        active.LastPoll=now;status="200 OK";body=Json(new {state=active.State,cue=active.Cue});
                    }
                    return;
                }
                if(!available || closed) {status="503 Service Unavailable";return;}
                if(active!=null && (active.Ticket!=ticket || seq<active.Sequence || (seq>active.Sequence && !Finished(active)))) {
                    status="409 Conflict";return;
                }
                if(active==null || active.Sequence!=seq) {
                    active=next;active.Created=now;Changed.Set();
                }
                active.LastPoll=now;status="202 Accepted";body=Json(new {state=active.State});
            }
        }
    }
}

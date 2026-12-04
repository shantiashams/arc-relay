using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace ArcRelay {
    // A fixed-purpose textbox, opened by a physical hotkey or the user's local shortcut.
    // No background keyboard hook, application-launching API, or unbounded command channel.
    internal static class KeyboardInput {
        const int RefreshMessage = 0x805A;
        const int OpenMessage = 0x805B;
        const int StopMessage = 0x805C;
        const int ShortcutId = 0x5201;
        const string OpenEvent = @"Local\ArcRelay.Keyboard.Open.V2";
        static readonly object Gate = new object();
        static readonly Regex Ticket = new Regex("^[a-f0-9]{32}$", RegexOptions.CultureInvariant);
        static readonly TimeSpan Lifetime = TimeSpan.FromMinutes(2);
        sealed class Entry {
            public string id, field, state, value, initial;
            public DateTime expires;
            public bool shortcut;
        }
        static Entry pending;
        static IntPtr dispatch;
        static Thread formsThread;
        [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr window, int id, uint modifiers, uint key);
        [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr window, int id);
        [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, int message, IntPtr w, IntPtr l);
        [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window,int command);

        public static void Start() {
            formsThread = new Thread(Run) { IsBackground=true, Name="Arc Relay keyboard window" };
            formsThread.SetApartmentState(ApartmentState.STA);
            formsThread.Start();
        }
        public static void Stop() {
            Signal(StopMessage);
            if (formsThread != null) formsThread.Join(1500);
        }
        public static int RequestWindow() {
            try { using (var e=EventWaitHandle.OpenExisting(OpenEvent)) return e.Set()?0:1; }
            catch (WaitHandleCannotBeOpenedException) { return 1; }
            catch (UnauthorizedAccessException) { return 1; }
        }
        static void Signal(int msg) {
            lock (Gate) { if (dispatch != IntPtr.Zero) PostMessage(dispatch,msg,IntPtr.Zero,IntPtr.Zero); }
        }
        static void Run() {
            try {
                using (var ev=new EventWaitHandle(false,EventResetMode.AutoReset,OpenEvent))
                using (var window=new Receiver()) {
                    lock(Gate) dispatch=window.Handle;
                    var registration=ThreadPool.RegisterWaitForSingleObject(ev,delegate {Signal(OpenMessage);},null,Timeout.Infinite,false);
                    try { Application.Run(); }
                    finally { registration.Unregister(null); lock(Gate) {dispatch=IntPtr.Zero;pending=null;} }
                }
            } catch (System.ComponentModel.Win32Exception) { /* Clickable entry remains available. */ }
        }
        static void DiscardExpired() {
            if (pending!=null && pending.expires<=DateTime.UtcNow) pending=null;
        }
        static int MaxLength(string field) {
            return field=="name" ? 40 : field=="station" ? 100 : 160;
        }
        public static void Handle(string method,string target,out string status,out byte[] body) {
            body=new byte[0]; status="404 Not Found";
            int queryAt=target.IndexOf('?');
            string path=queryAt<0?target:target.Substring(0,queryAt);
            string query=queryAt<0?"":target.Substring(queryAt+1);
            string[] p=path.Split('/');
            if (p.Length<3 || p.Length>4 || p[1]!="input" || !Ticket.IsMatch(p[2])) return;
            if (method=="OPTIONS") {status="204 No Content";return;}
            bool changed=false;
            lock(Gate) {
                DiscardExpired();
                if(method=="POST" && p.Length==4) {
                    var action=p[3];
                    if(action=="cancel") {
                        if(pending!=null && pending.id==p[2]) {pending=null;changed=true;}
                        status="204 No Content";
                    } else if(action=="station" || action=="command" || action=="name") {
                        if(pending!=null && pending.id!=p[2]) {
                            status="409 Conflict";
                        } else if(dispatch==IntPtr.Zero) {
                            status="503 Service Unavailable";
                        } else {
                            string initial=query.StartsWith("initial=",StringComparison.Ordinal)?Uri.UnescapeDataString(query.Substring(8)):"";
                            int max=MaxLength(action);
                            if(initial.Length>max) initial=initial.Substring(0,max);
                            if(pending==null) pending=new Entry{id=p[2],field=action,state="ready",initial=initial,expires=DateTime.UtcNow+Lifetime};
                            status="200 OK";changed=true;
                        }
                    }
                } else if(method=="GET" && p.Length==3 && pending!=null && pending.id==p[2]) {
                    status="200 OK";
                    var response=new {state=pending.state,shortcut=pending.shortcut,value=pending.state=="done"?pending.value:null};
                    body=Encoding.UTF8.GetBytes(new JavaScriptSerializer().Serialize(response));
                } else if(method!="GET" && method!="POST") {status="405 Method Not Allowed";}
            }
            if(changed) Signal(RefreshMessage);
        }

        sealed class Receiver : NativeWindow,IDisposable {
            bool registered,stopping;
            Form active;
            string activeId;
            readonly System.Windows.Forms.Timer timer;
            public Receiver() {
                CreateHandle(new CreateParams {Caption="Arc Relay keyboard dispatcher",Parent=new IntPtr(-3)});
                timer=new System.Windows.Forms.Timer {Interval=1000};
                timer.Tick+=delegate {RefreshState();};
            }
            void RefreshState() {
                bool ready=false,exists;
                string id=null;
                lock(Gate) {
                    DiscardExpired();exists=pending!=null;
                    if(exists) {ready=pending.state=="ready";id=pending.id;}
                }
                if(active!=null && activeId!=id) active.Close();
                if(ready && !registered) registered=RegisterHotKey(Handle,ShortcutId,0x4003,0x0D);
                if(!ready && registered) {UnregisterHotKey(Handle,ShortcutId);registered=false;}
                lock(Gate) if(pending!=null && pending.id==id) pending.shortcut=registered;
                timer.Enabled=exists;
            }
            static Button ActionButton(string text, DialogResult result) {
                bool primary=result==DialogResult.OK;
                var button=new Button {
                    Text=text, DialogResult=result, TabIndex=primary?1:2,
                    AutoSize=true, AutoSizeMode=AutoSizeMode.GrowAndShrink,
                    MinimumSize=new Size(112,34), Padding=new Padding(10,3,10,3),
                    Margin=primary?new Padding(0,0,8,0):Padding.Empty
                };
                if(SystemInformation.HighContrast) {
                    button.FlatStyle=FlatStyle.System;
                    button.UseVisualStyleBackColor=true;
                    button.ForeColor=SystemColors.ControlText;
                    return button;
                }
                // Pair foreground and fill for every state. The default button face
                // can inherit the form's dark background even with black text.
                button.FlatStyle=FlatStyle.Flat;
                button.UseVisualStyleBackColor=false;
                button.BackColor=primary?Color.FromArgb(173,235,192):Color.FromArgb(40,55,48);
                button.ForeColor=primary?Color.FromArgb(15,34,23):Color.FromArgb(239,248,241);
                button.FlatAppearance.BorderColor=primary?Color.FromArgb(154,218,177):Color.FromArgb(132,159,142);
                button.FlatAppearance.MouseOverBackColor=primary?Color.FromArgb(193,247,209):Color.FromArgb(54,72,62);
                button.FlatAppearance.MouseDownBackColor=primary?Color.FromArgb(146,211,166):Color.FromArgb(66,87,75);
                return button;
            }
            void OpenEditor() {
                if(active!=null) {active.Activate();return;}
                Entry item;
                lock(Gate) {
                    DiscardExpired();item=pending;
                    if(item==null || item.state!="ready") return;
                    item.state="editing";item.expires=DateTime.UtcNow+TimeSpan.FromMinutes(5);
                }
                RefreshState();
                bool station=item.field=="station", welcome=item.field=="name";
                string title=welcome?"Welcome name":station?"Weather station":"Terminal command";
                bool highContrast=SystemInformation.HighContrast;
                var background=highContrast?SystemColors.Window:Color.FromArgb(15,24,21);
                var ink=highContrast?SystemColors.WindowText:Color.FromArgb(210,233,217);
                using(var font=new Font("Segoe UI",10F))
                using(var form=new Form()) {
                    form.Text="Arc Relay — "+title;
                    form.StartPosition=FormStartPosition.CenterScreen;form.FormBorderStyle=FormBorderStyle.FixedDialog;
                    form.MinimizeBox=false;form.MaximizeBox=false;form.TopMost=true;form.ShowIcon=false;
                    form.Font=font;form.BackColor=background;form.ForeColor=ink;
                    form.AutoScaleDimensions=new SizeF(96F,96F);form.AutoScaleMode=AutoScaleMode.Dpi;
                    form.AutoSize=true;form.AutoSizeMode=AutoSizeMode.GrowAndShrink;
                    var layout=new TableLayoutPanel {ColumnCount=1,RowCount=4,AutoSize=true,
                        AutoSizeMode=AutoSizeMode.GrowAndShrink,Dock=DockStyle.Fill,
                        Padding=new Padding(16),MinimumSize=new Size(480,0)};
                    var fieldLabel=new Label {Text=title,AutoSize=true,Margin=Padding.Empty};
                    var hint=new Label {Text=welcome?"Enter the name to display after boot.":station?"Enter a city and country code, or latitude and longitude.":"Enter a command or calculation. Type help to list commands.",
                        AutoSize=true,Margin=new Padding(0,6,0,11)};
                    var entry=new TextBox {Dock=DockStyle.Fill,TabIndex=0,MaxLength=MaxLength(item.field),Margin=Padding.Empty};
                    entry.BackColor=highContrast?SystemColors.Window:Color.FromArgb(28,39,34);
                    entry.ForeColor=highContrast?SystemColors.WindowText:Color.White;entry.BorderStyle=BorderStyle.FixedSingle;
                    entry.Text=item.initial??"";
                    var apply=ActionButton(welcome?"Save name":station?"Use station":"Run command",DialogResult.OK);
                    var cancel=ActionButton("Cancel",DialogResult.Cancel);
                    var actions=new FlowLayoutPanel {AutoSize=true,AutoSizeMode=AutoSizeMode.GrowAndShrink,
                        WrapContents=false,Anchor=AnchorStyles.Right,Margin=new Padding(0,14,0,0),TabIndex=1};
                    actions.Controls.AddRange(new Control[]{apply,cancel});
                    layout.Controls.Add(fieldLabel,0,0);layout.Controls.Add(hint,0,1);
                    layout.Controls.Add(entry,0,2);layout.Controls.Add(actions,0,3);form.Controls.Add(layout);
                    form.AcceptButton=apply;form.CancelButton=cancel;form.ActiveControl=entry;
                    form.Shown+=delegate {
                        // A hidden launcher can suppress the first top-level window of the process.
                        ShowWindow(form.Handle,5);
                        form.Activate();entry.Focus();entry.SelectAll();
                    };
                    active=form;activeId=item.id;
                    try {
                        var result=form.ShowDialog();
                        lock(Gate) if(pending==item) {
                            item.state=result==DialogResult.OK && (welcome || entry.Text.Trim().Length>0)?"done":"cancelled";
                            item.value=item.state=="done"?entry.Text.Trim():null;
                            item.expires=DateTime.UtcNow+Lifetime;
                        }
                    } finally {active=null;activeId=null;}
                }
                if(stopping) Application.ExitThread(); else RefreshState();
            }
            protected override void WndProc(ref Message m) {
                if(m.Msg==RefreshMessage) {RefreshState();return;}
                if(m.Msg==OpenMessage || (m.Msg==0x0312 && m.WParam.ToInt32()==ShortcutId)) {OpenEditor();return;}
                if(m.Msg==StopMessage) {stopping=true;if(active!=null) active.Close(); else Application.ExitThread();return;}
                base.WndProc(ref m);
            }
            public void Dispose() {
                if(registered) UnregisterHotKey(Handle,ShortcutId);
                timer.Dispose();DestroyHandle();
            }
        }
    }
}

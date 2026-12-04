/* Desktop text entry for Wallpaper Engine's mouse-driven web surface. */
(() => {
  "use strict";
  const inWallpaper = typeof window.wallpaperRegisterAudioListener === "function";
  if (!inWallpaper) return;
  const base = "http://127.0.0.1:47831/input/";
  const make = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  };
  let current = null;
  const fields = {
    station:{title:"Weather station", action:"Use station", button:"use-station", limit:100, hint:"City, country code or coordinates"},
    name:{title:"Welcome name", action:"Save name", button:"use-name", limit:40, hint:"Name to show after boot"},
    command:{title:"Terminal command", action:"Run command", limit:160, hint:"Enter a command or a calculation"}
  };
  const overlay = make("div","arc-entry");
  overlay.hidden = true;
  const panel = make("section","arc-entry-panel");
  panel.setAttribute("role","dialog");
  panel.setAttribute("aria-modal","true");
  panel.setAttribute("aria-labelledby","arc-entry-title");
  const header = make("div","arc-entry-head");
  const title = make("h2","");
  title.id = "arc-entry-title";
  const close = make("button","arc-entry-close","×");
  close.type = "button";
  close.setAttribute("aria-label","Close keyboard");
  header.append(title,close);
  const content = make("div","arc-entry-content");
  const draft = make("input","arc-entry-draft");
  draft.type = "text";
  draft.autocomplete = "off";
  draft.spellcheck = false;
  const info = make("p","arc-entry-info");
  info.setAttribute("role","status");
  const rows = make("div","arc-entry-rows");
  const submit = make("button","arc-entry-submit");
  submit.type = "button";
  content.append(draft,info,rows,submit);
  panel.append(header,content);
  overlay.append(panel);
  document.body.append(overlay);

  function status(text) {if (info.textContent!==text) info.textContent=text;}
  async function request(url,method) {
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),2300);
    try {
      return await fetch(url,{method,headers:method==="POST"?{"X-Arc-Input":"1"}:{},
        cache:"no-store",credentials:"omit",referrerPolicy:"no-referrer",signal:controller.signal});
    } finally {clearTimeout(timeout);}
  }
  function disarm(s) {
    if(s.url) request(s.url+"/cancel","POST").catch(()=>{});
  }
  function dismiss(accepted) {
    const s=current;if(!s)return;
    current=null;overlay.hidden=true;clearTimeout(s.timer);disarm(s);
    s.input.focus({preventScroll:true});
    if(!accepted)return;
    s.input.value=draft.value.trim();
    s.input.dispatchEvent(new Event("input",{bubbles:true}));
    if(fields[s.kind].button) document.getElementById(fields[s.kind].button)?.click();
    else {
      const form=s.input.form||document.getElementById("command-form");
      if(form?.requestSubmit)form.requestSubmit();
      else document.getElementById("run-command")?.click();
    }
  }
  async function startNative(s) {
    const fallback="Use the keys below. Start the Arc Relay companion to enable your physical keyboard.";
    try {
      const bytes=crypto.getRandomValues(new Uint8Array(16));
      const ticket=Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
      s.url=base+ticket;
      const response=await request(s.url+"/"+s.kind+"?initial="+encodeURIComponent(draft.value),"POST");
      if(s!==current){disarm(s);return;}
      if(!response.ok){
        status(response.status===409?"Another Arc Relay field is open. You can use the keys below.":fallback);
        return;
      }
      const poll=async()=>{
        if(s!==current)return;
        try {
          const r=await request(s.url,"GET");
          if(s!==current)return;
          if(!r.ok){status("Use the keys below, or reopen this field to reconnect your physical keyboard.");return;}
          const result=await r.json();
          if(s!==current)return;
          if(result.state==="done" && typeof result.value==="string"){
            draft.value=result.value.slice(0,draft.maxLength);
            dismiss(true);return;
          }
          if(result.state==="cancelled"){dismiss(false);return;}
          if(result.state==="editing")status("Typing in the Arc Relay Windows dialog…");
          else if(result.shortcut)status("Press Ctrl + Alt + Enter to type in Windows, or use the keys below.");
          else status("Use the keys below, or run Open Keyboard.cmd from Arc Relay’s telemetry folder.");
          s.timer=setTimeout(poll,550);
        }catch(_){if(s===current)status(fallback);}
      };
      await poll();
    }catch(_){if(s===current)status(fallback);}
  }
  function typeKey(value) {
    if(!current)return;
    if(value==="Shift"){current.shift=!current.shift;paintKeys();return;}
    if(value==="Clear"){draft.value="";draft.focus({preventScroll:true});return;}
    let start=draft.selectionStart??draft.value.length;
    const end=draft.selectionEnd??start;
    let addition=value==="Space"?" ":value;
    if(value==="Backspace"){
      if(start===end && start>0){
        const units=Array.from(draft.value.slice(0,start));
        start-=units[units.length-1].length;
      }
      addition="";
    }
    if(draft.value.length-(end-start)+addition.length<=draft.maxLength)draft.setRangeText(addition,start,end,"end");
    draft.focus({preventScroll:true});
    if(current.shift && value.length===1 && value.toLowerCase()!==value.toUpperCase()){current.shift=false;paintKeys();}
  }
  function paintKeys() {
    const lines=["1234567890","qwertyuiop","asdfghjkl","zxcvbnm"].map(line=>Array.from(current.shift?line.toUpperCase():line));
    if(current.kind==="command"){
      lines.splice(1,0,Array.from("+-*/^%()."));
      lines.push(["Shift",",","'","Space","Backspace","Clear"]);
    }else lines.push(["Shift","-",".",",","'","Space","Backspace","Clear"]);
    rows.replaceChildren();
    for(const line of lines){
      const row=make("div","arc-entry-row");
      for(const key of line){
        const b=make("button","arc-key",key);
        b.type="button";b.dataset.key=key;
        if(key==="Shift")b.setAttribute("aria-pressed",String(current.shift));
        b.onmousedown=e=>e.preventDefault();
        b.onclick=()=>typeKey(key);row.append(b);
      }
      rows.append(row);
    }
  }
  function open(input,kind) {
    if(current)dismiss(false);
    const s=current={input,kind,timer:0,url:"",shift:false};
    const field=fields[kind];
    title.textContent=field.title;
    draft.setAttribute("aria-label",title.textContent);
    draft.maxLength=field.limit;draft.value=input.value;
    draft.placeholder=field.hint;
    submit.textContent=field.action;
    info.textContent="Connecting keyboard…";
    paintKeys();overlay.hidden=false;
    draft.focus({preventScroll:true});draft.select();
    startNative(s);
  }
  close.onclick=()=>dismiss(false);
  overlay.onclick=e=>{if(e.target===overlay)dismiss(false);};
  submit.onclick=()=>dismiss(true);
  window.addEventListener("keydown",e=>{
    if(!current)return;
    e.stopPropagation();
    if(e.key==="Escape"){e.preventDefault();dismiss(false);}
    else if(e.key==="Enter" && !e.ctrlKey && !e.altKey && e.target===draft){e.preventDefault();dismiss(true);}
    else if(e.key==="Tab"){
      const buttons=Array.from(panel.querySelectorAll("button,input"));
      const last=buttons[buttons.length-1],first=buttons[0];
      if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
      else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
    }
  },true);
  for(const [id,kind] of [["set-weatherlocation","station"],["set-welcomename","name"],["terminal-input","command"]]){
    const input=document.getElementById(id);
    if(!input)continue;
    input.setAttribute("aria-haspopup","dialog");
    input.title="Click for keyboard entry";
    input.addEventListener("click",()=>open(input,kind));
  }
  window.addEventListener("pagehide",()=>{if(current)disarm(current);});
})();

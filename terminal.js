(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const ui = window.ArcInstruments;
  const defaults = {primarycolor:"#a8f3c0",accentcolor:"#ffba76",backgroundcolor:"#0a100f",bootsequence:true,animations:true,devicealerts:true,scanlines:true,audioreactive:true,clock24:true,weatherenabled:true,weatherlocation:"Tehran, IR",temperatureunit:"C",welcomename:"Operator",spokenwelcome:true,briefingvoice:"auto",speechrate:0,speechvolume:65};
  const settings = {...defaults};
  const inEngine = typeof window.wallpaperRegisterAudioListener === "function";
  const storeKey="arc-relay-controls-v1";
  const reloadKey="arc-relay-next-boot", nameKey="arc-relay-operator-v1";
  const voiceKey="arc-relay-voice-v1",voiceKeys=["spokenwelcome","briefingvoice","speechrate","speechvolume"];
  let voiceOverrides={};
  let replayState=null, forcedBoot=false, savedName=null;
  let hostValues={};
  const states={};
  let view="overview",weather=null,latest=null,bridgeStatus="",lastStamp="",pollTimer=0,pollActive=false,paused=false,fps=30;
  const pages=["overview","sensors","recap","environment"];
  let xray=false;
  let media="",audioActive=false,lastAudioAt=0,lastAudioDraw=0,audioLevels=[],logRows=[],nextStatusLog=0;
  const toggles=[["bootsequence","3D boot sequence"],["animations","Chassis animation"],["devicealerts","3D device alerts"],["scanlines","CRT scanlines"],["audioreactive","System audio spectrum"],["clock24","24-hour clock"],["weatherenabled","Weather station"],["fahrenheit","Fahrenheit weather"]];
  const palette={phosphor:[defaults.primarycolor,defaults.accentcolor,defaults.backgroundcolor],glacier:["#8cddf9","#d3bcff","#0a1018"],amber:["#ffca83","#b4e6cb","#15110d"]};
  const rgb=hex=>[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
  const hex=arr=>"#"+arr.map(n=>Math.round(n).toString(16).padStart(2,"0")).join("");
  const mix=(a,b,n)=>hex(a.map((v,i)=>v*(1-n)+b[i]*n));
  function colorValue(value) {
    if(typeof value!=="string") return null;
    if(/^#[0-9a-f]{6}$/i.test(value))return value.toLowerCase();
    const components=value.trim().split(/\s+/).map(Number);
    return components.length===3&&components.every(n=>Number.isFinite(n)&&n>=0&&n<=1)?hex(components.map(n=>n*255)):null;
  }
  function accept(key,value) {
    if(!Object.hasOwn(defaults,key))return;
    if(key.endsWith("color")){const normalized=colorValue(value);if(normalized)settings[key]=normalized;}
    else if(typeof defaults[key]==="boolean"){if(typeof value==="boolean")settings[key]=value;}
    else if(key==="temperatureunit")settings[key]=value==="F"?"F":"C";
    else if(key==="briefingvoice"&&typeof value==="string")settings[key]=value.trim().slice(0,160)||"auto";
    else if((key==="speechrate"||key==="speechvolume")&&Number.isFinite(Number(value))){
      const [low,high]=key==="speechrate"?[-4,4]:[0,100];
      settings[key]=Math.max(low,Math.min(high,Math.round(Number(value))));
    }
    else if(key==="weatherlocation"&&typeof value==="string")settings[key]=value.trim().slice(0,100);
    else if(key==="welcomename"&&typeof value==="string"){
      const name=value.trim().slice(0,40);
      settings[key]=name.replace(/[\uD800-\uDBFF]$/u,"")||defaults.welcomename;
    }
  }
  if(!inEngine)try{Object.entries(JSON.parse(localStorage.getItem(storeKey)||"{}")).forEach(([k,v])=>accept(k,v));}catch(_){}
  try{
    const saved=JSON.parse(localStorage.getItem(voiceKey)||"{}");
    for(const key of voiceKeys)if(saved?.[key]&&"value" in saved[key]){
      voiceOverrides[key]=saved[key];accept(key,saved[key].value);
    }
  }catch(_){}
  try {
    savedName=JSON.parse(localStorage.getItem(nameKey)||"null");
    if(savedName)accept("welcomename",savedName.name);
  } catch(_){}
  try {
    replayState=JSON.parse(sessionStorage.getItem(reloadKey)||"null");
    sessionStorage.removeItem(reloadKey);
    if(replayState && Math.abs(Date.now()-replayState.at)<60000){
      Object.entries(replayState.settings).forEach(([k,v])=>accept(k,v));
      hostValues=replayState.host||{};forcedBoot=true;
    }
  } catch(_){}
  function reloadWallpaper(){
    try{
      sessionStorage.setItem(reloadKey,JSON.stringify({at:Date.now(),settings,host:hostValues}));
      location.reload();
    }catch(_){forcedBoot=true;window.ArcGraphics.replayBoot();}
  }
  function welcome(){
    const build=()=>window.ArcBriefing.build({name:settings.welcomename,weather,sample:latest});
    const briefing=settings.spokenwelcome?window.ArcVoice.briefing(build,{...settings}):null;
    window.ArcWelcome.show(settings.welcomename,{motion:settings.animations,briefing});
  }
  function storeVoicePrefs(){
    try{localStorage.setItem(voiceKey,JSON.stringify(voiceOverrides));}catch(_){}
  }
  function setVoicePreference(key,value){
    accept(key,value);
    voiceOverrides[key]={value:settings[key],host:hostValues[key]??defaults[key]};
    storeVoicePrefs();window.ArcVoiceControls.update(settings);
  }
  function effectOptions(){
    const inactive=paused||document.hidden;
    window.ArcDeviceFX.setOptions({motion:settings.animations,enabled:settings.devicealerts,paused:inactive,fps});
    window.ArcWelcome.setOptions?.({fps,paused:inactive});
  }
  function note(message,kind="") {
    if(logRows[logRows.length-1]?.message===message)return;
    const time=new Date().toLocaleTimeString("en-GB",{hour12:false});
    logRows.push({time,message,kind});logRows=logRows.slice(-18);
    const fragment=document.createDocumentFragment();
    for(const entry of logRows){
      const row=document.createElement("div"),stamp=document.createElement("time"),text=document.createElement("span");
      row.className="log "+entry.kind;stamp.textContent=entry.time;text.textContent=entry.message;row.append(stamp,text);fragment.append(row);
    }
    $("logs").replaceChildren(fragment);
  }
  function transition(key,value,message,kind) {
    if(states[key]!==value){states[key]=value;note(message,kind);}
  }
  function settingsChanged(save=false) {
    const base=rgb(settings.backgroundcolor),ink=rgb(settings.primarycolor),styles=document.documentElement.style;
    const luminance=base[0]*.2126+base[1]*.7152+base[2]*.0722;
    const foreground=luminance>145?[14,22,19]:[232,240,235];
    const neutral=mix(ink,foreground,.77),target=rgb(neutral);
    const vars={"--arc-mint":settings.primarycolor,"--arc-amber":settings.accentcolor,"--base":settings.backgroundcolor,"--primary-rgb":ink.join(","),"--accent-rgb":rgb(settings.accentcolor).join(","),"--panel":mix(base,target,.031),"--subborder":mix(base,target,.135),"--border":mix(base,target,.215),"--low":mix(base,target,.52),"--muted":mix(base,target,.66),"--soft":mix(base,target,.77),"--text":mix(base,target,.98)};
    for(const [k,v] of Object.entries(vars))styles.setProperty(k,v);
    document.body.classList.toggle("scan",settings.scanlines);document.body.classList.toggle("motion",settings.animations);
    window.ArcGraphics?.setOptions({boot:settings.bootsequence||forcedBoot,motion:settings.animations,accent:settings.primarycolor,amber:settings.accentcolor,fps,paused:paused||document.hidden});
    effectOptions();
    window.ArcVoiceControls.update(settings);
    for(const key of ["primarycolor","accentcolor","backgroundcolor"])$("set-"+key).value=settings[key];
    if(document.activeElement!==$("set-weatherlocation"))$("set-weatherlocation").value=settings.weatherlocation;
    if(document.activeElement!==$("set-welcomename"))$("set-welcomename").value=settings.welcomename;
    for(const [id] of toggles)$("set-"+id).checked=id==="fahrenheit"?settings.temperatureunit==="F":settings[id];
    window.ArcWeather?.configure({enabled:settings.weatherenabled,location:settings.weatherlocation,unit:settings.temperatureunit});
    refreshClock();drawAudio(true);
    if(save&&!inEngine)try{localStorage.setItem(storeKey,JSON.stringify(settings));}catch(_){}
  }
  function selectView(name) {
    if(!pages.includes(name))return;
    view=name;
    for(const id of pages){$(id).hidden=id!==view;$(id).classList.toggle("active",id===view);}
    for(const b of document.querySelectorAll("[data-view]")){b.classList.toggle("active",b.dataset.view===name);b.setAttribute("aria-selected",String(b.dataset.view===name));}
    if(name==="sensors")ui.updateMatrix(latest);
    if(name==="overview"){ui.updateHardware(latest);drawAudio(true);}
    if(name==="environment"&&weather)ui.renderSolar(weather);
    window.ArcMemory.setScreen(view,xray);
  }
  function toggleXray(open) {
    xray=!!open;
    $("overview").classList.toggle("xray",xray);
    $("toggle-xray").setAttribute("aria-pressed",String(xray));
    $("toggle-xray").innerHTML=xray?"Close X-ray <span>×</span>":"Chassis X-ray <span>↗</span>";
    if(!xray)window.ArcMemory.returnLive();
    window.ArcGraphics?.setXray?.(xray);
    window.ArcMemory.setScreen(view,xray);
  }
  function showSettings(open) {
    $("settings").hidden=$("settings-scrim").hidden=!open;
    window.ArcSettingsScroll.setOpen(open);
    if(open)window.ArcVoiceControls.refresh();
    if(open)$("close-settings").focus();else $("open-settings").focus();
  }
  function wireControls() {
    window.ArcVoiceControls.mount(setVoicePreference,()=>{showSettings(false);welcome();});
    document.querySelectorAll(".tab").forEach(b=>b.addEventListener("click",()=>selectView(b.dataset.view)));
    document.querySelectorAll(".tab").forEach((b,i,all)=>b.addEventListener("keydown",e=>{
      if(e.key!=="ArrowRight"&&e.key!=="ArrowLeft")return;
      e.preventDefault();const next=all[(i+all.length+(e.key==="ArrowRight"?1:-1))%all.length];next.focus();next.click();
    }));
    $("open-settings").onclick=()=>showSettings(true);$("settings-scrim").onclick=$("close-settings").onclick=()=>showSettings(false);
    document.addEventListener("keydown",e=>{
      if($("settings").hidden)return;
      if(e.key==="Escape"){showSettings(false);return;}
      if(e.key==="Tab"){const a=Array.from($("settings").querySelectorAll("button:enabled,input:enabled,select:enabled,[tabindex='0']")).filter(el=>el.getClientRects().length);if(e.shiftKey&&document.activeElement===a[0]){e.preventDefault();a[a.length-1].focus();}else if(!e.shiftKey&&document.activeElement===a[a.length-1]){e.preventDefault();a[0].focus();}}
    });
    for(const b of document.querySelectorAll("[data-preset]"))b.onclick=()=>{
      [settings.primarycolor,settings.accentcolor,settings.backgroundcolor]=palette[b.dataset.preset];settingsChanged(true);note("Palette loaded / "+b.textContent);
    };
    for(const key of ["primarycolor","accentcolor","backgroundcolor"])$("set-"+key).oninput=e=>{accept(key,e.target.value);settingsChanged(true);};
    for(const [id,label] of toggles){
      const row=document.createElement("label"),input=document.createElement("input");row.className="switch-line";row.textContent=label;input.type="checkbox";input.id="set-"+id;row.append(input);$("switches").append(row);
      input.onchange=()=>{if(id==="fahrenheit")settings.temperatureunit=input.checked?"F":"C";else settings[id]=input.checked;settingsChanged(true);};
    }
    $("use-station").onclick=()=>{accept("weatherlocation",$("set-weatherlocation").value);settingsChanged(true);};
    $("set-weatherlocation").onkeydown=e=>{if(e.key==="Enter")$("use-station").click();};
    $("use-name").onclick=()=>{
      accept("welcomename",$("set-welcomename").value);
      savedName={name:settings.welcomename,host:hostValues.welcomename??defaults.welcomename};
      try{localStorage.setItem(nameKey,JSON.stringify(savedName));}catch(_){}
      showSettings(false);settingsChanged(true);welcome();
    };
    $("set-welcomename").onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();$("use-name").click();}};
    $("replay").onclick=()=>{showSettings(false);reloadWallpaper();};
    const families=document.querySelectorAll("[data-fx-family]");
    for(const button of families)button.onclick=()=>{
      for(const choice of families)choice.setAttribute("aria-pressed",String(choice===button));
    };
    for(const b of document.querySelectorAll("[data-fx-action]"))b.onclick=()=>{
      const family=document.querySelector('[data-fx-family][aria-pressed="true"]').dataset.fxFamily;
      showSettings(false);window.ArcDeviceFX.preview(family,b.dataset.fxAction);
    };
    $("toggle-xray").onclick=()=>toggleXray(!xray);
    $("console-recap").onclick=()=>selectView("recap");
    window.addEventListener("arc-xray-request",e=>toggleXray(e.detail?.active??!xray));
    const history=[];let historyIndex=0;
    $("command-form").onsubmit=e=>{
      e.preventDefault();
      const raw=$("terminal-input").value.trim().slice(0,160);
      if(!raw)return;
      $("terminal-input").value="";
      if(history.at(-1)!==raw)history.push(raw);if(history.length>24)history.shift();historyIndex=history.length;
      note("❯ "+raw);
      const calculation=window.ArcCalculator.evaluate(raw);
      if(calculation){note(calculation.error?"Math / "+calculation.error:"= "+calculation.display,calculation.error?"warn":"good");return;}
      const [name,...args]=raw.toLowerCase().split(/\s+/);
      const commands={overview:()=>{toggleXray(false);selectView("overview");},sensors:()=>selectView("sensors"),weather:()=>selectView("environment"),recap:()=>selectView("recap"),xray:()=>{window.ArcMemory.returnLive();selectView("overview");toggleXray(true);},live:()=>{window.ArcMemory.returnLive();selectView("overview");note("Live telemetry selected.","good");},boot:reloadWallpaper,welcome,config:()=>showSettings(true),clear:()=>{logRows=[];$("logs").replaceChildren();}};
      if(name==="help"){note("Views: overview, sensors, weather, recap, xray.");note("Actions: live, boot, welcome, config, status, clear.");note("Math: 52/12, (4+5)^2, sqrt(81), ans*2.");note("Device previews: usb, audio, bluetooth, wifi, ethernet, charger.");note("Try fx ethernet on or fx charger off.");}
      else if(name==="fx"){
        const action={on:"connected",off:"disconnected",selected:"selected"}[args[1]];
        if(args.length!==2||!action||!window.ArcDeviceFX.preview(args[0],action))note("Try fx usb on or fx wifi off.","warn");
      }
      else if(name==="status"){const c=latest?.cpu?.tempC,g=latest?.gpu?.tempC;note("Uplink "+(bridgeStatus||"connecting")+" · CPU "+(Number.isFinite(c)?c+"°C":"—")+" · GPU "+(Number.isFinite(g)?g+"°C":"—")+".");}
      else if(!args.length&&Object.hasOwn(commands,name))commands[name]();
      else note("Unknown command. Type help.","warn");
    };
    $("terminal-input").addEventListener("keydown",e=>{
      if(e.key==="Enter"&&!e.isComposing){e.preventDefault();$("command-form").requestSubmit();return;}
      if(e.key!=="ArrowUp"&&e.key!=="ArrowDown")return;
      e.preventDefault();historyIndex=Math.max(0,Math.min(history.length,historyIndex+(e.key==="ArrowUp"?-1:1)));e.target.value=history[historyIndex]||"";
    });
    if(inEngine)$("settings-help").textContent="Your name and voice settings are saved on this computer. Set other startup preferences in Wallpaper Engine’s wallpaper properties.";
  }
  function refreshClock(){
    const now=new Date(),tz=Intl.DateTimeFormat().resolvedOptions().timeZone;
    $("clock").textContent=now.toLocaleTimeString("en-GB",{hour12:!settings.clock24,hour:"2-digit",minute:"2-digit",second:"2-digit"}).toUpperCase();
    $("date").textContent=new Intl.DateTimeFormat("en-GB",{weekday:"short",day:"2-digit",month:"short",year:"numeric"}).format(now).replace(/,/g,"").toUpperCase();
    $("clock").title=tz||"System local time";
    $("resolution").textContent="DISPLAY "+Math.round(innerWidth*devicePixelRatio)+" × "+Math.round(innerHeight*devicePixelRatio);
  }
  function uplink(state,sample) {
    const was=bridgeStatus;bridgeStatus=state;
    $("link-state").classList.toggle("online",state==="online");
    $("link-state").innerHTML='<i></i>'+({online:"CONNECTED",offline:"OFFLINE",starting:"WARMING UP",stale:"STALE SAMPLE"}[state]||"CONNECTING");
    if(was!==state){
      if(state==="online"){
        note("Sensor bridge connected.","good");
        const cpu=sample.cpu||{},drives=sample.disks,fans=sample.fans||{};
        if(Number.isFinite(cpu.threads))note(cpu.threads+" logical processors mapped.");
        const count=Object.values(fans).filter(Number.isFinite).length;
        if(count)note(count+" fan tachometers online.");
        if(Array.isArray(drives))note(drives.length+" storage "+(drives.length===1?"volume":"volumes")+" mounted.");
      } else if(state==="offline")note("Hardware readings need Arc Relay Telemetry.","warn");
      else if(state==="stale")note("Sensor timestamp expired.","warn");
      else if(state==="starting")note("Sensor bridge warming up.");
    }
  }
  function acceptSample(s) {
    if(!s||s.version!==1||!s.cpu||!s.system||!Number.isFinite(Date.parse(s.timestamp)))throw new Error("Unrecognized sample");
    if(Math.abs(Date.now()-Date.parse(s.timestamp))>18000){clearSample("stale");return;}
    uplink("online",s);latest=s;
    window.ArcDiscovery.sample(s);
    window.ArcDiscovery.devices(s.devices,settings.devicealerts&&!paused&&!document.hidden,note);
    if(lastStamp===s.timestamp)return;
    lastStamp=s.timestamp;
    ui.updateMast(s);
    if(view==="overview")ui.updateHardware(s);else if(view==="sensors")ui.updateMatrix(s);
    window.ArcMemory.sampleUpdate(s);
    if(!nextStatusLog)nextStatusLog=Date.now()+60000;
    if(Date.now()>=nextStatusLog){nextStatusLog=Date.now()+60000;const readings=[["CPU",s.cpu.tempC],["GPU",s.gpu?.tempC]].filter(([,v])=>Number.isFinite(v));if(readings.length)note(readings.map(([k,v])=>k+" "+Math.round(v)+"°C").join(" / ")+".");}
    const ac=s.battery?.ac;
    if(typeof ac==="boolean"){
      if(states.ac===undefined||!Object.hasOwn(s.devices?.counts||{},"charger"))transition("ac",ac,ac?"Power source / AC adapter.":"Power source / battery.",ac?"":"warn");
      else states.ac=ac;
    }
    for(const key of ["cpu","gpu"]){const v=s[key]?.tempC;if(!Number.isFinite(v))continue;const hot=v>=window.ArcBriefing.thermalLimits[key];if(states[key+"Hot"]!==undefined&&states[key+"Hot"]!==hot)note(key.toUpperCase()+(hot?" thermal threshold reached.":" temperature below threshold."),hot?"warn":"good");states[key+"Hot"]=hot;}
  }
  function clearSample(status){
    const changed=latest!==null||bridgeStatus!==status;latest=null;lastStamp="";uplink(status);
    window.ArcDiscovery.unavailable(status);
    if(changed){ui.updateMast(null);ui.updateHardware(null);window.ArcMemory.sampleUpdate(null);if(view==="sensors")ui.updateMatrix(null);}
  }
  async function poll() {
    clearTimeout(pollTimer);
    if(pollActive||paused||document.hidden)return;
    pollActive=true;
    const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),3200);
    try{
      const response=await fetch("http://127.0.0.1:47831/telemetry",{signal:controller.signal,cache:"no-store",credentials:"omit",referrerPolicy:"no-referrer"});
      if(response.status===503)clearSample("starting");else if(!response.ok)clearSample("offline");else acceptSample(await response.json());
    }catch(_){clearSample("offline");}
    finally{clearTimeout(timeout);pollActive=false;if(!paused&&!document.hidden)pollTimer=setTimeout(poll,window.ArcDiscovery.awaitingSample()?300:bridgeStatus==="offline"?4800:2000);}
  }
  function drawAudio(force=false) {
    if(view!=="overview"||paused||document.hidden)return;
    const now=performance.now();if(!force&&now-lastAudioDraw<1000/Math.min(24,fps))return;lastAudioDraw=now;
    const c=$("audio-canvas"),r=c.getBoundingClientRect();if(r.width<2||r.height<2)return;
    const dpr=Math.min(2,devicePixelRatio||1),w=Math.round(r.width*dpr),h=Math.round(r.height*dpr);
    if(c.width!==w||c.height!==h){c.width=w;c.height=h;}
    const ctx=c.getContext("2d");if(!ctx)return;ctx.clearRect(0,0,w,h);
    const count=40,step=w/count,live=settings.audioreactive&&audioActive&&now-lastAudioAt<1400;
    let max=0;
    for(let b=0;b<count;b++){
      const ix=Math.floor(b*64/count),next=Math.max(ix+1,Math.floor((b+1)*64/count));
      let amp=0;
      if(live)for(let i=ix;i<next;i++)amp=Math.max(amp,audioLevels[i]||0,audioLevels[64+i]||0);
      max=Math.max(max,amp);amp=Math.pow(Math.max(0,Math.min(1,amp)),.55);
      const bar=Math.max(dpr,h*amp);ctx.fillStyle=b>30?settings.accentcolor:settings.primarycolor;ctx.globalAlpha=amp>0?.83:.26;ctx.fillRect(b*step,h-bar,Math.max(1,step*.63),bar);
    }
    ctx.globalAlpha=1;
    $("media-label").textContent=!settings.audioreactive?"Spectrum disabled":media||(!inEngine?"Wallpaper Engine input":max>.001?"System audio · active":"Listening for audio");
  }
  function setPaused(isPaused){if(paused!==!!isPaused)window.ArcDiscovery.resetDevices();paused=!!isPaused;window.ArcGraphics?.setOptions({paused:paused||document.hidden});effectOptions();if(paused){clearTimeout(pollTimer);}else poll();}
  window.addEventListener("arc-boot-start",()=>{window.ArcWelcome.hide();window.ArcDiscovery.start(note,poll);});
  window.addEventListener("arc-boot-ended",e=>{forcedBoot=false;window.ArcDiscovery.finishIntro();if(!e.detail.cancelled)welcome();});
  window.ArcMemory.init({inspect:()=>{selectView("overview");toggleXray(true);},recap:()=>selectView("recap")});
  wireControls();
  window.addEventListener("arc-weather",e=>{
    weather=e.detail;ui.updateWeather(weather);
    window.ArcGraphics?.setDiscovery?.(undefined,weather);
    const messages={live:"Weather received / "+weather.city+".",cached:"Weather cache / "+weather.city+".",unavailable:"Weather unavailable / "+(weather.error||"retry queued")+".",disabled:"Weather station disabled."};
    if(messages[weather.status])transition("weather",weather.status+"|"+weather.city,messages[weather.status],weather.status==="unavailable"?"warn":weather.status==="live"?"good":"");
  });
  window.wallpaperPropertyListener={
    applyUserProperties(props){const previouslySpoken=settings.spokenwelcome;Object.entries(props||{}).forEach(([key,item])=>{
      if(!item||!("value" in item)||!Object.hasOwn(defaults,key))return;
      if(voiceKeys.includes(key)&&Object.hasOwn(voiceOverrides,key)){
        if(voiceOverrides[key].host===item.value){hostValues[key]=item.value;return;}
        delete voiceOverrides[key];storeVoicePrefs();
      }
      if(key==="welcomename"&&savedName){
        if(item.value===savedName.host){hostValues[key]=item.value;return;}
        savedName=null;try{localStorage.removeItem(nameKey);}catch(_){}
      }
      if(hostValues[key]!==item.value)accept(key,item.value);
      hostValues[key]=item.value;
    });settingsChanged();
      if(previouslySpoken&&!settings.spokenwelcome&&document.querySelector(".arc-welcome"))welcome();
    },
    applyGeneralProperties(props){if(Number.isFinite(props?.fps)){fps=Math.max(1,Math.min(120,props.fps));window.ArcGraphics?.setOptions({fps});effectOptions();}},
    setPaused
  };
  if(inEngine)window.wallpaperRegisterAudioListener(data=>{
    if(!settings.audioreactive||paused||document.hidden||view!=="overview")return;
    if(data&&data.length>=128){audioActive=true;lastAudioAt=performance.now();audioLevels=data;drawAudio();}
  });
  if(typeof window.wallpaperRegisterMediaPropertiesListener==="function")window.wallpaperRegisterMediaPropertiesListener(e=>{media=[e?.title,e?.artist].filter(Boolean).join(" / ");drawAudio(true);});
  if(typeof window.wallpaperRegisterMediaStatusListener==="function")window.wallpaperRegisterMediaStatusListener(e=>{if(!e?.enabled){media="";drawAudio(true);}});
  note("Terminal interface initialized.");
  ui.updateMast(null);ui.updateHardware(null);settingsChanged();poll();
  if(settings.spokenwelcome)window.ArcVoiceControls.refresh();
  setInterval(()=>{if(!paused&&!document.hidden){refreshClock();if(!audioActive||performance.now()-lastAudioAt>1400)drawAudio(true);if(view==="environment"&&weather)ui.renderSolar(weather);}},1000);
  window.addEventListener("resize",()=>{refreshClock();drawAudio(true);});
  document.addEventListener("visibilitychange",()=>{window.ArcDiscovery.resetDevices();window.ArcGraphics?.setOptions({paused:paused||document.hidden});effectOptions();if(document.hidden)clearTimeout(pollTimer);else if(!paused)poll();});
})();

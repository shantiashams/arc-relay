/* Sample history, recap and GPU inspection share one measured time axis. */
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const minute = 60000, retention = 240 * minute;
  const num = Number.isFinite;
  const time = (ms, seconds=true) => num(ms) ? new Date(ms).toLocaleTimeString("en-GB", {hour:"2-digit", minute:"2-digit", ...(seconds ? {second:"2-digit"} : {})}) : "—";
  const format = (value, unit, digits=0) => num(value) ? value.toLocaleString("en-US",{maximumFractionDigits:digits})+" "+unit : "—";
  const elapsed = ms => ms >= minute ? Math.floor(ms/minute)+"m "+Math.floor(ms%minute/1000)+"s" : Math.floor(ms/1000)+"s";
  const power={key:"gpuPowerW",name:"GPU POWER",unit:"W",color:"var(--arc-amber)",decimals:1};
  const gpuTemp={key:"gpuTempC",name:"GPU TEMP",unit:"°C",color:"var(--arc-mint)"};
  const cpuTemp={key:"cpuTempC",name:"CPU TEMP",unit:"°C",color:"var(--soft)"};
  const fan={key:"gpuRPM",name:"GPU FAN",unit:"RPM",color:"var(--arc-mint)"};
  const xrChannels=[power,gpuTemp,fan], allChannels=[power,gpuTemp,cpuTemp,fan];
  const cache=new Map();
  let latest=null, short=[], archiveFloor=Infinity, state="waiting", loading=false, nextFetch=0, nextPrune=0;
  let screen="overview", xray=false, frozen=null, frozenRows=[], selected=null, period="30", mark=null, lastRows=[], hooks={};
  let bridgeSupportsArchive=false, storage="disk";
  const markKey="arc-relay-session-marker-v2";
  function validMark(x){return x&&num(x.start)&&x.start>0&&x.start<=Date.now()&&(!x.end||(num(x.end)&&x.end>=x.start))&&(x.end||Date.now())>Date.now()-retention;}
  function restoreMark(){try{const value=JSON.parse(localStorage.getItem(markKey));mark=validMark(value)?value:null;}catch(_){mark=null;}}
  function saveMark(){try{localStorage.setItem(markKey,JSON.stringify(mark));}catch(_){}}
  function normalized(s){
    if(!s)return null;
    const ms=num(s.timeMs)?s.timeMs:Date.parse(s.timestamp);
    if(!num(ms))return null;
    return {...s,timeMs:ms};
  }
  function fromLive(s){
    if(!s)return null;
    return normalized({timestamp:s.timestamp,cpuPct:s.cpu?.loadPct,gpuPct:s.gpu?.loadPct,memoryPct:s.memory?.loadPct,cpuTempC:s.cpu?.tempC,gpuTempC:s.gpu?.tempC,gpuPowerW:s.gpu?.powerW,gpuClockMHz:s.gpu?.clockMHz,gpuRPM:s.fans?.gpuRPM,cpuRPM:s.fans?.cpuRPM,midRPM:s.fans?.midRPM,vramUsedMB:s.gpu?.usedMB});
  }
  function add(row) {
    if(!row)return;
    const previous=cache.get(row.timeMs);
    cache.set(row.timeMs,previous?{...previous,...row}:row);
  }
  function sorted(){return [...cache.values()].sort((a,b)=>a.timeMs-b.timeMs);}
  function connected(a,b){return !!a&&!!b&&b.timeMs-a.timeMs<=12000&&b.timeMs>=a.timeMs&&(!a.sessionId||!b.sessionId||a.sessionId===b.sessionId);}
  function nearest(rows,ms){
    if(!rows.length)return -1;
    let lo=0,hi=rows.length-1;
    while(lo<hi){const mid=(lo+hi)>>1;if(rows[mid].timeMs<ms)lo=mid+1;else hi=mid;}
    return lo>0&&ms-rows[lo-1].timeMs<rows[lo].timeMs-ms?lo-1:lo;
  }
  function historyBounds(){
    const now=Date.now();
    return period==="mark"&&mark?[Math.max(now-retention,mark.start),Math.min(now,mark.end||now)]:[now-(Number(period)||30)*minute,now];
  }
  async function loadArchive(force=false){
    if(loading||screen!=="recap"||document.hidden||!latest||(!force&&Date.now()<nextFetch))return;
    if(!bridgeSupportsArchive){state="buffer";renderRecap();return;}
    const [start]=historyBounds(),mins=Math.max(1,Math.min(240,Math.ceil((Date.now()-start)/minute)));
    const full=archiveFloor>start+5000;
    const existing=sorted();
    // The archive's own cursor must advance independently of the faster live stream.
    const incremental=!full&&num(loadArchive.cursor);
    const params=new URLSearchParams({minutes:String(incremental?240:mins)});
    if(incremental)params.set("since",String(loadArchive.cursor));
    loading=true;nextFetch=Date.now()+15000;
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),6500);
    try{
      const response=await fetch("http://127.0.0.1:47831/history?"+params,{cache:"no-store",credentials:"omit",referrerPolicy:"no-referrer",signal:controller.signal});
      if(!response.ok)throw Error("Archive unavailable");
      const result=await response.json();
      if(result.version!==2||!Array.isArray(result.samples))throw Error("Recorder version");
      storage=result.storage==="memory"?"memory":"disk";
      for(const s of result.samples)add(normalized(s));
      if(full)archiveFloor=Math.min(archiveFloor,start);
      if(result.samples.length){const tail=normalized(result.samples[result.samples.length-1]);if(tail)loadArchive.cursor=Math.max(loadArchive.cursor||0,tail.timeMs);}
      state="recording";
    }catch(_){state=existing.length?"buffer":"offline";}
    finally{
      clearTimeout(timer);loading=false;
      if(screen==="recap"){renderRecap();if(archiveFloor>historyBounds()[0]+5000&&state==="recording")loadArchive(true);}
    }
  }
  function sampleUpdate(s){
    latest=s;bridgeSupportsArchive=!!s&&s.recorderVersion>=2;
    if(!s){state="offline";nextFetch=0;short=[];}
    else {
      short=(s.history||[]).map(normalized).filter(Boolean);
      for(const row of short)add(row);
      const current=fromLive(s);add(current);
      if(current){if(!short.length||short.at(-1).timeMs!==current.timeMs)short.push(current);else short[short.length-1]={...short.at(-1),...current};}
      if(state==="offline"||state==="waiting")state=bridgeSupportsArchive?"recording":"buffer";
    }
    if(Date.now()>nextPrune){for(const stamp of cache.keys())if(stamp<Date.now()-retention)cache.delete(stamp);nextPrune=Date.now()+minute;}
    if(screen==="recap"){renderRecap();loadArchive();}
    if(screen==="overview")renderXray();
  }

  // Reduce dense traces by keeping the local extrema in chronological order.
  function lineFor(rows,channel,start,end) {
    let path="",bucket=-1,group=[],prev=null,min=Infinity,max=-Infinity;
    for(const r of rows){if(num(r[channel.key])){min=Math.min(min,r[channel.key]);max=Math.max(max,r[channel.key]);}}
    if(!num(min))return {path:"",range:"—"};
    const spread=Math.max(max-min,channel.unit==="RPM"?100:2),low=Math.max(0,min-spread*.12),high=Math.max(low+1,max+spread*.12);
    function flush(){
      if(!group.length)return;
      let lowest=group[0],highest=group[0];
      for(const p of group){if(p[1]<lowest[1])lowest=p;if(p[1]>highest[1])highest=p;}
      const points=[...new Set([group[0],lowest,highest,group.at(-1)])].sort((a,b)=>a[0]-b[0]);
      for(const p of points){path+=(prev?" L":" M")+p[0].toFixed(1)+" "+p[1].toFixed(1);if(!prev)path+=" l.05 0";prev=p;}
      group=[];
    }
    let last=null;
    for(const row of rows){
      const v=row[channel.key];
      if(!num(v)||!connected(last,row)){flush();prev=null;bucket=-1;}
      if(num(v)){const x=1000*(row.timeMs-start)/Math.max(1,end-start),y=100*(1-(v-low)/(high-low)),cell=Math.floor(x/2);if(cell!==bucket){flush();bucket=cell;}group.push([x,y]);}
      last=row;
    }
    flush();
    const range=(min===max?format(min,channel.unit,channel.decimals):Math.floor(low).toLocaleString("en-US")+"–"+Math.ceil(high).toLocaleString("en-US")+" "+channel.unit);
    return {path,range};
  }
  function traces(holder,rows,channels,start,end,cursor,onPick) {
    if(!rows.some(r=>channels.some(c=>num(r[c.key])))){holder.innerHTML='<div class="trace-empty">Waiting for recorded sensor values.</div>';holder.onpointerdown=null;return;}
    const x=cursor===null?null:1000*(cursor-start)/Math.max(1,end-start);
    const line=num(x)&&x>=0&&x<=1000?'<path d="M'+x.toFixed(2)+' 0v100" stroke="var(--text)" stroke-dasharray="3 3" opacity=".7" vector-effect="non-scaling-stroke"/>':"";
    holder.innerHTML=channels.map(c=>{
      const shape=lineFor(rows,c,start,end);
      return '<div class="trace-lane"><div class="trace-label"><b>'+c.name+'</b><span>'+shape.range+'</span></div><svg class="trace-surface" role="img" aria-label="'+c.name+' over time" viewBox="0 0 1000 100" preserveAspectRatio="none"><path d="'+shape.path+'" fill="none" stroke="'+c.color+'" stroke-width="1.45" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>'+line+'</svg></div>';
    }).join("")+'<div class="trace-axis"><span>'+time(start)+'</span><span>'+time(end)+'</span></div>';
    holder.onpointerdown=e=>{
      const plot=e.target.closest(".trace-surface");if(!plot||!onPick)return;
      const b=plot.getBoundingClientRect(),ms=start+Math.max(0,Math.min(1,(e.clientX-b.left)/b.width))*(end-start);
      const idx=nearest(rows,ms);if(idx>=0)onPick(rows[idx]);
    };
  }
  function peak(rows,key){let best=null;for(const r of rows)if(num(r[key])&&(!best||r[key]>best[key]))best=r;return best;}
  // Compare an observed sustained load with its preceding fan-speed baseline.
  function cooling(rows) {
    let start=-1,lastBurst=null;
    for(let i=0;i<=rows.length;i++){
      const r=rows[i],gap=i>0&&r&&!connected(rows[i-1],r);
      if(start>=0&&(gap||!r||!num(r.gpuPct)||r.gpuPct<65)){
        if(rows[i-1].timeMs-rows[start].timeMs>=20000)lastBurst={start,end:i-1};
        start=-1;
      }
      if(r&&num(r.gpuPct)&&r.gpuPct>=65&&start<0)start=i;
    }
    if(!lastBurst)return "Cooling analysis needs at least 20 seconds of GPU load at 65% or higher.";
    const a=lastBurst.start,b=lastBurst.end,base=[];
    for(let j=a-1;j>=0&&connected(rows[j],rows[j+1])&&rows[a].timeMs-rows[j].timeMs<=60000;j--){
      if(!num(rows[j].gpuPct)||rows[j].gpuPct>=65)break;
      if(num(rows[j].gpuRPM))base.push(rows[j].gpuRPM);
    }
    if(base.length<5)return "The recorded GPU load burst has too few preceding fan readings to establish a cooling baseline.";
    base.sort((v,w)=>v-w);const baseline=base[Math.floor(base.length/2)],limit=baseline+Math.max(150,baseline*.10);
    let settled=null,rose=rows.slice(a,b+1).some(r=>num(r.gpuRPM)&&r.gpuRPM>limit);
    for(let j=b+1;j<rows.length;j++){
      const row=rows[j];if(!connected(rows[j-1],row)||!num(row.gpuRPM)||!num(row.gpuPct)||row.gpuPct>=65)break;
      if(row.gpuRPM>limit){rose=true;settled=null;}
      else if(rose){settled=settled??row.timeMs;if(row.timeMs-settled>=10000)return "GPU fan returned to its pre-load band "+elapsed(settled-rows[b].timeMs)+" after the load burst (baseline "+format(baseline,"RPM")+").";}
    }
    return rose?"GPU fan rose above its pre-load band. A sustained return has yet to be observed.":"GPU load reached the burst threshold. No rise above the fan’s pre-load band was observed.";
  }
  function openSnapshot(row){
    if(!row)return;
    const all=sorted(),near=all.filter(r=>Math.abs(r.timeMs-row.timeMs)<=minute);
    frozen={...row};frozenRows=near;selected=row.timeMs;
    hooks.inspect();renderXray();
  }
  function renderXray(){
    const r=frozen||fromLive(latest);
    window.ArcGraphics?.setTelemetry({cpu:r?.cpuPct,gpu:r?.gpuPct,cpuTempC:r?.cpuTempC,cpuFanRPM:r?.cpuRPM,midFanRPM:r?.midRPM,gpuTempC:r?.gpuTempC,gpuPowerW:r?.gpuPowerW,gpuFanRPM:r?.gpuRPM});
    if(!xray||screen!=="overview")return;
    $("xr-gpu").textContent=latest?.gpu?.name||"Graphics adapter";
    $("xr-mode").textContent=frozen?"RECORDED SAMPLE":latest?"LIVE":"AWAITING SENSOR";
    $("xr-time").textContent=r?time(r.timeMs):"";
    $("xr-mode").closest(".xray-transport").classList.toggle("rewound",!!frozen);
    $("xr-live").hidden=!frozen;
    for(const [id,v,u,p] of [["xr-thermal",r?.gpuTempC,"°C",0],["xr-watts",r?.gpuPowerW,"W",1],["xr-rpm",r?.gpuRPM,"RPM",0],["xr-load",r?.gpuPct,"%",0],["xr-clock",r?.gpuClockMHz,"MHz",0],["xr-vram",r?.vramUsedMB,"MiB",0]])$(id).textContent=format(v,u,p);
    const end=frozen?frozen.timeMs+minute:r?.timeMs||Date.now(),start=end-2*minute;
    const rows=(frozen?frozenRows:short).filter(s=>s.timeMs>=start&&s.timeMs<=end);
    traces($("xr-plot"),rows,xrChannels,start,end,frozen?.timeMs??null,openSnapshot);
  }
  function returnLive(){frozen=null;frozenRows=[];selected=null;renderXray();}
  function renderRecap(){
    if(screen!=="recap")return;
    const [from,to]=historyBounds(),rows=sorted().filter(r=>r.timeMs>=from&&r.timeMs<=to);
    lastRows=rows;
    const isMarked=period==="mark"&&mark;
    $("rec-state").textContent=!latest?(rows.length?"LOCAL BUFFER":"OFFLINE"):state==="buffer"?"LIVE BUFFER":bridgeSupportsArchive?(archiveFloor===Infinity?"LOADING ARCHIVE":storage==="memory"?"MEMORY ONLY":"RECORDER ONLINE"):"LIVE BUFFER";
    $("rec-count").textContent=rows.length.toLocaleString("en-US")+" SAMPLES";
    $("rec-span").textContent=rows.length?time(rows[0].timeMs,false)+" — "+time(rows.at(-1).timeMs,false):"Awaiting recorder";
    for(const b of document.querySelectorAll("[data-period]")){b.setAttribute("aria-pressed",String(b.dataset.period===period));if(b.dataset.period==="mark")b.disabled=!mark;}
    $("mark-session").textContent=mark&&!mark.end?"Finish session":"Start session";
    const idx=selected===null?rows.length-1:nearest(rows,selected),current=rows[idx];
    const slider=$("rec-slider");slider.max=Math.max(0,rows.length-1);slider.value=Math.max(0,idx);slider.disabled=rows.length<2;
    $("rec-clock").textContent=time(current?.timeMs);$("rec-inspect").disabled=!current;
    const first=rows[0]?.timeMs??from,last=rows.at(-1)?.timeMs??to;
    traces($("rec-plot"),rows,allChannels,first===last?first-2000:first,last,selected===null?null:current?.timeMs,row=>{selected=row.timeMs;renderRecap();});
    const maxima=allChannels.map(c=>peak(rows,c.key));
    const nodes=allChannels.map((c,i)=>{
      const b=document.createElement("button"),p=maxima[i];b.className="peak-button";b.disabled=!p;
      b.innerHTML='<span class="eyebrow">'+c.name+'</span><b>'+format(p?.[c.key],c.unit,c.decimals)+'</b><time>'+time(p?.timeMs)+'</time><i>↗</i>';
      b.title="Inspect the peak "+c.name.toLowerCase()+" sample in X-ray";if(p)b.onclick=()=>openSnapshot(p);return b;
    });
    $("peak-list").replaceChildren(...nodes);
    const sampled=rows.reduce((total,r,i)=>total+(i&&connected(rows[i-1],r)?r.timeMs-rows[i-1].timeMs:0),0);
    const prefix=isMarked?(mark.end?"Marked session":"Open session"):"Recorded";
    const emptyMessage=latest?(isMarked&&mark.end?"No samples were recorded inside this marked interval.":"Waiting for the first sample in this interval."):"Run the Arc Relay sensor companion to record on this PC.";
    $("rec-summary").textContent=rows.length?prefix+" · "+elapsed(sampled)+" of observations. "+(maxima[0]?"GPU power peaked at "+format(maxima[0].gpuPowerW,"W",1)+" at "+time(maxima[0].timeMs)+".":"GPU power readings are unavailable in this window."):emptyMessage;
    $("rec-cooling").textContent=rows.length?cooling(rows):"The recorder retains up to four hours of measurements.";
    const fields=[["CPU LOAD","cpuPct","%"],["GPU LOAD","gpuPct","%"],["GPU POWER","gpuPowerW","W"],["CPU TEMP","cpuTempC","°C"],["GPU TEMP","gpuTempC","°C"],["GPU FAN","gpuRPM","RPM"]];
    $("rec-sample").innerHTML=fields.map(([label,key,u])=>'<div><span class="eyebrow">'+label+'</span><b>'+format(current?.[key],u,key==="gpuPowerW"?1:0)+'</b></div>').join("");
  }
  function setScreen(name,activeXray){
    screen=name;xray=activeXray;
    if(screen==="overview")renderXray();
    if(screen==="recap"){renderRecap();loadArchive(true);}
  }
  function init(options) {
    hooks=options;restoreMark();
    for(const b of document.querySelectorAll("[data-period]"))b.onclick=()=>{period=b.dataset.period;selected=null;renderRecap();loadArchive(true);};
    $("mark-session").onclick=()=>{
      if(mark&&!mark.end)mark.end=Date.now();else mark={start:Date.now(),end:null};
      period="mark";selected=null;saveMark();renderRecap();loadArchive(true);
    };
    $("rec-slider").oninput=e=>{const r=lastRows[Number(e.target.value)];if(r){selected=r.timeMs;renderRecap();}};
    $("rec-inspect").onclick=()=>{const r=lastRows[Number($("rec-slider").value)];openSnapshot(r);};
    $("xr-live").onclick=returnLive;
    $("xr-to-recap").onclick=hooks.recap;
  }
  window.ArcMemory=Object.freeze({init,sampleUpdate,setScreen,returnLive});
})();

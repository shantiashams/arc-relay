/* Display transforms for sampled hardware and forecast values. */
(() => {
  "use strict";
  const el = id => document.getElementById(id);
  const num = Number.isFinite;
  const fmt = (value, precision=0) => num(value) ? Number(value.toFixed(precision)).toLocaleString("en-US", {maximumFractionDigits:precision}) : "—";
  const withUnit = (v,u,precision=0) => num(v) ? fmt(v,precision) + u : "—";
  const set = (id,value) => { const node=el(id); if (node.textContent !== String(value)) node.textContent=value; };
  const esc = value => String(value).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const clampPct = n => Math.max(0, Math.min(100, num(n) ? n : 0));
  const rate = value => {
    if (!num(value)) return "—";
    let i = 0;
    while (value >= 1024 && i < 3) { value /= 1024; i++; }
    return fmt(value, i ? 1 : 0) + " " + ["B/s","KiB/s","MiB/s","GiB/s"][i];
  };
  const unit = (id,v,u,p=0) => { el(id).innerHTML = num(v) ? fmt(v,p) + " <small>" + u + "</small>" : "—"; };
  const shortCPU = name => (name||"Awaiting processor").replace(/\(R\)|\(TM\)/g,"").replace(/\s+/g," ");
  const shortModel = name => (name||"Local machine").split("_")[0];
  const asGhz = v => num(v) ? withUnit(v/1000," GHz",2) : "—";
  const duration = v => !num(v) ? "—" : (v>=86400 ? Math.floor(v/86400)+"d " : "") + Math.floor(v%86400/3600)+"h "+Math.floor(v%3600/60)+"m";
  const rows = data => data.map(([k,v])=>'<div class="metric-row"><span>'+esc(k)+'</span><b>'+esc(v??"—")+'</b></div>').join("");
  function updateMast(s) {
    const bank=el("fan-bank");
    const positions=[["CPU","cpuRPM"],["GPU","gpuRPM"],["AUX","midRPM"]];
    if(!bank.childElementCount)bank.innerHTML=positions.map(([label,key])=>'<div class="fan-item off" id="tach-'+key+'"><svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="18.5" fill="none" stroke="currentColor" stroke-dasharray="23 3 1 3" opacity=".5"/><use href="#i-fan"/></svg><div><span class="eyebrow">'+label+' FAN</span><b><span></span> <small>RPM</small></b></div></div>').join("");
    for(const [,key] of positions){const rpm=s?.fans?.[key],node=el("tach-"+key);node.querySelector("b span").textContent=fmt(rpm);node.classList.toggle("off",!num(rpm)||rpm<=0);}
    set("uptime","UPTIME "+duration(s?.uptimeSec));set("os-label",(s?.system?.os||"LOCAL SYSTEM").replace(/^Microsoft\s+/,""));
  }
  function poly(history,key,w,h,max,stroke,area=false) {
    const visible=history.slice(-60);
    const segments=[];
    let points=[];
    visible.forEach((sample,i)=>{
      if(!num(sample[key])) { if(points.length) segments.push(points); points=[]; return; }
      const x=(59-visible.length+1+i)*w/59;
      const y=2+(h-4)*(1-Math.min(1,Math.max(0,sample[key])/max));
      points.push([x.toFixed(1),y.toFixed(1)]);
    });
    if(points.length) segments.push(points);
    return segments.map(group=>{
      const line=group.map((p,i)=>(i?"L":"M")+p.join(" ")).join(" ");
      const first=group[0],last=group[group.length-1];
      const fill=area ? '<path d="'+line+" L"+last[0]+" "+h+" L"+first[0]+" "+h+' Z" fill="'+stroke+'" opacity=".09"/>' : "";
      return fill+'<path d="'+line+'" fill="none" stroke="'+stroke+'" stroke-width="1.5" stroke-linejoin="round" vector-effect="non-scaling-stroke"/><circle cx="'+last[0]+'" cy="'+last[1]+'" r="1.7" fill="'+stroke+'"/>';
    }).join("");
  }
  const seriesMax = (history,keys,floor) => Math.max(floor,...history.map(d=>Math.max(0,...keys.map(k=>num(d[k])?d[k]:0))));
  function volumeCapacity(d, precision) {
    if (!num(d.totalBytes) || !num(d.usedBytes))
      return fmt(d.usedGB,precision)+" / "+fmt(d.totalGB,precision)+" GiB";
    const units=["B","KiB","MiB","GiB","TiB"];
    const unitIndex=bytes=>Math.max(0,Math.min(units.length-1,Math.floor(Math.log2(Math.max(1,bytes))/10)));
    const totalUnit=unitIndex(d.totalBytes), usedUnit=d.usedBytes?unitIndex(d.usedBytes):totalUnit;
    const format=(bytes,i)=>{const value=bytes/(1024**i);return fmt(value,i===0?0:Math.max(precision,value<10?1:0));};
    return format(d.usedBytes,usedUnit)+(usedUnit===totalUnit?"":" "+units[usedUnit])+" / "+format(d.totalBytes,totalUnit)+" "+units[totalUnit];
  }
  let volumeMarkup="";
  function updateVolumes(disks) {
    const list=el("volumes");
    const count=disks?.length??0;
    set("disk-count",disks?count+(count===1?" VOLUME":" VOLUMES"):"VOLUMES");
    const markup=count?disks.map(d=>{
      const folderMount=d.name?.length>3;
      const label=folderMount?[d.label,d.name].filter(Boolean).join(" · "):(d.label || (d.driveType==="removable"?"Removable":""));
      return '<div class="volume" data-drive="'+esc(d.name)+'"><span class="drive-letter">'+(folderMount?"DIR":esc(d.name))+'</span>'+
        '<span class="volume-info">'+(label?'<span class="volume-label" title="'+esc(label)+'">'+esc(label)+'</span>':'')+
        '<span>'+volumeCapacity(d,0)+'</span></span><b>'+withUnit(d.loadPct,"%")+'</b><div class="track"><i style="width:'+clampPct(d.loadPct)+'%"></i></div></div>';
    }).join(""):'<span class="empty">'+(disks?"No mounted local volumes":"Awaiting volume counters")+'</span>';
    if(markup===volumeMarkup)return;
    const previous=new Set(Array.from(list.querySelectorAll(".volume"),row=>row.dataset.drive));
    const scroll=list.scrollTop;
    volumeMarkup=markup;
    list.innerHTML=markup;
    list.scrollTop=scroll;
    if(previous.size && list.clientHeight && list.scrollHeight>list.clientHeight){
      const added=Array.from(list.children).find(row=>row.dataset.drive && !previous.has(row.dataset.drive));
      if(added){
        const row=added.getBoundingClientRect(), bounds=list.getBoundingClientRect();
        if(row.bottom>bounds.bottom)list.scrollTop+=row.bottom-bounds.bottom;
        else if(row.top<bounds.top)list.scrollTop+=row.top-bounds.top;
      }
    }
  }
  function updateHardware(sample) {
    const s=sample||{}, cpu=s.cpu||{},gpu=s.gpu||{},mem=s.memory||{},bat=s.battery||{},sys=s.system||{},net=s.network||{},store=s.storage||{};
    const history=Array.isArray(s.history)?s.history:[];
    set("cpu-load",fmt(cpu.loadPct));set("gpu-load",fmt(gpu.loadPct));
    set("cpu-name",shortCPU(cpu.name));set("gpu-name",gpu.name||"Awaiting graphics adapter");
    set("mem-load",withUnit(mem.loadPct,"%"));set("mem-info",fmt(mem.usedGB,1)+" / "+fmt(mem.totalGB,1)+" GiB");
    el("mem-bar").style.width=clampPct(mem.loadPct)+"%";
    const grid='<path d="M0 14h160M0 28h160M0 41h160" fill="none" stroke="var(--subborder)" stroke-dasharray="2 3"/>';
    for(const [id,key,color] of [["cpu-chart","cpuPct","var(--arc-mint)"],["gpu-chart","gpuPct","var(--arc-amber)"]]){
      el(id).innerHTML=grid+poly(history,key,160,42,seriesMax(history,[key],10)*1.1,color,true);
    }
    set("host-model",shortModel(sys.model));
    unit("cpu-clock",cpu.tempC,"°C");unit("gpu-temp",gpu.tempC,"°C");unit("gpu-power",gpu.powerW,"W",1);unit("bat-pct",bat.percent,"%");
    set("net-rx",rate(net.rxBps));set("net-tx",rate(net.txBps));set("network-name",(net.name||"NETWORK").toUpperCase());
    const scale=seriesMax(history,["rxBps","txBps"],256)*1.12;
    set("net-scale",history.length?"120 S  /  "+rate(scale)+" MAX":"120 S");
    el("network-chart").innerHTML=poly(history,"rxBps",560,65,scale,"var(--arc-mint)",true)+poly(history,"txBps",560,65,scale,"var(--arc-amber)");
    set("disk-read",rate(store.readBps));set("disk-write",rate(store.writeBps));
    updateVolumes(Array.isArray(s.disks)?s.disks:null);
  }
  function updateMatrix(sample) {
    const s=sample||{},cpu=s.cpu||{},gpu=s.gpu||{},mem=s.memory||{},net=s.network||{},sys=s.system||{},bat=s.battery||{},fan=s.fans||{},store=s.storage||{};
    set("matrix-cpu",shortCPU(cpu.name));set("cores-count",fmt(cpu.cores)+" CORES / "+fmt(cpu.threads)+" THREADS");
    const cores=cpu.perCorePct||[];
    el("core-grid").innerHTML=cores.length?cores.map((v,i)=>'<div class="core"><div><span>LP '+String(i).padStart(2,"0")+'</span><b>'+withUnit(v,"%")+'</b></div><div class="track"><i style="width:'+clampPct(v)+'%"></i></div></div>').join(""):'<p class="empty">Start the telemetry companion to read the processor array.</p>';
    window.ArcThermal?.draw(el("thermal-history"),s.history);
    const displays=Array.isArray(sys.displays)?sys.displays:[];
    const inventory=[["MEMORY BUS",[mem.moduleCount?mem.moduleCount+" modules":null,mem.type,mem.speedMTs?fmt(mem.speedMTs)+" MT/s":null].filter(Boolean).join(" · ")||"—"],...displays.map((d,i)=>[d.primary?"PRIMARY DISPLAY":"DISPLAY "+(i+1),fmt(d.width)+" × "+fmt(d.height)+" · "+withUnit(d.hz," Hz")])];
    if(gpu.pcieMaxGen&&gpu.pcieMaxLanes)inventory.push(["GPU BUS","PCIe "+gpu.pcieMaxGen+".0 ×"+gpu.pcieMaxLanes]);
    el("inventory-strip").innerHTML=inventory.map(([k,v])=>'<div><span class="eyebrow">'+esc(k)+'</span><b>'+esc(v)+'</b></div>').join("");
    el("matrix-gpu").innerHTML=rows([["Adapter",gpu.name],["GPU load",withUnit(gpu.loadPct,"%")],["Core clock",asGhz(gpu.clockMHz)],["Memory clock",asGhz(gpu.memoryClockMHz)],["VRAM used / total",fmt(gpu.usedMB)+" / "+fmt(gpu.totalMB)+" MiB"],["Performance state",gpu.pState],["GPU power",withUnit(gpu.powerW," W",1)]]);
    el("matrix-system").innerHTML=rows([["CPU clock",asGhz(cpu.clockMHz)],["CPU load",withUnit(cpu.loadPct,"%")],["Physical memory",withUnit(mem.totalGB," GiB",1)],["Memory available",withUnit(mem.availableGB," GiB",1)],["Processes / threads",fmt(sys.processes)+" / "+fmt(sys.threads)],["Context switches/sec",fmt(sys.contextSwitchesPerSec)],["Network link",withUnit(net.linkMbps," Mbps")],["System uptime",duration(s.uptimeSec)]]);
    el("matrix-storage").innerHTML=rows([...(s.disks||[]).map(d=>[[d.name,d.label,"used"].filter(Boolean).join(" "),volumeCapacity(d,1)]),["Disk reads",rate(store.readBps)],["Disk writes",rate(store.writeBps)],["Disk activity",withUnit(store.activePct,"%",1)],["Interface",net.name],["Receive",rate(net.rxBps)],["Transmit",rate(net.txBps)]]);
    el("matrix-power").innerHTML=rows([["CPU / GPU temperature",withUnit(cpu.tempC,"°C")+" / "+withUnit(gpu.tempC,"°C")],["CPU fan",withUnit(fan.cpuRPM," RPM")],["GPU fan",withUnit(fan.gpuRPM," RPM")],["Auxiliary fan",withUnit(fan.midRPM," RPM")],["Power source",bat.ac===true?"AC adapter":bat.ac===false?"Battery":"—"],["Battery",bat.status?withUnit(bat.percent,"%")+" · "+bat.status:"—"],["Pack voltage",withUnit(bat.voltageV," V",2)],["Charge / discharge",withUnit(bat.chargeW," W",1)+" / "+withUnit(bat.dischargeW," W",1)]]);
  }
  const statuses={loading:"SYNC",live:"LIVE",cached:"CACHED",unavailable:"OFFLINE",disabled:"DISABLED"};
  function weatherArt(code,isDay=true) {
    const sun='<circle cx="51" cy="29" r="14"/><path d="M51 6V1m0 56v-5M28 29h-7m60 0h-7M34 12l-5-5m38 39 5 5M34 45l-5 5m38-38 5-5"/>';
    const moon='<path d="M62 11a20 20 0 1 0 11 31A21 21 0 0 1 62 11Z"/><path d="M32 10v6m-3-3h6m40 7v5m-2.5-2.5h5"/>';
    const cloud='<path d="M22 52a10 10 0 0 1 .2-20 17 17 0 0 1 31-6 13 13 0 0 1 22 9 9 9 0 0 1-1 17Z" fill="var(--panel)"/>';
    let shape='';
    if(!num(code)) shape='<path stroke-dasharray="4 4" d="M22 42h56M34 32h32"/>';
    else if(code===0) shape=isDay===false?moon:sun;
    else if(code<3) shape='<g transform="translate(24 -2) scale(.71)">'+(isDay===false?moon:sun)+'</g>'+cloud;
    else if(code===3) shape=cloud;
    else if(code===45||code===48) shape=cloud+'<path d="M21 58h54m-45 5h52"/>';
    else if(code>=95) shape=cloud+'<path d="m50 44-7 13h7l-5 12 15-18h-8l5-7" fill="currentColor" stroke="none"/>';
    else if([71,73,75,77,85,86].includes(code)) shape=cloud+'<path d="M30 56v8m-4-4h8m13-4v8m-4-4h8m13-4v8m-4-4h8"/>';
    else shape=cloud+'<path d="m32 56-4 8m20-8-4 8m20-8-4 8"/>';
    return '<g fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">'+shape+'</g><g fill="none" stroke="currentColor" opacity=".3"><path d="M12 70h62m4 0h9M20 74h23m4 0h13"/></g>';
  }
  function dayName(date,mode="short") { return new Intl.DateTimeFormat("en",{weekday:mode,timeZone:"UTC"}).format(new Date(date+"T12:00:00Z")); }
  function renderSolar(w) {
    const mins=s=>{if(!s)return NaN;const p=s.split(":").map(Number);return p[0]*60+p[1];};
    let point='';
    if(w.timezone&&w.sunrise&&w.sunset){
      const now=mins(new Intl.DateTimeFormat("en-GB",{timeZone:w.timezone,hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date()));
      const rise=mins(w.sunrise),fall=mins(w.sunset),u=(now-rise)/(fall-rise);
      if(u>=0&&u<=1) point='<circle cx="'+(12+376*u)+'" cy="'+(74-240*u*(1-u))+'" r="4" fill="var(--arc-amber)"/>';
    }
    el("solar-plot").innerHTML='<g fill="none" stroke="var(--subborder)"><path d="M12 74h376M12 48h376M12 22h376M106 12v62m94-62v62m94-62v62" stroke-dasharray="2 4"/></g>'+(w.sunrise&&w.sunset?'<path d="M12 74Q200 -46 388 74" fill="none" stroke="var(--arc-amber)" stroke-width="1.4"/><circle cx="12" cy="74" r="2" fill="var(--arc-amber)"/><circle cx="388" cy="74" r="2" fill="var(--arc-amber)"/>'+point:"");
  }
  function updateWeather(w) {
    const place=[w.city,w.country].filter(Boolean).join(", ");
    const state=statuses[w.status]||"SYNC",condition=w.description||({disabled:"Station disabled",unavailable:w.error||"Weather unavailable",loading:"Acquiring forecast"}[w.status])||"Acquiring forecast";
    for(const id of ["wx-place","env-place"])set(id,place||"Weather station");
    for(const id of ["wx-status","env-status"])set(id,state);
    for(const id of ["wx-condition","env-condition"])set(id,condition);
    for(const id of ["wx-temp","env-temp"])el(id).innerHTML=fmt(w.temperature)+'°<small>'+esc(w.unit||"C")+'</small>';
    for(const id of ["wx-art","env-art"])el(id).innerHTML=weatherArt(w.code,w.isDay);
    set("wx-humidity",withUnit(w.humidity,"%"));
    set("wx-wind",withUnit(w.wind," km/h",1));set("wx-pressure",withUnit(w.pressure," hPa"));
    const fc=w.forecast||[];
    el("wx-forecast").innerHTML=fc.map((d,i)=>'<div><small>'+(i?dayName(d.date).toUpperCase():"TODAY")+'</small><b>'+fmt(d.high)+'° <span>/ '+fmt(d.low)+'°</span></b></div>').join("");
    el("daily-cards").innerHTML=fc.length?fc.map(d=>'<div class="day-card"><div class="eyebrow">'+dayName(d.date,"long").toUpperCase()+'</div><svg viewBox="0 0 100 77">'+weatherArt(d.code)+'</svg><b>'+fmt(d.high)+'° <small>/ '+fmt(d.low)+'°</small></b><span>'+esc(d.description)+'</span></div>').join(""):'<span class="empty">'+esc(condition)+'</span>';
    const wind=num(w.windDirection)?["N","NE","E","SE","S","SW","W","NW"][Math.round(w.windDirection/45)%8]:"";
    el("env-details").innerHTML=rows([["Feels like",withUnit(w.feelsLike,"°"+w.unit)],["Humidity",withUnit(w.humidity,"%")],["Wind",withUnit(w.wind," km/h",1)+" "+wind],["Surface pressure",withUnit(w.pressure," hPa")],["Coordinates",num(w.latitude)&&num(w.longitude)?fmt(w.latitude,3)+"°, "+fmt(w.longitude,3)+"°":"—"],["Time zone",w.timezone],["Last observation",w.observedAt&&w.timezone?new Intl.DateTimeFormat("en-GB",{timeZone:w.timezone,day:"2-digit",month:"short",hour:"2-digit",minute:"2-digit"}).format(new Date(w.observedAt)):"—"]]);
    set("sunrise",w.sunrise||"—");set("sunset",w.sunset||"—");renderSolar(w);
  }
  window.ArcInstruments=Object.freeze({updateMast,updateHardware,updateMatrix,updateWeather,renderSolar});
})();

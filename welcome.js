(() => {
  "use strict";

  const tau = 2 * Math.PI;
  const gold = (1 + Math.sqrt(5)) / 2;
  const vertices = [
    [-1,gold,0],[1,gold,0],[-1,-gold,0],[1,-gold,0],
    [0,-1,gold],[0,1,gold],[0,-1,-gold],[0,1,-gold],
    [gold,0,-1],[gold,0,1],[-gold,0,-1],[-gold,0,1]
  ];
  const triangles = [
    [0,11,5],[0,5,1],[0,1,7],[0,7,10],[0,10,11],
    [1,5,9],[5,11,4],[11,10,2],[10,7,6],[7,1,8],
    [3,9,4],[3,4,2],[3,2,6],[3,6,8],[3,8,9],
    [4,9,5],[2,4,11],[6,2,10],[8,6,7],[9,8,1]
  ];
  let active = null, fps = 30, hostPaused = false;

  function rotation(ax, ay, az) {
    const sx = Math.sin(ax), cx = Math.cos(ax), sy = Math.sin(ay), cy = Math.cos(ay);
    const sz = Math.sin(az), cz = Math.cos(az);
    return (x, y, z) => {
      const v = y * cx - z * sx, w = y * sx + z * cx;
      const u = x * cy + w * sy;
      return [u * cz - v * sz, u * sz + v * cz, w * cy - x * sy];
    };
  }

  function litColor(ink, strength) {
    return "rgb(" + ink.map((v, i) => Math.round([6,13,12][i] + (v - [6,13,12][i]) * strength)).join(",") + ")";
  }

  function rgbSetting(style, key, fallback) {
    const list = style.getPropertyValue(key).trim().split(/[,\s]+/).map(Number);
    return list.length === 3 && list.every(Number.isFinite) ? list : fallback;
  }

  function renderCore(ctx, w, h, sec, ink, hot) {
    ctx.clearRect(0, 0, w, h);
    const r = Math.min(w * .365, h * .352);
    if (r < 8) return;
    const centerX = w * .5, centerY = h * .5;
    const inkRGB = ink.join(","), hotRGB = hot.join(",");
    const rgba = (color, opacity) => "rgba(" + color + "," + opacity + ")";
    const project = p => {
      const s = r * 5.5 / (5.5 - p[2]);
      return [centerX + s * p[0], centerY - s * p[1]];
    };
    const faces = [];

    function face(points, color, border, lineWidth = .7) {
      const depth = points.reduce((acc, p) => acc + p[2], 0) / points.length;
      faces.push({points, depth, color, border, lineWidth});
    }
    function triad(radius, width, thickness, orient, phase, plates, emphasized) {
      const sectors = plates * 6;
      const point = (angle, radius, z) => orient(Math.cos(angle)*radius, Math.sin(angle)*radius, z);
      for (let i = 0; i < sectors; i++) {
        const seam = i % 6 === 0;
        const a = tau * i / sectors + phase + (seam ? .032 : 0);
        const b = tau * (i + 1) / sectors + phase;
        const m = (a + b) / 2, inner = radius - width;
        const otA = point(a, radius, thickness), otB = point(b, radius, thickness);
        const obA = point(a, radius, -thickness), obB = point(b, radius, -thickness);
        const itA = point(a, inner, thickness), itB = point(b, inner, thickness);
        const ibA = point(a, inner, -thickness), ibB = point(b, inner, -thickness);
        const n = orient(Math.cos(m), Math.sin(m), 0);
        const gloss = .5 + .5 * (-n[0] * .53 + n[1] * .74 + n[2] * .38);
        const isHot = emphasized && Math.floor(i / 6) % 4 === 0;
        const base = isHot ? hot : ink;
        const edge = rgba(isHot ? hotRGB : inkRGB,.31);
        face([otA,otB,obB,obA],litColor(base,.12 + gloss * .35),edge);
        face([itA,itB,ibB,ibA],litColor(base,.09 + (1-gloss) * .2),edge);
        face([ibA,ibB,obB,obA],litColor(base,.12 + gloss * .18),edge);
        face([otA,otB,itB,itA],litColor(base,.16 + gloss * .39),edge);
        // Beveled highlight tracks follow the outer edge of each segmented carrier.
        const railZ = thickness + .001;
        face([point(a,radius-.015,railZ),point(b,radius-.015,railZ)],null,rgba(isHot?hotRGB:inkRGB,.79),Math.max(1,r*.006));
        if (seam) {
          face([otA,itA,ibA,obA],litColor(base,.43),rgba(inkRGB,.52));
          const inset = a + .028;
          face([point(inset,inner+.011,railZ),point(inset,radius-.025,railZ)],null,rgba(isHot?hotRGB:inkRGB,.82),Math.max(1.1,r*.009));
        }
      }
    }

    // A fixed drafting reticle gives the moving geometry a stationary reference.
    const rim = r * 1.185;
    ctx.lineWidth = 1;
    ctx.strokeStyle = rgba(inkRGB,.16);
    ctx.beginPath(); ctx.arc(centerX,centerY,rim,0,tau); ctx.stroke();
    for (let i = 0; i < 120; i++) {
      const a = tau * i / 120, major = i % 10 === 0;
      const reach = rim + (major ? .044 : .018) * r;
      ctx.beginPath();
      ctx.moveTo(centerX+Math.cos(a)*rim,centerY+Math.sin(a)*rim);
      ctx.lineTo(centerX+Math.cos(a)*reach,centerY+Math.sin(a)*reach);
      ctx.strokeStyle = rgba(i===90 ? hotRGB : inkRGB,major ? .58 : .22);
      ctx.stroke();
    }
    const halo = ctx.createRadialGradient(centerX,centerY,r*.08,centerX,centerY,r);
    halo.addColorStop(0,rgba(inkRGB,.13)); halo.addColorStop(.67,rgba(inkRGB,.035)); halo.addColorStop(1,rgba(inkRGB,0));
    ctx.fillStyle = halo; ctx.fillRect(centerX-r,centerY-r,r*2,r*2);

    const settle = Math.exp(-sec*1.9);
    triad(1,.074,.027,rotation(.81 + .12*Math.sin(sec*.48),.34,-.59 + settle*.32), sec*.065,9,false);
    triad(.86,.102,.034,rotation(-.52,1.03 + .16*Math.sin(sec*.46),-.56 - settle*.50),-sec*.115,8,true);
    triad(.67,.087,.033,rotation(1.15 - settle*.3,-.69,.68 + sec*.1),sec*.11,6,false);

    const spin = rotation(.16 + sec*.07, -.47 + sec*.25, .19);
    const shell = vertices.map(p => spin(...p.map(v => v*.204)));
    const lights = vertices.map(p => spin(...p.map(v => v*.112)));
    for (let i = 0; i < triangles.length; i++) {
      const ids = triangles[i], p = ids.map(id => shell[id]);
      const luminance = Math.max(.05, Math.min(.92,.40 + p.reduce((s,v) => s-v[0]*.49+v[1]*.76+v[2]*.32,0)/2));
      // The larger geodesic cage is open so the faceted crystal stays visible through it.
      face(p,null,rgba(inkRGB,.55),Math.max(.8,r*.006));
      face(ids.map(id => lights[id]),litColor(hot,luminance),rgba(hotRGB,.82),Math.max(.7,r*.004));
    }

    faces.sort((a,b) => a.depth - b.depth);
    ctx.lineJoin = "round";
    for (const item of faces) {
      ctx.beginPath();
      for (let i = 0; i < item.points.length; i++) {
        const p = project(item.points[i]);
        if (i === 0) ctx.moveTo(p[0],p[1]);
        else ctx.lineTo(p[0],p[1]);
      }
      if (item.points.length > 2) ctx.closePath();
      if (item.color) { ctx.fillStyle = item.color; ctx.fill(); }
      if (item.border) { ctx.strokeStyle = item.border; ctx.lineWidth = item.lineWidth; ctx.stroke(); }
    }
  }

  // Both instruments use the same camera and depth order, so the forecast and
  // the board scan occupy the same physical space as the identity gimbal.
  function renderInstrument(ctx,w,h,sec,stage,cue,cueSeconds,ink,hot) {
    ctx.clearRect(0,0,w,h);
    const scale=Math.min(w*.241,h*.30);
    if(scale<8)return;
    const weather=stage.kind==="weather", tilt=weather?.23:.62;
    const turn=rotation(tilt,-.18+.045*Math.sin(sec*.65),-.038);
    const faces=[], labels=[], mint=ink.join(","), amber=hot.join(",");
    const rgba=(rgb,a)=>"rgba("+rgb+","+a+")";
    const paper=litColor(ink,.10), edge=rgba(mint,.47), dim=rgba(mint,.24);
    const accent=rgba(amber,.90);
    const smooth=x=>{x=Math.max(0,Math.min(1,x));return x*x*(3-2*x);};
    function point(v) {
      const [x,y,z]=turn(...v), s=scale*8/(8-z);
      return [w*.50+x*s,h*(weather?.53:.55)-y*s,z];
    }
    function path(points,fill,stroke,width=.65,closed=true) {
      const p=points.map(point);
      faces.push({p,fill,stroke,width,closed,z:p.reduce((s,v)=>s+v[2],0)/p.length});
    }
    function line(a,b,color,width) {path([a,b],null,color,width,false);}
    function box(x,y,z,sx,sy,sz,tint,light=.30) {
      const y0=y-sy/2,y1=y+sy/2,base=[
        [x-sx/2,y0,z-sz/2],[x+sx/2,y0,z-sz/2],
        [x+sx/2,y0,z+sz/2],[x-sx/2,y0,z+sz/2]
      ],top=base.map(([a,,b])=>[a,y1,b]);
      for(let i=0;i<4;i++){
        const j=(i+1)%4;
        path([base[i],base[j],top[j],top[i]],litColor(tint,light*[.43,.58,.75,.53][i]),dim);
      }
      path(top,litColor(tint,light),edge);
    }
    function ring(x,y,z,r,tint,width=1) {
      path(Array.from({length:32},(_,i)=>[x+Math.cos(i*tau/32)*r,y,z+Math.sin(i*tau/32)*r]),null,tint,width);
    }
    function cylinder(x,y,z,r,height,tint,power) {
      const count=22, top=[];
      for(let i=0;i<count;i++){
        const a=i*tau/count,b=(i+1)*tau/count;
        const p=[x+r*Math.cos(a),y,z+r*Math.sin(a)],q=[x+r*Math.cos(b),y,z+r*Math.sin(b)];
        const u=[q[0],y+height,q[2]],v=[p[0],y+height,p[2]];
        path([p,q,u,v],litColor(tint,power*(.56+.3*Math.cos(a-.65))),null);
        top.push(v);
      }
      path(top,litColor(tint,power),rgba(tint.join(","),.82),1);
    }
    function tag(anchor,side,text,color) {
      labels.push({anchor:point(anchor),side,text,color});
    }
    const glow=ctx.createRadialGradient(w*.51,h*.52,0,w*.51,h*.52,scale*1.9);
    glow.addColorStop(0,rgba(mint,.09));glow.addColorStop(1,rgba(mint,0));
    ctx.fillStyle=glow;ctx.fillRect(0,0,w,h);
    for(let i=-6;i<=6;i++){
      line([i*.26,-.96,-.73],[i*.26,-.96,.9],dim,.55);
      line([-1.62,-.96,i*.14],[1.62,-.96,i*.14],dim,.55);
    }
    if(weather){
      box(0,-.72,0,2.60,.13,1.03,ink,.20);
      box(0,-.805,0,2.34,.055,.86,ink,.12);
      const values=[stage.high,stage.low].map(v=>Number.isFinite(v)?(stage.unit==="F"?(v-32)*5/9:v):null);
      const valid=values.filter(Number.isFinite);
      const floor=Math.min(-15,...valid)-3, ceiling=Math.max(40,...valid)+3;
      const startY=-.52,height=1.68;
      for(let j=0;j<2;j++){
        const x=j?.68:-.68, radius=.22, activeCue=cue===(j?"low":"high");
        const rgb=j?ink:hot, strong=rgba(rgb.join(","),activeCue?1:.82);
        const value=values[j],level=value===null?0:(value-floor)/(ceiling-floor);
        cylinder(x,-.652,0,.38,.09,ink,.30);
        cylinder(x,-.562,0,.29,.045,ink,.43);
        if(level>0){
          const fillHeight=height*level*(.20+.80*smooth(sec/.65));
          cylinder(x,startY,0,radius*.75,fillHeight,rgb,.60);
          ring(x,startY+fillHeight+.012,0,radius*.86,strong,activeCue?2:1.25);
          if(activeCue){
            const scanY=startY+fillHeight*smooth(cueSeconds/.78);
            ring(x,scanY,0,radius*1.16,rgba(rgb.join(","),.95),1.45);
            for(const side of [-1,1]){
              line([x+side*radius*1.12,scanY,0],[x+side*radius*1.48,scanY,0],strong,1.2);
            }
          }
        }
        for(let k=0;k<8;k++){
          const a=k*tau/8,xx=x+radius*Math.cos(a),zz=radius*Math.sin(a);
          line([xx,startY,zz],[xx,startY+height,zz],k%2===0?edge:dim,k%2===0?.9:.6);
        }
        for(let k=0;k<=10;k++){
          const yy=startY+height*k/10;
          if(k%5===0)ring(x,yy,0,radius,k===10?strong:edge,k===10?1.45:.75);
          const t=(k%5===0?.115:.055)*(j?1:-1), outer=x+(j?radius:-radius);
          line([outer,yy,.032],[outer+t,yy,.032],k%5===0?strong:edge,.85);
        }
        if(activeCue)ring(x,-.549,0,.31+.045*Math.sin(sec*4),strong,1.3);
        tag([x+(j?radius:-radius),startY+height*.80,0],j?1:-1,j?"LOW":"HIGH",strong);
      }
    } else {
      box(0,-.30,0,2.90,.13,1.76,ink,.23);
      for(const x of [-1,1])for(const z of [-1,1])ring(x*1.31,-.229,z*.73,.061,edge,.85);
      // The paired packages have separate pin arrays and a shared copper bus.
      for(let i=0;i<6;i++){
        const z=-.54+i*.18;
        path([[-.32,-.222,z],[-.14,-.222,z],[-.03,-.222,z+.09],[.27,-.222,z+.09]],null,i%3===0?accent:edge,.85,false);
      }
      for(let j=0;j<2;j++){
        const x=j?.69:-.69,temp=j?stage.gpu:stage.cpu,known=Number.isFinite(temp);
        const isHot=j?stage.gpuHot:stage.cpuHot;
        const tone=isHot?hot:ink,mark=known?rgba(tone.join(","),.9):dim;
        for(let k=0;k<11;k++) {
          const pos=(k-5)*.067;
          for(const side of [-1,1]){
            line([x+side*.46,-.185,pos],[x+side*.55,-.218,pos],edge,1.5);
            line([x+pos,-.185,side*.44],[x+pos,-.218,side*.53],edge,1.5);
          }
        }
        box(x,-.15,0,.92,.14,.88,ink,known?.31:.14);
        box(x,-.043,0,.74,.08,.70,ink,known?.42:.18);
        box(x,.025,0,j?.54:.48,.055,.43,tone,known?.55:.17);
        if(known){
          const tempFactor=Math.max(.12,Math.min(1,temp/105));
          for(let k=0;k<6;k++){
            const fy=.06+k*.087, extent=(.345-k*.036);
            const peak=fy*(.6+tempFactor*.8)*(.68+.32*smooth(sec/.7));
            const pts=Array.from({length:36},(_,n)=>{
              const a=n*tau/36, ripple=1+.11*Math.sin(a*3+sec*1.55+k*.28);
              return [x+extent*ripple*Math.cos(a),peak,extent*.8*ripple*Math.sin(a)];
            });
            path(pts,null,rgba(tone.join(","),.62-k*.065),1.08);
          }
        }
        tag([x+(j?.38:-.38),.04,0],j?1:-1,j?"GPU":"CPU",mark);
      }
      if(Number.isFinite(stage.cpu)||Number.isFinite(stage.gpu)){
        const x=-1.24+2.48*((.06+sec*.42)%1),wire=rgba(mint,.44);
        path([[x,-.22,-.65],[x,.35,-.65],[x,.35,.65],[x,-.22,.65]],rgba(mint,.025),null);
        line([x,-.21,-.64],[x,-.21,.64],wire,.85);
        line([x,.35,-.65],[x,.35,.65],wire,.85);
      }
    }
    faces.sort((a,b)=>a.z-b.z);
    ctx.lineJoin="round";ctx.lineCap="round";
    for(const face of faces){
      const p=face.p;ctx.beginPath();ctx.moveTo(p[0][0],p[0][1]);
      for(let i=1;i<p.length;i++)ctx.lineTo(p[i][0],p[i][1]);
      if(face.closed)ctx.closePath();
      if(face.fill){ctx.fillStyle=face.fill;ctx.fill();}
      if(face.stroke){ctx.strokeStyle=face.stroke;ctx.lineWidth=face.width;ctx.stroke();}
    }
    const typeSize=Math.max(9,Math.min(15,scale*.084));
    ctx.font=typeSize+"px Plex, Consolas, monospace";
    ctx.textBaseline="middle";
    for(const t of labels){
      const [ax,ay]=t.anchor, sx=ax+t.side*scale*.15, sy=ay-scale*.16;
      const tw=ctx.measureText(t.text).width+8, end=sx+t.side*scale*.20;
      const tx=Math.max(3,Math.min(w-tw-2,t.side<0?end-tw:end));
      ctx.strokeStyle=t.color;ctx.lineWidth=.8;ctx.beginPath();ctx.moveTo(ax,ay);ctx.lineTo(sx,sy);ctx.lineTo(t.side<0?tx+tw:tx,sy);ctx.stroke();
      ctx.fillStyle=paper;ctx.fillRect(tx,sy-typeSize*.73,tw,typeSize*1.46);
      ctx.fillStyle=t.color;ctx.textAlign="left";ctx.fillText(t.text,tx+4,sy);
    }
  }

  function hide() {
    const state = active;
    if (!state) return;
    active = null;
    state.stopSpeech?.();
    clearTimeout(state.timer);
    clearTimeout(state.wake);
    cancelAnimationFrame(state.frame);
    window.removeEventListener("resize",state.resize);
    window.removeEventListener("keydown",state.key,true);
    document.removeEventListener("visibilitychange",state.refresh);
    const restore = state.root.contains(document.activeElement) && state.previous?.isConnected;
    state.root.remove();
    document.documentElement.classList.remove("arc-welcome-active");
    if (restore) state.previous.focus({preventScroll:true});
  }

  function show(name, options = {}) {
    hide();
    const previous = document.activeElement;
    const motion = options.motion !== false && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const duration = motion ? 3450 : 1950;
    const briefing=Array.isArray(options.briefing?.stages) && options.briefing.stages.length && typeof options.briefing.start==="function" ? options.briefing : null;
    const root = document.createElement("section");
    root.className = "arc-welcome" + (motion ? "" : " aw-static");
    root.setAttribute("role","dialog");
    root.setAttribute("aria-modal","true");
    root.setAttribute("aria-labelledby","arc-welcome-name");
    root.tabIndex = -1;
    root.innerHTML = '<header><div class="aw-brand"><b>Arc Relay</b><small>Operator terminal</small></div><button type="button" class="aw-enter">Enter dashboard</button></header>' +
      '<div class="aw-body"><div class="aw-copy"><div class="aw-identity"><span class="aw-greeting">Welcome back<span aria-hidden="true">&#96;</span></span><h2 class="aw-name" id="arc-welcome-name" dir="auto"></h2><div class="aw-session"><time></time></div></div>' +
      '<div class="aw-readout" aria-live="polite" hidden><div class="aw-rule" aria-hidden="true"></div><h2 id="aw-reading-title"></h2><p class="aw-station"></p><div class="aw-pair"></div><p class="aw-caption"></p></div></div><canvas class="aw-figure" aria-hidden="true"></canvas></div>' +
      '<footer><span class="aw-progress-label">Opening dashboard</span><div class="aw-meter" aria-hidden="true"><i></i></div><time class="aw-time"></time></footer>';
    const nameNode = root.querySelector(".aw-name");
    nameNode.textContent = Array.from(String(name ?? "").trim()).slice(0,64).join("") || "Operator";
    const when = new Date();
    root.querySelector(".aw-session time").textContent = when.toLocaleDateString(undefined,{weekday:"short",day:"numeric",month:"short",year:"numeric"});
    const clock = root.querySelector(".aw-time");
    const formatClock = new Intl.DateTimeFormat(undefined,{hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:false});
    clock.textContent = formatClock.format(when);
    document.documentElement.classList.add("arc-welcome-active");
    document.body.appendChild(root);
    root.focus({preventScroll:true});
    const canvas = root.querySelector("canvas"), ctx = canvas.getContext("2d");
    const meter = root.querySelector(".aw-meter i"), button = root.querySelector("button");
    const style = getComputedStyle(root);
    const ink = rgbSetting(style,"--primary-rgb",[168,243,192]), hot = rgbSetting(style,"--accent-rgb",[255,186,118]);
    const state = {root,previous,frame:0,timer:0,wake:0,held:null,exiting:false};
    active = state;
    let w = 0, h = 0, lastSecond = -1, carried = 0, runningSince = null, exitAt = 0;
    let currentStage=null,stageIndex=0,cue="",stageStarted=0,cueStarted=0,playback=null,speechClosed=false,captionMode=false;
    const readout=root.querySelector(".aw-readout"),pair=root.querySelector(".aw-pair"),caption=root.querySelector(".aw-caption");
    const header=root.querySelector("#aw-reading-title"), station=root.querySelector(".aw-station");
    state.stopSpeech=()=>{
      if(speechClosed)return;
      speechClosed=true;
      playback?.cancel();
    };
    function updateProgressLabel() {
      const label=["Welcome","Forecast","Thermal check"][stageIndex]||"Briefing";
      root.querySelector(".aw-progress-label").textContent=captionMode?label+" · Captions":label;
      readout.setAttribute("aria-live",captionMode?"polite":"off");
    }
    function showCue(next) {
      if(active!==state || state.exiting || !currentStage)return;
      const nextCue=String(next||"");
      if(cue!==nextCue)cueStarted=age();
      cue=nextCue;root.dataset.cue=cue;
      const clause=currentStage.clauses?.find(part=>part.cue===cue);
      caption.textContent=clause?.speech || currentStage.caption || "";
      if(!state.held)paint(performance.now());
    }
    function showStage(index,replacement) {
      if(active!==state || state.exiting || !Number.isInteger(index) || index<0 || index>=briefing.stages.length)return;
      const next=replacement||briefing.stages[index],same=currentStage && index===stageIndex;
      if(same && currentStage===next)return;
      currentStage=next;stageIndex=index;
      if(!same)stageStarted=age();
      const kind=currentStage.kind, identity=kind==="identity", weather=kind==="weather";
      root.dataset.stage=kind;root.dataset.status=currentStage.status||currentStage.source||"";
      root.querySelector(".aw-identity").hidden=!identity;
      readout.hidden=identity;root.setAttribute("aria-labelledby",identity?"arc-welcome-name":"aw-reading-title");
      updateProgressLabel();
      if(!identity){
        header.textContent=currentStage.title;
        station.textContent=weather?[currentStage.city,currentStage.source==="cached"?"Saved forecast":""].filter(Boolean).join(" / "):"";
        station.hidden=!station.textContent;
        const fields=weather?[["high","High"],["low","Low"]]:[["cpu","CPU"],["gpu","GPU"]];
        const unit=weather && currentStage.unit==="F"?"°F":"°C";
        const readouts=fields.map(([key,label])=>{
          const group=document.createElement("div"), title=document.createElement("span"),
                display=document.createElement("strong"), unitNode=document.createElement("small");
          group.className="aw-measure";group.dataset.field=key;title.className="aw-measure-label";title.textContent=label;
          const value=currentStage[key];display.textContent=Number.isFinite(value)?String(weather?Math.round(value):Number(value.toFixed(2))):"—";
          if(Number.isFinite(value)){unitNode.textContent=unit;display.append(unitNode);}
          group.classList.toggle("aw-missing",!Number.isFinite(value));group.classList.toggle("aw-hot",currentStage[key+"Hot"]===true);
          group.append(title,display);return group;
        });
        pair.replaceChildren(...readouts);
      }
      showCue(same?cue:"");state.resize();
    }
    function age(now = performance.now()) {
      return carried + (runningSince === null ? 0 : Math.max(0,now-runningSince));
    }
    function paint(now) {
      const elapsed = age(now);
      if (ctx && w > 0 && h > 0) {
        if(!currentStage || currentStage.kind==="identity")renderCore(ctx,w,h,motion?elapsed/1000:1.55,ink,hot);
        else renderInstrument(ctx,w,h,motion?Math.max(0,elapsed-stageStarted)/1000:1.5,currentStage,cue,
          motion?Math.max(0,elapsed-cueStarted)/1000:1.5,ink,hot);
      }
      const fraction=briefing?(stageIndex+.12+.88*(1-Math.exp(-Math.max(0,elapsed-stageStarted)/1900)))/briefing.stages.length:elapsed/duration;
      meter.style.transform = "scaleX("+(motion || briefing ? Math.min(1,fraction) : 1)+")";
      const second = Math.floor(elapsed/1000);
      if (lastSecond !== second) { clock.textContent = formatClock.format(new Date()); lastSecond = second; }
    }
    function tick(now) {
      if (active !== state || state.exiting || state.held) return;
      paint(now);
      const delay = Math.max(0,1000/fps - (performance.now()-now));
      state.wake = setTimeout(() => { state.frame = requestAnimationFrame(tick); }, delay);
    }
    function complete() {
      if (active !== state) return;
      hide();
      if (typeof options.onDone === "function") options.onDone();
    }
    state.refresh = () => {
      if (active !== state) return;
      const held = hostPaused || document.hidden, now = performance.now();
      if (held !== state.held) {
        carried = age(now);
        runningSince = held ? null : now;
        state.held = held;
        root.classList.toggle("aw-held",held);
        playback?.setPaused(held);
      }
      clearTimeout(state.timer); clearTimeout(state.wake); cancelAnimationFrame(state.frame);
      if (held) return;
      if (state.exiting) {
        state.timer = setTimeout(complete,Math.max(0,exitAt+300-age(now)));
      } else {
        state.timer = setTimeout(finish,Math.max(0,(briefing?90000:duration)-age(now)));
        if (motion) tick(now); else paint(now);
      }
    };
    state.resize = () => {
      if (active !== state || state.exiting) return;
      nameNode.style.fontSize = "";
      const box = canvas.getBoundingClientRect(), dpr = Math.min(1.75,window.devicePixelRatio || 1);
      w = box.width; h = box.height;
      canvas.width = Math.max(1,Math.round(w*dpr)); canvas.height = Math.max(1,Math.round(h*dpr));
      if (ctx) {
        ctx.setTransform(dpr,0,0,dpr,0,0);
        const type = getComputedStyle(nameNode), startSize = parseFloat(type.fontSize);
        ctx.font = type.fontWeight + " " + type.fontSize + " " + type.fontFamily;
        const run = ctx.measureText(nameNode.textContent).width;
        const available = Math.max(1,nameNode.clientWidth) * .99;
        if (run > available) {
          const rows = run > available * 1.65 ? 1.75 : 1;
          nameNode.style.fontSize = Math.max(17,Math.min(startSize,startSize*available*rows/run)) + "px";
        }
      }
      paint(performance.now());
    };
    function finish() {
      if (active !== state || state.exiting) return;
      state.exiting = true;
      state.stopSpeech();
      exitAt = age();
      root.classList.add("arc-welcome-exit");
      if (!motion || state.held) complete();
      else state.refresh();
    }
    state.key = event => {
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      if (["Enter","Escape"," "].includes(event.key)) { event.preventDefault(); event.stopImmediatePropagation(); finish(); }
      else if (event.key === "Tab") { event.preventDefault(); button.focus({preventScroll:true}); }
    };
    button.addEventListener("click",finish);
    window.addEventListener("keydown",state.key,true);
    window.addEventListener("resize",state.resize);
    document.addEventListener("visibilitychange",state.refresh);
    state.resize();
    document.fonts?.ready.then(() => { if (active === state) state.resize(); });
    state.refresh();
    if(briefing){
      showStage(0);
      try{
        playback=briefing.start({onStage:showStage,onCue:showCue,onDone:finish,onMode(mode){
          if(active!==state || state.exiting)return;
          captionMode=mode==="captions";updateProgressLabel();
        }});
        if(speechClosed)playback?.cancel();else playback?.setPaused(!!state.held);
      } catch (_) {finish();}
    }
  }
  function setOptions(options = {}) {
    const nextFps = Number.isFinite(options.fps) ? Math.max(1,Math.min(30,options.fps)) : fps;
    const nextPaused = typeof options.paused === "boolean" ? options.paused : hostPaused;
    if (nextFps === fps && nextPaused === hostPaused) return;
    fps = nextFps; hostPaused = nextPaused;
    if (active) active.refresh();
  }
  window.ArcWelcome = { show, hide, setOptions };
  window.addEventListener("pagehide",hide);
})();

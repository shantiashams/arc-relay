/* Locally rendered engineering schematic and startup display. */
(() => {
  'use strict';

  const tau = Math.PI * 2;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const smooth = x => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const options = { boot: true, motion: true, quality: 'balanced', fps: 24, accent: '', amber: '', paused: false };
  let canvas, ctx, cached, chassisFrame = 0, chassisTimer = 0, chassisTime = 0, dirty = true;
  let yaw = .395, elevation = .502, drag = null;
  let boot = null, bootFrame = 0, bootTimer = 0, ready = false;
  let cpu = null, gpu = null;
  let xray = false, separation = 0, lastSeparationFrame = 0;
  let cpuTemperature, gpuTemperature, gpuWatts;
  let fanSpeeds={};
  const discovery = {sample:null, weather:null, bridge:'connecting', revision:0};

  function colors() {
    const css = getComputedStyle(document.documentElement);
    const pick = (first, second, fallback) => css.getPropertyValue(first).trim() || css.getPropertyValue(second).trim() || fallback;
    return {
      ink: options.accent || pick('--arc-mint', '--accent', '#a2ecbd'),
      hot: options.amber || pick('--arc-amber', '--amber', '#edaf74'),
      black: '#0b1010',
      deep: '#0b1010',
      metal: '#111819',
      light: '#dce8df'
    };
  }

  function resizeCanvas(target) {
    const rect = target.getBoundingClientRect();
    const width = Math.round(rect.width), height = Math.round(rect.height);
    const ratio = Math.min(window.devicePixelRatio || 1, options.quality === 'low' ? 1 : 2);
    const pw = Math.max(1, Math.round(width * ratio)), ph = Math.max(1, Math.round(height * ratio));
    const changed = target.width !== pw || target.height !== ph;
    if (changed) { target.width = pw; target.height = ph; }
    return { width, height, ratio, changed };
  }

  function pen(g, points, color, alpha = 1, width = 1, close = false, fill = null) {
    if (!points.length) return;
    g.beginPath();
    g.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) g.lineTo(points[i][0], points[i][1]);
    if (close) g.closePath();
    if (fill) { g.globalAlpha = 1; g.fillStyle = fill; g.fill(); }
    if (color && alpha > 0) { g.globalAlpha = alpha; g.strokeStyle = color; g.lineWidth = width; g.stroke(); }
    g.globalAlpha = 1;
  }

  function textAt(g, str, x, y, color, size = 8, align = 'left', alpha = 1) {
    g.globalAlpha = alpha;
    g.fillStyle = color;
    g.font = `${size}px Consolas, "Lucida Console", monospace`;
    g.textAlign = align;
    g.fillText(str, x, y);
    g.globalAlpha = 1;
  }

  function dot(g, p, radius, color, alpha = 1) {
    g.beginPath(); g.arc(p[0], p[1], radius, 0, tau);
    g.globalAlpha = alpha; g.fillStyle = color; g.fill(); g.globalAlpha = 1;
  }

  function glow(g, x, y, radius, color, alpha) {
    g.save();
    const gradient=g.createRadialGradient(x,y,0,x,y,radius);
    gradient.addColorStop(0,color); gradient.addColorStop(1,'transparent');
    g.globalAlpha=alpha; g.fillStyle=gradient;
    g.fillRect(x-radius,y-radius,radius*2,radius*2);
    g.restore();
  }

  function grid(g, w, h, c) {
    const n = w > 800 ? 24 : 19;
    g.fillStyle = c.ink; g.globalAlpha = .19;
    for (let y = 9; y < h; y += n) for (let x = 8; x < w; x += n) g.fillRect(x, y, 1, 1);
    g.globalAlpha = 1;
    // Center marks divide the drawing area without boxing it in.
    for (let x = 8; x < w; x += n * 4) {
      for (let y = 9; y < h; y += n * 4) {
        pen(g, [[x-2.5,y], [x+3.5,y]], c.ink,.12,.65);
        pen(g, [[x,y-2.5], [x,y+3.5]], c.ink,.12,.65);
      }
    }
  }

  // x spans the chassis, d runs back from the palm rest, z is vertical.
  function device(g, w, h, c, opened = 0, annotations = true) {
    const sy = Math.sin(yaw), cy = Math.cos(yaw), se = Math.sin(elevation), ce = Math.cos(elevation);
    const raw = ([x, d, z]) => [x*cy + d*sy, (x*sy - d*cy)*se - z*ce];
    const corners = [[-9,-4.4,0],[9,-4.4,0],[-9,4.4,.4],[9,4.4,.4],[-8.9,6.5,9],[8.9,6.5,9],
      [-8.86-1.42*opened,-4.22-.08*opened,.68+6.33*opened],[-8.86-1.42*opened,3.72-.08*opened,.68+5.46*opened]].map(raw);
    const xs = corners.map(a => a[0]), ys = corners.map(a => a[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const scale = Math.min((w * (w / h > 1.8 ? .72 : .87))/(maxX-minX), (h * .90)/(maxY-minY));
    const ox = w*.50 - ((minX + maxX) * scale / 2), oy = h*.50 - ((minY + maxY) * scale / 2);
    const p = point => { const q = raw(point); return [ox+q[0]*scale, oy+q[1]*scale]; };
    const line = (a, b, color = c.ink, alpha = .7, weight = .75) => pen(g,[p(a),p(b)],color,alpha,weight);
    const path = (points, color = c.ink, alpha = .7, weight = .75) => pen(g,points.map(p),color,alpha,weight);
    const face = (points, fill = c.deep, color = c.ink, alpha = .8, weight = .8) => pen(g,points.map(p),color,alpha,weight,true,fill);
    const rect = (x,d,z,ww,hh,fill,color,alpha=.7,weight=.66) => face([[x,d,z],[x+ww,d,z],[x+ww,d+hh,z],[x,d+hh,z]],fill,color,alpha,weight);
    const deck = (x,d,z=.44) => [x,d,z];
    const lid = (x,t,yOffset=0) => [x,4.12+t*.265+yOffset,.52+t];
    const lidFace = (x0,t0,x1,t1,fill,color,alpha=1,weight=.8,ofs=0) => face([lid(x0,t0,ofs),lid(x1,t0,ofs),lid(x1,t1,ofs),lid(x0,t1,ofs)],fill,color,alpha,weight);
    const arc3 = (x,d,z,r,r2,a,b,n=40) => Array.from({length:n+1},(_,i)=>deck(x+Math.cos(a+(b-a)*i/n)*r,d+Math.sin(a+(b-a)*i/n)*r2,z));
    const cutRect = (x0,d0,x1,d1,z,k) => [[x0+k,d0,z],[x1-k,d0,z],[x1,d0+k,z],[x1,d1-k,z],[x1-k,d1,z],[x0+k,d1,z],[x0,d1-k,z],[x0,d0+k,z]];

    // Rear cover, inset display and a calibrated terrain raster.
    face([lid(-9,0,.17),lid(9,0,.17),lid(9,8.45,.17),lid(-9,8.45,.17)],c.metal,c.ink,.69,.95);
    face([lid(-9,8.45),lid(9,8.45),lid(9,8.45,.17),lid(-9,8.45,.17)],c.metal,c.ink,.81,1.05);
    face([lid(9,0),lid(9,8.45),lid(9,8.45,.17),lid(9,0,.17)],c.metal,c.ink,.65,.8);
    lidFace(-9,0,9,8.45,c.metal,c.ink,.96,1.18);
    lidFace(-8.63,.51,8.63,8.13,c.deep,c.ink,.72,.82);
    lidFace(-8.49,.64,8.49,8.01,'#0d1413',c.ink,.16,.55);
    const screenPos = (a,b) => lid(-8.4+a*16.8,.72+b*7.19);
    for (let j=0;j<9;j++) line(screenPos(0,j/8),screenPos(1,j/8),c.ink,.095,.45);
    for (let j=0;j<17;j++) line(screenPos(j/16,0),screenPos(j/16,1),c.ink,.09,.45);
    const labelOrigin=p(screenPos(.057,.70)),labelRight=p(screenPos(.066,.70)),labelDown=p(screenPos(.057,.680));
    g.save();
    g.transform(labelRight[0]-labelOrigin[0],labelRight[1]-labelOrigin[1],
      labelDown[0]-labelOrigin[0],labelDown[1]-labelOrigin[1],labelOrigin[0],labelOrigin[1]);
    textAt(g,opened>.5?'GPU / PACKAGE SECTION':'RELIEF SCAN',0,0,c.ink,3.0,'left',.81);
    g.restore();

    // A deterministic relief mesh acts as the display's geometry test pattern.
    // Numerous thin contours carry most of the detail; only every third gets a meridian.
    const relief = (x,y) => {
      const mound = (cx,cy,wx,wy) => Math.exp(-(((x-cx)/wx)**2 + ((y-cy)/wy)**2));
      const ridge = .50*mound(.51,.48,.20,.33) + .44*mound(.65,.58,.13,.23) + .37*mound(.31,.39,.13,.23) + .16*mound(.75,.33,.10,.17);
      const ridges = Math.sin(x*59+y*17)*.035 + Math.sin(x*31-y*16)*.044 + Math.sin(x*83-y*23)*.017;
      return ridge * (.80+ridges*2.4);
    };
    const landscape = (x,y) => screenPos(.08 + .80*x + .052*y, .074 + .26*y + relief(x,y)*.77);
    if(opened<=.5){
      for (let j=20;j>=0;j--) {
        const y=j/20, pts=[];
        for (let k=0;k<=69;k++) pts.push(landscape(k/69,y));
        path(pts,j===9?c.hot:c.ink,j===9?.94:.30+(1-y)*.49,j===9?.85:.64);
      }
      for (let k=0;k<=38;k++) {
        const x=k/38,pts=[];
        for (let j=0;j<=24;j++) pts.push(landscape(x,j/24));
        path(pts,c.ink,k%4===0?.31:.15,.48);
      }
    } else {
      // The LCD magnifies the selected die as a 3D package diagram. Copper lands,
      // lower substrate and silicon are schematic, independent of sensor activity.
      const packagePoint=(x,y,z)=>screenPos(.54+x*.31+y*.17,.31+y*.135-x*.07+z);
      const perimeter=(rx,ry,z)=>[[-rx,-ry],[rx,-ry],[rx,ry],[-rx,ry]].map(([x,y])=>packagePoint(x,y,z));
      for(let i=0;i<12;i++){
        const v=-.89+i*.16;
        for(const sign of [-1,1]){
          line(packagePoint(v,.96*sign,.016),packagePoint(v,1.18*sign,.016),c.ink,.7,.8);
          line(packagePoint(.96*sign,v,.016),packagePoint(1.13*sign,v,.016),c.ink,.7,.8);
        }
      }
      const lowerPackage=perimeter(.98,.98,.035),topPackage=perimeter(.98,.98,.10),cap=perimeter(.55,.49,.276);
      for(let i=0;i<4;i++)face([lowerPackage[i],lowerPackage[(i+1)%4],topPackage[(i+1)%4],topPackage[i]],c.deep,c.ink,.76,.75);
      face(topPackage,c.metal,c.ink,.86,1);
      for(let i=0;i<4;i++)line(perimeter(.55,.49,.11)[i],cap[i],c.hot,.58,.71);
      face(cap,c.deep,c.hot,.95,1.1);
      for(let i=0;i<5;i++)for(let j=0;j<3;j++){
        const x=-.45+i*.181,y=-.36+j*.25;
        face([[x,y],[x+.145,y],[x+.145,y+.184],[x,y+.184]].map(([px,py])=>packagePoint(px,py,.28)),null,c.ink,.69,.62);
      }
      for(let i=0;i<4;i++){
        const from=cap[i],to=perimeter(.70,.67,.32)[i];
        line(from,to,c.hot,.70,.73);
      }
    }
    const register=(x,y,signX,signY) => {
      path([screenPos(x+signX*.019,y),screenPos(x,y),screenPos(x,y+signY*.065)],c.ink,.72,.8);
    };
    register(.035,.075,1,1);register(.96,.075,-1,1);register(.035,.93,1,-1);register(.96,.93,-1,-1);
    for (let n=0;n<16;n++) line(screenPos(.049+n*.012,.85),screenPos(.049+n*.012,.85+(n%3===0?.035:.018)),n<5?c.hot:c.ink,.70,.7);
    for (let n=0;n<4;n++) line(screenPos(.77,.88-n*.038),screenPos(.918-n*.018,.88-n*.038),c.ink,.33,.65);
    const cam=p(lid(0,8.29));dot(g,cam,Math.max(.65,scale*.047),c.ink,.88);
    line(lid(-.53,.25),lid(.53,.25),c.ink,.59,1);
    for (let j=0;j<5;j++) line(lid(-8.51+j*.115,.25),lid(-8.45+j*.115,.25),c.ink,.5,.7);

    // Layered chassis wall with cut corners and the beveled lower shell.
    const upper=cutRect(-9,-4.4,9,4.35,.42,.33), middle=cutRect(-9,-4.4,9,4.35,-.03,.33);
    const lower=cutRect(-8.83,-4.28,8.83,4.23,-.21,.28);
    face(lower,c.deep,c.ink,.60,.75);
    for(const i of [0,1,2,3,7]) {
      const j=(i+1)%8;
      face([middle[i],middle[j],lower[j],lower[i]],c.deep,c.ink,.53,.62);
      face([upper[i],upper[j],middle[j],middle[i]],c.metal,c.ink,.68,.75);
    }
    face(upper,c.metal,c.ink,.97,1.2);
    face(cutRect(-8.81,-4.19,8.81,4.15,.435,.26),null,c.ink,.29,.67);
    // Hinges span the seam with fine interrupted grooves.
    for(const x of [-7.5,4.55]) {
      rect(x,3.84,.55,2.93,.38,c.deep,c.ink,.83,.75);
      for(let i=0;i<15;i++) line(deck(x+.15+i*.18,3.89,.56),deck(x+.15+i*.18,4.15,.56),c.ink,.34,.5);
    }
    const boardZ=.46;
    const processors=[
      {key:'cpu',name:'CPU',x:-2.65,d:.20,w:2.16,h:1.86,side:-1},
      {key:'gpu',name:'GPU',x:2.62,d:.28,w:2.61,h:2.02,side:1}
    ];
    const fans=[
      {key:'cpuFan',name:'CPU FAN',x:-6.68,d:1.97,r:1.49,side:-1},
      {key:'midFan',name:'AUX FAN',x:0,d:2.46,r:.86,side:0},
      {key:'gpuFan',name:'GPU FAN',x:6.62,d:1.97,r:1.49,side:1}
    ];
    const boardPath=(coords,z,color,alpha,width)=>path(coords.map(([x,d])=>[x,d,z]),color,alpha,width);
    const boardFace=(coords,z,fill,color,alpha,width)=>face(coords.map(([x,d])=>[x,d,z]),fill,color,alpha,width);
    if(opened>0){
      // Removable top case exposes a single continuous motherboard and the front battery bay.
      face(cutRect(-8.68,-4.02,8.68,3.67,boardZ,.33),'#0d1413',c.ink,.61,.82);
      const pcb=[[-8.48,-.65],[-7.79,-1.26],[-3.06,-1.26],[-2.66,-1.65],[4.20,-1.65],[4.54,-1.27],[7.82,-1.27],[8.46,-.65],[8.46,2.95],[8.04,3.48],[-8.05,3.48],[-8.48,3.05]];
      boardFace(pcb,boardZ+.04,'#12201e',c.ink,.76,.68);
      for(const side of [-1,1]){
        for(let i=0;i<9;i++){
          const gap=i*.102;
          boardPath([[side*(7.84-gap),-.67],[side*(6.04-gap),-.67],[side*(5.43-gap),-.06],[side*(4.58-gap),-.06],[side*(4.12-gap),.41]],.52,c.ink,.37,.5);
        }
        for(let i=0;i<4;i++){
          const x=side*(4.39+i*.31);
          rect(x,.75,.57,.20,.48,c.metal,c.ink,.7,.51);
        }
      }
      // Stamped battery pouches and their ribbon connector fill the palm-rest cavity.
      face(cutRect(-7.62,-3.73,6.11,-1.68,.52,.24),'#152120',c.ink,.53,.73);
      for(let j=0;j<5;j++){
        const x=-7.38+j*2.63;
        face(cutRect(x,-3.53,x+2.50,-1.89,.56,.08),'#172221',c.ink,.36,.57);
        line(deck(x+.22,-3.23,.57),deck(x+1.61,-3.23,.57),c.ink,.32,.55);
        line(deck(x+.22,-3.04,.57),deck(x+.94,-3.04,.57),c.ink,.26,.48);
      }
      for(let j=0;j<4;j++) boardPath([[5.37+j*.09,-1.84],[5.37+j*.09,-1.53],[5.69+j*.09,-1.21]],.57,c.hot,.62,.63);
      for(const [x,d] of [[-8.13,-3.56],[7.98,-3.53],[-8.12,3.12],[8.12,3.12]]){
        path(arc3(x,d,.56,.16,.16,0,tau,16),c.ink,.63,.7);
        line(deck(x-.074,d-.074,.567),deck(x+.074,d+.074,.567),c.ink,.55,.56);
      }
      // Copper pipes fold around the silicon and run to separate exhaust fin stacks.
      for(const side of [-1,1]){
        for(let i=0;i<3;i++){
          const n=i*.18;
          boardPath([[side*(2.14+n),1.03],[side*(2.60+n),1.58+n],[side*(3.63+n),1.58+n],[side*(4.59+n),2.60+n],[side*(5.66+n),2.60+n],[side*(6.10+n),3.08+n]],.61,c.hot,.74,1.04);
        }
        for(let i=0;i<16;i++)line(deck(side*(5.76+i*.149),3.14,.57),deck(side*(5.76+i*.149),3.44,.57),c.ink,.61,.59);
      }
      for(const fan of fans){
        const {x,d,r}=fan;
        face(cutRect(x-r-.13,d-r-.10,x+r+.13,d+r+.06,.56,.43*r),'#101b19',c.ink,.72,.77);
        const shroud=arc3(x,d,.59,r,r,0,tau,42);
        face(shroud,'#0b1110',c.ink,.90,.89);
        path(arc3(x,d,.60,r*.86,r*.86,0,tau,38),c.ink,.55,.58);
        for(let i=0;i<21;i++){
          const a=tau*i/21;
          const blade=(angle,radius)=>[x+Math.cos(angle)*r*radius,d+Math.sin(angle)*r*radius,.62];
          face([blade(a,.23),blade(a+.12,.49),blade(a+.47,.87),blade(a+.62,.87),blade(a+.26,.44)],'#293b34',c.ink,.71,.6);
        }
        face(arc3(x,d,.64,r*.23,r*.23,0,tau,22),'#172420',c.hot,.8,.68);
        dot(g,p(deck(x,d,.65)),Math.max(.52,scale*.035),c.ink,.73);
      }
      for(const chip of processors){
        const {x,d,w:ww,h:hh}=chip, left=x-ww/2, bottom=d-hh/2;
        rect(left,bottom,.56,ww,hh,'#182920',c.ink,.9,.86);
        for(let i=1;i<12;i++){
          const xx=left+ww*i/12;
          for(const edge of [bottom,bottom+hh])line(deck(xx,edge,.57),deck(xx,edge+(edge===bottom?-.12:.12),.57),c.ink,.70,.51);
        }
        for(let i=1;i<9;i++){
          const dd=bottom+hh*i/9;
          for(const edge of [left,left+ww])line(deck(edge,dd,.57),deck(edge+(edge===left?-.14:.14),dd,.57),c.ink,.70,.52);
        }
        const pad=cutRect(x-ww*.354,d-hh*.35,x+ww*.354,d+hh*.35,.68,.13);
        face(pad,'#303b32',c.hot,.95,1.12);
        for(let i=0;i<3;i++)for(let j=0;j<2;j++)rect(x-ww*.23+i*ww*.167,d-hh*.195+j*hh*.226,.70,ww*.125,hh*.16,'#15201a',c.hot,.70,.55);
      }
    }

    // A single rigid upper enclosure carries every key, the palm rest and touchpad.
    const topPoint=([x,d,z])=>[x-1.42*opened,d-.08*opened,z+(5.87-.11*d)*opened];
    const topRing=(x0,d0,x1,d1,z,k)=>cutRect(x0,d0,x1,d1,z,k).map(topPoint);
    const topLine=(a,b,color,alpha,width)=>line(topPoint(a),topPoint(b),color,alpha,width);
    const topFace=(x0,d0,x1,d1,z,k,fill,color,alpha,width)=>face(topRing(x0,d0,x1,d1,z,k),fill,color,alpha,width);
    const lip=topRing(-8.86,-4.22,8.86,3.72,.475,.27);
    const top=topRing(-8.86,-4.22,8.86,3.72,.68,.27);
    if(opened>0){
      g.setLineDash([2,4]);
      for(const [x,d] of [[-8.50,-3.87],[8.50,-3.87],[-8.50,3.38],[8.50,3.38]])
        line(deck(x,d,.47),topPoint([x,d,.47]),c.hot,.57*opened,.77);
      g.setLineDash([]);
    }
    for(let idx=0;idx<top.length;idx++){
      const j=(idx+1)%top.length;
      face([lip[idx],lip[j],top[j],top[idx]],'#111a17',c.ink,.47,.68);
    }
    face(top,'#1b2523',c.ink,.95,1.13);
    topFace(-8.64,-4.03,8.62,3.52,.682,.22,null,c.ink,.20,.54);
    topFace(-8.28,-1.53,8.24,2.95,.71,.20,'#0d1412',c.ink,.68,.72);
    // Grouped function keys, stepped modifiers, long space bar and separate navigation cluster.
    const keyRows=[
      [1,1,1,1,1,1,1,1,1,1,1,1,1,1],
      [1,1,1,1,1,1,1,1,1,1,1,1,1,1.79],
      [1.41,1,1,1,1,1,1,1,1,1,1,1,1,1.38],
      [1.72,1,1,1,1,1,1,1,1,1,1,1,2.07],
      [2.21,1,1,1,1,1,1,1,1,1,1,2.58],
      [1.26,1,1.16,1.05,5.96,1.08,1.11,1.04,1.13]
    ];
    function keycap(x,d,ww,hh,mark,highlight=false){
      const ink=highlight?c.hot:c.ink;
      topFace(x,d,x+ww,d+hh,.77,.052,highlight?'#303027':'#202c28',ink,highlight?.88:.64,.62);
      topLine([x+.07,d+.046,.775],[x+ww-.07,d+.046,.775],ink,.27,.50);
      if(mark){
        topLine([x+.12,d+hh*.68,.779],[x+.12+Math.min(ww*.25,.20),d+hh*.68,.779],ink,.64,.56);
        if(mark>1)topLine([x+.12,d+hh*.50,.779],[x+.20,d+hh*.50,.779],ink,.44,.48);
      }
    }
    for(let row=0;row<6;row++){
      const weights=keyRows[row], functionRow=row===0, gap=functionRow?.16:.095;
      const d=2.33-row*.714,hh=functionRow?.39:.57;
      const breaks=functionRow?.53:0;
      const unit=(13.04-(weights.length-1)*gap-breaks)/weights.reduce((a,b)=>a+b,0);
      let x=-8.04;
      for(let col=0;col<weights.length;col++){
        if(functionRow && [1,5,9,13].includes(col))x+=breaks/4;
        const ww=weights[col]*unit, wasd=(row===2 && col===2)||(row===3 && col>=1 && col<=3);
        keycap(x,d,ww,hh,row===5 && col===4?0:1+(col+row)%2,wasd);
        x+=ww+gap;
      }
    }
    for(let row=0;row<6;row++){
      for(let col=0;col<3;col++){
        if(row===3 || (row===4 && col!==1))continue;
        keycap(5.29+col*.93,2.33-row*.714,.79,row===0?.39:.57,1);
      }
    }
    // Wide inset touch surface and flush power key. Both remain attached when the deck lifts.
    topFace(-3.88,-3.91,1.72,-1.71,.70,.12,'#17201e',c.ink,.80,.8);
    topLine([-3.69,-3.69,.71],[1.53,-3.69,.71],c.ink,.23,.56);
    topFace(6.91,3.08,7.92,3.38,.704,.12,'#15201b',c.hot,.73,.71);
    for(let i=0;i<26;i++){
      const x=-7.94+i*.28;
      topLine([x,3.13,.71],[x+.16,3.39,.71],c.ink,.34,.57);
    }
    for(let i=0;i<7;i++)topLine([6.12+i*.23,-3.51,.71],[6.47+i*.23,-3.16,.71],c.ink,.37,.58);
    for(let i=0;i<3;i++)topLine([2.9+i*.31,3.26,.71],[3.04+i*.31,3.26,.71],i?c.ink:c.hot,.87,.82);
    // Machined side vents and front edge details.
    for(let i=0;i<16;i++) line([8.99,.62+i*.175,.08],[8.99,.73+i*.175,.31],c.ink,.61,.59);
    path([[9,-2.96,.28],[9,-2.22,.28],[9,-2.22,.06],[9,-2.96,.06],[9,-2.96,.28]],c.ink,.83,.66);
    path([[9,-1.86,.29],[9,-.93,.29],[9,-.93,.07],[9,-1.86,.07],[9,-1.86,.29]],c.ink,.72,.66);
    line([-1.35,-4.40,.23],[1.35,-4.40,.23],c.ink,.63,.75);
    for(let i=0;i<4;i++) line([7.05+i*.26,-4.40,.18],[7.16+i*.26,-4.40,.18],i===0?c.hot:c.ink,.83,.9);

    const leads=[];
    if(opened>.72){
      leads.push({point:topPoint([-6.5,-2.81,.7]),side:-1,label:'KEYBOARD DECK',key:'deck',level:.32});
      for(const chip of processors)
        leads.push({point:deck(chip.x,chip.d,.74),side:chip.side,label:chip.name+' DIE',key:chip.key,level:chip.side<0?.84:.86});
      for(const fan of fans){
        if(fan.side===0 && (w<640 || h<190))continue;
        leads.push({point:deck(fan.x,fan.d,.68),side:fan.side || 1,label:fan.name,key:fan.key,level:fan.side===0?.39:fan.side<0?.61:.63});
      }
    }
    const leadEnds=[];
    if(annotations && w>282 && h>114)for(const lead of leads){
      const q=p(lead.point),left=lead.side<0,pad=clamp(w*.032,7,34),y=h*lead.level;
      const end=left?pad:w-pad,align=left?'left':'right';
      const font=clamp(Math.min(w/66,h/23),8.5,12.5);
      const textWidth=font*(lead.label.length*.62+1.25);
      const elbow=left?end+textWidth:end-textWidth;
      const step=Math.min(Math.abs(q[1]-y),Math.max(0,Math.abs(elbow-q[0])*.65));
      const k=q[0]+lead.side*step;
      pen(g,[q,[k,y],[end,y]],lead.key==='deck'?c.ink:c.hot,.53,.73);
      dot(g,q,1.8,lead.key==='deck'?c.ink:c.hot,.97);
      textAt(g,lead.label,end,y-5,c.ink,font,align,.99);
      leadEnds.push({key:lead.key,end,y,font,align,x0:left?end:end-textWidth,x1:left?end+textWidth:end});
    }
    // Triaxial projection key follows manual orbit.
    if(annotations && w>340 && h>120) {
      const origin=[clamp(w*.05,15,40),h-18], dirs=[[1,0,0,'X'],[0,1,0,'Y'],[0,0,1,'Z']];
      for(const [x,d,z,name] of dirs) {
        const q=raw([x,d,z]), end=[origin[0]+q[0]*15,origin[1]+q[1]*15];
        pen(g,[origin,end],name==='Z'?c.hot:c.ink,.66,.68);
        textAt(g,name,end[0]+(name==='Y'?1:3),end[1]+(name==='Y'?-2:2),name==='Z'?c.hot:c.ink,6.5,'left',.64);
      }
    }
    const chips=processors.map(chip=>({...chip,point:p(deck(chip.x,chip.d,.74))}));
    return {screenPos,p,chips,fans,leadEnds,scale};
  }

  function renderChassis(time) {
    if(!canvas || !ctx) return false;
    const size=resizeCanvas(canvas), {width:w,height:h,ratio}=size;
    if(w<2 || h<2) return false;
    const target=xray?1:0;
    if(separation!==target){
      const step=!options.motion || reduced.matches?1:clamp((time-lastSeparationFrame)/920,.016,1);
      separation = target>separation ? Math.min(1,separation+step) : Math.max(0,separation-step);
      dirty=true;
    }
    lastSeparationFrame=time;
    if(dirty || size.changed || !cached) {
      const bitmap=document.createElement('canvas');
      bitmap.width=canvas.width; bitmap.height=canvas.height;
      const g=bitmap.getContext('2d');
      g.scale(ratio,ratio); g.lineJoin='round'; g.lineCap='round';
      const c=colors();
      grid(g,w,h,c);
      const geometry=device(g,w,h,c,smooth(separation));
      cached={bitmap,c,geometry}; dirty=false;
    }
    ctx.setTransform(1,0,0,1,0,0);
    ctx.clearRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(cached.bitmap,0,0);
    ctx.setTransform(ratio,0,0,ratio,0,0);
    const {geometry, c}=cached;
    if(options.motion && !reduced.matches && separation===0) {
      const phase=(time*.000117)%1;
      const q=(u,v)=>geometry.p(geometry.screenPos(u,v));
      // The sweep is visible only on the LCD. The schematic itself stays readable.
      for(let i=0;i<4;i++){
        const x=.045+phase*.91-i*.006;
        if(x<.045) continue;
        pen(ctx,[q(x,.13),q(x,.805)],c.hot,i===0?.38:.07,.8);
      }
      dot(ctx,q(.045+phase*.91,.805),1.15,c.hot,.8);
    }
    if(xray && separation>.86){
      const measured=(v,unit)=>Number.isFinite(v)?(unit===' W'?v.toFixed(1):Math.round(v))+unit:'—';
      const source=discovery.sample;
      const temp=gpuTemperature===undefined ? source?.gpu?.tempC : gpuTemperature;
      const cpuTemp=cpuTemperature===undefined ? source?.cpu?.tempC : cpuTemperature;
      const watts=gpuWatts===undefined ? source?.gpu?.powerW : gpuWatts;
      const speeds={};
      for(const key of ['cpu','mid','gpu']){
        const field=key+'Fan';
        speeds[field]=fanSpeeds[field]===undefined ? source?.fans?.[key+'RPM'] : fanSpeeds[field];
      }
      const values={cpu:measured(cpuTemp,'°C')+' / '+measured(cpu,'%'),gpu:measured(temp,'°C')+' / '+measured(watts,' W')};
      for(const key of Object.keys(speeds))values[key]=measured(speeds[key],' RPM');
      const spread=Math.max(10,geometry.scale*.85);
      for(const chip of geometry.chips){
        const heat=chip.key==='gpu'?temp:cpuTemp,load=chip.key==='gpu'?gpu:cpu;
        if(Number.isFinite(heat))glow(ctx,...chip.point,spread,c.hot,.10+clamp((heat-30)/80,0,1)*.34);
        if(Number.isFinite(load))dot(ctx,chip.point,1.1+load*.014,c.hot,.48+load*.004);
      }
      for(const lead of geometry.leadEnds){
        const value=values[lead.key];
        if(value)textAt(ctx,value,lead.end,lead.y+lead.font+2,c.hot,lead.font*.93,lead.align,1);
      }
      for(const fan of geometry.fans){
        const rpm=speeds[fan.key];
        if(!Number.isFinite(rpm) || rpm<=0)continue;
        // The marker signals rotation; its animation is intentionally slowed for legibility.
        const base=options.motion && !reduced.matches ? (time*.00024*clamp(rpm/2600,.15,2.4))%tau : 0;
        for(let i=0;i<3;i++){
          const angle=base+i*tau/3;
          dot(ctx,geometry.p([fan.x+Math.cos(angle)*fan.r*.78,fan.d+Math.sin(angle)*fan.r*.78,.65]),1.15,c.hot,.9);
        }
      }
    }
    return true;
  }

  function chassisTick(time) {
    chassisFrame=0;
    if(document.hidden || options.paused || boot) return;
    const interval=1000/Math.min(options.fps,options.quality==='low'?8:15);
    if(!renderChassis(time)) return;
    chassisTime=time;
    if(canvas && options.motion && !reduced.matches) {
      chassisTimer=setTimeout(()=>{
        chassisTimer=0;
        if(!chassisFrame) chassisFrame=requestAnimationFrame(chassisTick);
      },interval);
    }
  }

  function requestChassis() {
    if(chassisFrame || document.hidden || options.paused || boot) return;
    if(chassisTimer && !dirty && chassisTime) return;
    clearTimeout(chassisTimer);chassisTimer=0;
    chassisFrame=requestAnimationFrame(chassisTick);
  }

  const phi=(1+Math.sqrt(5))/2;
  const ico=[[-1,phi,0],[1,phi,0],[-1,-phi,0],[1,-phi,0],[0,-1,phi],[0,1,phi],[0,-1,-phi],[0,1,-phi],[phi,0,-1],[phi,0,1],[-phi,0,-1],[-phi,0,1]]
    .map(v=>v.map(x=>x/Math.hypot(...v)));
  const triangles=[[0,11,5],[0,5,1],[0,1,7],[0,7,10],[0,10,11],[1,5,9],[5,11,4],[11,10,2],[10,7,6],[7,1,8],[3,9,4],[3,4,2],[3,2,6],[3,6,8],[3,8,9],[4,9,5],[2,4,11],[6,2,10],[8,6,7],[9,8,1]];

  function transform(v,rx,ry,rz) {
    const a=Math.cos(rx), b=Math.sin(rx), c=Math.cos(ry), d=Math.sin(ry), e=Math.cos(rz), f=Math.sin(rz);
    const y=v[1]*a-v[2]*b,z=v[1]*b+v[2]*a;
    const x=v[0]*c+z*d;
    return [x*e-y*f,x*f+y*e,z*c-v[0]*d];
  }

  function bootArt(g, w, h, elapsed, progress, palette) {
    const c=palette,cx=w*.50,cy=h*.515,r=Math.min(w*.415,h*.442);
    if(r<2) return;
    g.clearRect(0,0,w,h);
    const t=options.motion && !reduced.matches ? elapsed*.00046 : 1;
    const unfold=options.motion && !reduced.matches ? smooth(elapsed/1150) : 1;
    const unit=r*(.82+.18*unfold);
    glow(g,cx,cy,unit,c.ink,.025);
    const proj=v=>{ const s=1/(1-v[2]*.14);return [cx+v[0]*s*unit,cy+v[1]*s*unit]; };
    const section=(x,y,a,b,rad,color,alpha,width=1) => {
      const pts=[]; const n=Math.max(3,Math.ceil(Math.abs(b-a)*35));
      for(let i=0;i<=n;i++){const q=a+(b-a)*i/n;pts.push([x+Math.cos(q)*rad,y+Math.sin(q)*rad]);}
      pen(g,pts,color,alpha,width);
    };
    // Stationary registration screen (orthographic viewfinder).
    const s=unit*1.01;
    for(const sign of [-1,1]) {
      for(const other of [-1,1]) {
        const x=cx+s*.93*sign,y=cy+s*.90*other;
        pen(g,[[x-sign*9,y],[x,y],[x,y-other*9]],c.ink,.50,.8);
      }
    }
    pen(g,[[cx-unit*1.1,cy],[cx+unit*1.1,cy]],c.ink,.12,.75);
    pen(g,[[cx,cy-unit],[cx,cy+unit]],c.ink,.12,.75);
    for(let k=0;k<112;k++) {
      const q=k*tau/112,major=k%7===0,ra=unit*(major?.967:.985);
      pen(g,[[cx+Math.cos(q)*ra,cy+Math.sin(q)*ra],[cx+Math.cos(q)*unit*.996,cy+Math.sin(q)*unit*.996]],k%28===0?c.hot:c.ink,major?.6:.28,major?1.1:.55);
    }
    for(let k=0;k<4;k++) section(cx,cy,k*Math.PI/2+.16,k*Math.PI/2+1.13,unit*.93,c.ink,.27,.7);
    const sweepStart=-Math.PI/2;
    section(cx,cy,sweepStart,sweepStart+Math.max(.02,progress)*tau,unit*1.02,c.hot,.70,1.35);

    // Three intersecting gimbals. Back arcs are painted first and faded with depth.
    const back=[],front=[];
    const seg=(a,b,color,opacity,weight) => {
      const depth=(a[2]+b[2])*.5;
      (depth<0?back:front).push([a,b,color,opacity*(depth<0?.48:1),weight,depth]);
    };
    const ringDefs=[
      {rx:.91+.12*Math.sin(t*.45),ry:.27+t*.22,rz:.14,rad:.85},
      {rx:.32+t*.12,ry:1.06+.16*Math.cos(t*.52),rz:-.39,rad:.775},
      {rx:1.09,ry:.77+t*.25,rz:.88,rad:.67}
    ];
    ringDefs.forEach((ring,k)=>{
      const orient=(ang,radius,offset=0)=>transform([Math.cos(ang)*radius,Math.sin(ang)*radius,offset],ring.rx,ring.ry,ring.rz);
      for(let j=0;j<100;j++) {
        const a=j*tau/100+t*.05*(k+1), b=a+tau/100;
        if(j%25>21) continue;
        const q1=orient(a,ring.rad),q2=orient(b,ring.rad);
        seg(q1,q2,k===2?c.hot:c.ink,k===2?.86:.92,k===0?1.4:1);
        seg(orient(a,ring.rad-.024,.014),orient(b,ring.rad-.024,.014),c.ink,.49,.7);
        if(j%3===0) seg(orient(a,ring.rad-.047),q1,c.ink,.75,.73);
        if(j%25===0) seg(orient(a,ring.rad-.02),orient(a,ring.rad+.043),c.hot,.98,1.5);
      }
    });
    const drawSeg=([a,b,col,alpha,weight])=>pen(g,[proj(a),proj(b)],col,alpha,weight);
    back.sort((a,b)=>a[5]-b[5]).forEach(drawSeg);

    // The central triangulated core expands out of twenty independently moving panels.
    const rot=v=>transform(v,.46+t*.27,.38+t*.63,-.19+t*.19);
    const transformed=ico.map(rot), faces=[];
    for(let j=0;j<triangles.length;j++) {
      const tri=triangles[j].map(i=>transformed[i]);
      const mid=[0,1,2].map(k=>(tri[0][k]+tri[1][k]+tri[2][k])/3);
      const norm=Math.hypot(...mid), split=(1-unfold)*.31 + .07 + .018*Math.sin(t*2+j*.5);
      const points=tri.map(v=>v.map((x,k)=>x*.36+(mid[k]/norm)*split));
      faces.push({points,mid,j,depth:mid[2]});
    }
    faces.sort((a,b)=>a.depth-b.depth).forEach(({points,mid,j,depth})=>{
      const pts=points.map(proj), light=(depth+1)*.5;
      pen(g,pts,c.ink,.32+light*.65,1,true,depth>0?c.deep:null);
      const center=[0,1,2].map(k=>(points[0][k]+points[1][k]+points[2][k])/3);
      const inner=points.map(v=>v.map((x,k)=>x*.79+center[k]*.21));
      pen(g,inner.map(proj),j%5===0?c.hot:c.ink,.20+light*.43,.7,true);
      if(depth>0) {
        for(const v of points) pen(g,[proj(center),proj(v)],c.ink,.24,.56);
        const cap=center.map((x,k)=>x+mid[k]*.063);
        dot(g,proj(cap),j%5===0?1.7:1,c.hot,j%5===0?.98:.6);
        for(let i=0;i<2;i++) {
          const v=points[i], u=points[(i+1)%3];
          for(let z=1;z<=3;z++) {
            const a=v.map((x,k)=>x+(u[k]-x)*z/4), b=a.map((x,k)=>x*.91+center[k]*.09);
            pen(g,[proj(a),proj(b)],c.ink,.6,.65);
          }
        }
      }
    });
    front.sort((a,b)=>a[5]-b[5]).forEach(drawSeg);
    const font=clamp(unit*.048,7,12);
    textAt(g,'X',cx+unit*1.06,cy-5,c.ink,font,'left',.7);
    textAt(g,'Y',cx+5,cy-unit*1.04,c.ink,font,'left',.7);
    const q=proj(rot([.32,-.13,.56]));
    const e=[cx+unit*.63,cy-unit*.59];
    pen(g,[q,[e[0]-unit*.12,e[1]],e],c.ink,.4,.72);
    dot(g,q,1.9,c.hot);
    textAt(g,'GEOM / 03',e[0]+3,e[1]-3,c.ink,font,'left',.74);
  }

  const cooling=[['CPU','cpuRPM',-6.8,2.38],['AUX','midRPM',-.3,2.26],['GPU','gpuRPM',6.61,2.26]];

  function drawDiscoveryArt(state,g,w,h,ratio,elapsed,progress) {
    const palette=state.palette, short=reduced.matches || !options.motion;
    const unfold=short ? 1 : smooth((progress-.26)/.34);
    if(unfold<1)bootArt(g,w,h,elapsed,progress,palette);
    else g.clearRect(0,0,w,h);
    if(unfold===0)return;
    if(!state.blueprint || state.blueprint.width!==state.art.width || state.blueprint.height!==state.art.height) {
      const base=document.createElement('canvas');
      base.width=state.art.width; base.height=state.art.height;
      const layer=base.getContext('2d');
      layer.scale(ratio,ratio);layer.lineJoin='round';layer.lineCap='round';
      grid(layer,w,h,palette);
      state.geometry=device(layer,w,h,palette,0,false);
      state.blueprint=base;
    }
    g.save();
    // A diagonal scan replaces the rotating unit with the device projection.
    const band=w*.14,edge=unfold*(w+band);
    g.beginPath();g.moveTo(0,0);g.lineTo(edge,0);g.lineTo(edge-band,h);g.lineTo(0,h);g.clip();
    g.clearRect(0,0,w,h);g.drawImage(state.blueprint,0,0,w,h);
    const sample=discovery.sample,geo=state.geometry;
    const lcd=(u,v)=>geo.p(geo.screenPos(u,v));
    const lcdRect=(left,bottom,right,top,col,fill,alpha=.7)=>pen(g,[lcd(left,bottom),lcd(right,bottom),lcd(right,top),lcd(left,top)],col,alpha,.85,true,fill);
    lcdRect(.012,.006,.99,.993,palette.ink,palette.deep,.2);
    const origin=lcd(.085,.858),br=lcd(.095,.858),down=lcd(.085,.834);
    g.save();g.transform(br[0]-origin[0],br[1]-origin[1],down[0]-origin[0],down[1]-origin[1],origin[0],origin[1]);
    textAt(g,'PROCESSOR ARRAY',0,0,palette.ink,4.0,'left',.93);
    g.restore();
    const readings=sample?.cpu?.perCorePct||[],threads=Math.min(256,Math.max(0,Math.floor(sample?.cpu?.threads||readings.length||0)));
    if(threads) {
      const cols=Math.ceil(Math.sqrt(threads*2.2)),rows=Math.ceil(threads/cols);
      for(let i=0;i<threads;i++){
        const x=.08+(i%cols)*.83/cols,y=.15+(rows-1-Math.floor(i/cols))*.55/rows;
        const value=readings[i],active=Number.isFinite(value);
        lcdRect(x,y,x+.74/cols,y+.43/rows,active?palette.ink:palette.light,active?'#20362a':null,active?.83:.24);
        if(active && value>0)lcdRect(x,y,x+.74/cols,y+(.43/rows)*clamp(value/100,0,1),null,palette.ink,0);
      }
    } else {
      const lp=lcd(.09,.5);
      textAt(g,discovery.bridge==='offline'?'UPLINK OFFLINE':'AWAITING CPU',lp[0],lp[1],palette.hot,Math.max(7,w*.015),'left',.83);
    }
    const fanRadius=clamp(geo.scale*.13,2.2,6);
    for(const [label,key,x,d] of cooling) {
      const value=sample?.fans?.[key],active=Number.isFinite(value),point=geo.p([x,d,.74]);
      const color=active?palette.hot:palette.ink;
      g.beginPath();g.arc(point[0],point[1],fanRadius*(active?2.75:2),0,tau);g.globalAlpha=active?.82:.28;
      g.strokeStyle=color;g.lineWidth=1.3;g.stroke();g.globalAlpha=1;
      if(active){glow(g,point[0],point[1],fanRadius*5,color,.22);dot(g,point,fanRadius*.69,color,.95);}
      textAt(g,label,point[0],point[1]-fanRadius*3.15,color,clamp(w*.0155,7,12),'center',active?.98:.45);
    }
    g.restore();
    if(unfold<1)pen(g,[[edge,0],[edge-band,h]],palette.hot,.92,1.3);
  }

  function renderDiscoveryList(state,settled) {
    const s=discovery.sample, w=discovery.weather, link=discovery.bridge;
    const wait={scanning:'SCANNING',offline:'BRIDGE OFFLINE',stale:'STALE SIGNAL',unsupported:'UPDATE COMPANION',timeout:'SCAN PENDING'}[link] || (settled?'NO SIGNAL':'WAITING');
    const rows=state.rows;
    function row(i,value,ok) {
      rows[i].field.textContent=value;
      rows[i].item.dataset.status=ok?'ready':'waiting';
    }
    row(0,s?.system?.model?.split('_')[0]||wait,!!s?.system?.model);
    const core=s?.cpu;
    row(1,core?.threads?core.threads+' LOGICAL'+(core.cores?' / '+core.cores+' CORES':''):s?'UNAVAILABLE':wait,!!core?.threads);
    row(2,s?.gpu?.name?.replace(/^NVIDIA GeForce /,'').replace(/ Laptop GPU$/,'')||(s?'UNAVAILABLE':wait),!!s?.gpu?.name);
    const found=cooling.filter(([,name])=>Number.isFinite(s?.fans?.[name])).length;
    row(3,found?cooling.map(([name,key])=>name+' '+(Number.isFinite(s.fans[key])?Math.round(s.fans[key]):'—')).join(' · ')+' RPM':s?'UNAVAILABLE':wait,!!found);
    const counts=s?.devices?.counts;
    const ports=[['USB','usb'],['AUDIO','audio'],['BT','bluetooth'],['WI-FI','wifi']].filter(([,key])=>Number.isFinite(counts?.[key]));
    row(4,ports.length?ports.map(([label,key])=>label+' '+counts[key]).join(' · '):s?'UNAVAILABLE':wait,ports.length>0);
    const wxOk=w?.status==='live'||w?.status==='cached';
    const wx=wxOk?([w.city,w.status.toUpperCase()].filter(Boolean).join(' / ')):
        w?.status==='disabled'?'DISABLED':w?.status==='unavailable'?'OFFLINE':settled?'PENDING':'CONNECTING';
    row(5,wx,wxOk);
    const reported=[!!s?.system?.model,!!core?.threads,!!s?.gpu?.name,!!found,ports.length>0,wxOk].filter(Boolean).length;
    state.stage.textContent=reported+' / 6 SYSTEMS REPORTING';
  }
  function bootElement(className, text, tag='div') {
    const el=document.createElement(tag); el.className=className;
    if(text) el.textContent=text;
    return el;
  }

  function skipBoot(immediate=false) {
    window.clearTimeout(bootTimer); bootTimer=0;
    if(!boot) { document.documentElement.classList.add('arc-startup-ready'); requestChassis(); return; }
    cancelAnimationFrame(bootFrame); bootFrame=0;
    const old=boot; boot=null;
    window.removeEventListener('keydown',old.handleKey);
    // Mount the welcome screen beneath the opaque boot layer in this same frame.
    window.dispatchEvent(new CustomEvent('arc-boot-ended',{detail:{cancelled:immediate}}));
    document.documentElement.classList.add('arc-startup-ready');
    if(immediate || reduced.matches || !options.motion) old.el.remove();
    else {
      old.el.classList.add('arc-boot-out');
      setTimeout(()=>old.el.remove(),190);
    }
    dirty=true; chassisTime=0; requestChassis();
  }

  function syncBootClock() {
    if(!boot) return;
    const now=performance.now();
    if(options.paused || document.hidden) {
      if(boot.runningSince!==null) boot.elapsed+=now-boot.runningSince;
      boot.runningSince=null;
      cancelAnimationFrame(bootFrame); bootFrame=0;
    } else {
      if(boot.runningSince===null) boot.runningSince=now;
      if(!bootFrame) bootFrame=requestAnimationFrame(bootTick);
    }
  }

  function bootTick(now) {
    bootFrame=0;
    if(!boot || options.paused || document.hidden) return;
    const state=boot;
    const elapsed=state.elapsed+Math.max(0,now-state.runningSince);
    const short=reduced.matches || !options.motion;
    const sweepMs=short?650:2300;
    const scanProgress=Math.min(.94,elapsed/sweepMs*.94);
    const bridgeDone=!!discovery.sample||['offline','stale','unsupported','timeout'].includes(discovery.bridge);
    if(state.finishAt===null && (short || elapsed>=sweepMs) && (bridgeDone || elapsed>=16500)) {
      state.finishAt=elapsed; state.finishFrom=scanProgress;
    }
    const finishing=state.finishAt!==null;
    const progress=finishing ? state.finishFrom+(1-state.finishFrom)*clamp((elapsed-state.finishAt)/(short?100:400),0,1) : scanProgress;
    const marker=Math.floor(progress*4)+(finishing?8:0);
    if(state.revision!==discovery.revision || state.marker!==marker){
      state.marker=marker;state.revision=discovery.revision;
      renderDiscoveryList(state,finishing);
    }
    const interval=1000/Math.min(options.fps,options.quality==='low'?15:30);
    if(!state.last || now-state.last>=interval || progress===1) {
      state.last=now;
      const {width,height,ratio}=resizeCanvas(state.art);
      const g=state.art.getContext('2d');
      if(g && width && height) {
        g.setTransform(ratio,0,0,ratio,0,0);
        drawDiscoveryArt(state,g,width,height,ratio,elapsed,progress);
      }
      state.message.textContent=finishing?'Opening operator session':progress<.27?'Opening discovery channels':progress<.60?'Assembling component projection':discovery.bridge==='scanning'?'Rescanning local hardware':'Resolving sensor reports';
      state.percent.textContent=String(Math.floor(progress*100)).padStart(2,'0')+'%';
      state.fill.style.transform='scaleX('+progress+')';
    }
    if(progress===1) { skipBoot(); return; }
    bootFrame=requestAnimationFrame(bootTick);
  }

  function replayBoot() {
    if(!ready) return;
    if(boot) skipBoot(true);
    document.documentElement.classList.remove('arc-startup-ready');
    window.dispatchEvent(new Event('arc-boot-start'));
    window.clearTimeout(bootTimer); bootTimer=0;
    cancelAnimationFrame(chassisFrame); chassisFrame=0;
    clearTimeout(chassisTimer); chassisTimer=0;
    const palette=colors(),el=bootElement('arc-boot');
    el.style.setProperty('--boot-ink',palette.ink); el.style.setProperty('--boot-hot',palette.hot);
    el.setAttribute('aria-label','Arc Relay startup');
    const top=bootElement('arc-boot-top'),main=bootElement('arc-boot-main'),bottom=bootElement('arc-boot-bottom');
    const button=bootElement('arc-boot-skip','Skip boot  [ Esc ]','button');
    button.type='button'; button.addEventListener('click',()=>skipBoot());
    top.append(bootElement('arc-boot-ident','ARC RELAY  /  SYSTEM INITIALIZATION'),button);
    const art=bootElement('arc-boot-art',null,'canvas'),name=bootElement('arc-boot-name',null);
    name.append(document.createTextNode('ARC'),document.createElement('br'),bootElement('','RELAY','b'));
    const stage=bootElement('arc-boot-mode','DISCOVERY'),message=bootElement('arc-boot-state','Opening discovery channels');
    const inventory=bootElement('arc-boot-inventory'), rows=['Machine','Processor','Graphics','Cooling','Devices','Weather'].map(label=>{
      const item=bootElement('arc-boot-channel'),field=bootElement('','WAITING','strong');
      item.append(bootElement('',label,'span'),field);inventory.append(item);return {item,field};
    });
    main.append(art,stage,name,inventory,message);
    const percent=bootElement('arc-boot-percent','00%');
    bottom.append(bootElement('','HARDWARE DISCOVERY'),percent);
    const track=bootElement('arc-boot-track'),fill=bootElement('arc-boot-fill');
    track.append(fill); el.append(top,main,bottom,track); document.body.append(el);
    const handleKey=e=>{if(e.key==='Escape'){e.preventDefault();skipBoot();}};
    window.addEventListener('keydown',handleKey);
    boot={el,art,stage,rows,message,percent,fill,last:0,elapsed:0,runningSince:null,finishAt:null,handleKey,palette};
    syncBootClock();
  }

  function setOptions(values={}) {
    for(const key of ['motion','boot','paused']) if(typeof values[key]==='boolean') options[key]=values[key];
    for(const key of ['accent','amber']) if(typeof values[key]==='string') options[key]=values[key];
    if(typeof values.quality==='string') options.quality=values.quality;
    if(Number.isFinite(values.fps)) options.fps=clamp(values.fps,1,120);
    if(values.boot===false) skipBoot(true);
    if(boot) {
      boot.palette=colors();
      boot.blueprint=null;
      boot.el.style.setProperty('--boot-ink',boot.palette.ink);
      boot.el.style.setProperty('--boot-hot',boot.palette.hot);
    }
    dirty=true; chassisTime=0;
    syncBootClock();
    requestChassis();
  }

  function setTelemetry(values={}) {
    cpu=Number.isFinite(values.cpu)?clamp(values.cpu,0,100):null;
    gpu=Number.isFinite(values.gpu)?clamp(values.gpu,0,100):null;
    cpuTemperature=values.cpuTempC;gpuTemperature=values.gpuTempC;gpuWatts=values.gpuPowerW;
    fanSpeeds={cpuFan:values.cpuFanRPM,midFan:values.midFanRPM,gpuFan:values.gpuFanRPM};
    chassisTime=0; requestChassis();
  }

  function setDiscovery(sample,weather,status) {
    if(sample!==undefined)discovery.sample=sample;
    if(weather!==undefined)discovery.weather=weather;
    if(typeof status==='string')discovery.bridge=status;
    else if(sample)discovery.bridge='online';
    discovery.revision++;
    if(xray){chassisTime=0; requestChassis();}
  }

  function setXray(active) {
    if(xray===!!active)return;
    xray=!!active;lastSeparationFrame=performance.now();
    dirty=true;chassisTime=0; requestChassis();
  }

  function onHotspot(clientX,clientY) {
    if(!xray || separation<.99 || !cached || !canvas)return false;
    const bounds=canvas.getBoundingClientRect(),x=clientX-bounds.left,y=clientY-bounds.top;
    const {chips,fans,p,leadEnds,scale}=cached.geometry;
    const radius=clamp(scale*.98,12,36);
    const points=[...chips.map(chip=>chip.point),...fans.map(fan=>p([fan.x,fan.d,.68]))];
    if(points.some(pt=>Math.hypot(x-pt[0],y-pt[1])<=radius))return true;
    return leadEnds.some(l=>x>=l.x0-4 && x<=l.x1+4 && Math.abs(y-l.y)<Math.max(l.font*2.35,13));
  }

  function requestXray() {
    window.dispatchEvent(new CustomEvent('arc-xray-request',{detail:{active:!xray}}));
  }

  function mount() {
    if(ready) return;
    ready=true; canvas=document.getElementById('chassis-canvas');
    if(canvas) {
      ctx=canvas.getContext('2d');
      const resize=()=>{dirty=true;requestChassis();};
      if(typeof ResizeObserver==='function') new ResizeObserver(resize).observe(canvas);
      else window.addEventListener('resize',resize);
      canvas.title='Chassis X-ray lifts the keyboard deck · Drag to orbit · Double-click to reset';
      canvas.tabIndex=0;
      canvas.addEventListener('keydown',e=>{if(e.key==='Enter' || e.key===' '){e.preventDefault();requestXray();}});
      canvas.addEventListener('pointerdown',e=>{
        if(e.button!==0) return;
        drag={id:e.pointerId,x:e.clientX,y:e.clientY,yaw,elevation,moved:false};
        if(canvas.setPointerCapture) canvas.setPointerCapture(e.pointerId);
      });
      canvas.addEventListener('pointermove',e=>{
        if(!drag){canvas.classList.toggle('arc-has-hotspot',onHotspot(e.clientX,e.clientY));return;}
        if(e.pointerId!==drag.id)return;
        if(!drag.moved && Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<5)return;
        drag.moved=true;canvas.classList.remove('arc-has-hotspot');
        yaw=clamp(drag.yaw+(e.clientX-drag.x)*.004,-.60,.87);
        elevation=clamp(drag.elevation+(e.clientY-drag.y)*.003,.23,.82);
        dirty=true;requestChassis();
      });
      const release=e=>{if(drag && drag.id===e.pointerId) drag=null;};
      canvas.addEventListener('pointerup',e=>{
        if(drag && drag.id===e.pointerId && !drag.moved && Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<5 && onHotspot(e.clientX,e.clientY))requestXray();
        release(e);
      });canvas.addEventListener('pointercancel',release);
      canvas.addEventListener('lostpointercapture',release);
      canvas.addEventListener('dblclick',()=>{yaw=.395;elevation=.502;dirty=true;requestChassis();});
      renderChassis(0);
    }
    document.addEventListener('visibilitychange',()=>{
      if(document.hidden) {
        cancelAnimationFrame(chassisFrame); chassisFrame=0;
        clearTimeout(chassisTimer); chassisTimer=0;
      } else requestChassis();
      syncBootClock();
    });
    const motionChange=()=>{dirty=true;requestChassis();};
    if(reduced.addEventListener) reduced.addEventListener('change',motionChange);
    else if(reduced.addListener) reduced.addListener(motionChange);
    requestChassis();
    if(options.boot) {
      document.documentElement.classList.remove('arc-startup-ready');
      bootTimer=setTimeout(()=>{if(options.boot)replayBoot();},60);
    } else document.documentElement.classList.add('arc-startup-ready');
  }

  window.ArcGraphics=Object.freeze({setOptions,setTelemetry,setDiscovery,setXray,replayBoot,skipBoot:()=>skipBoot()});
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',mount,{once:true});
  else mount();
})();

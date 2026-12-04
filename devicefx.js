/* Perspective-projected peripheral assemblies. Nothing renders between events. */
(() => {
  "use strict";
  const TAU = Math.PI*2;
  const cap = (x,a=0,b=1) => Math.max(a,Math.min(b,x));
  const ease = x => {x=cap(x);return x*x*(3-2*x);};
  const range = (a,b,t) => a+(b-a)*t;
  const plus = (a,b) => [a[0]+b[0],a[1]+b[1],a[2]+b[2]];
  const minus = (a,b) => [a[0]-b[0],a[1]-b[1],a[2]-b[2]];
  const mul = (p,k) => [p[0]*k,p[1]*k,p[2]*k];
  const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const unit = a => mul(a,1/(Math.hypot(...a)||1));
  const Z = [0,0,1], X=[1,0,0], Y=[0,1,0], O=[0,0,0];
  const frame = n => {n=unit(n);const u=unit(cross(Math.abs(n[1])>.9?Z:Y,n));return [u,cross(n,u),n];};
  const around = (o,u,v,r,t) => plus(o,plus(mul(u,r*Math.cos(t)),mul(v,r*Math.sin(t))));
  const shift = (p,v,s) => plus(p,mul(v,s));

  class Part {
    constructor(name,layer){this.name=name;this.layer=layer;this.points=[];this.lookup=new Map();this.primitives=[];}
    vertex(p){
      const key=p.map(v=>Math.round(v*10000)).join(",");
      let i=this.lookup.get(key);
      if(i===undefined){i=this.points.length;this.points.push(p);this.lookup.set(key,i);}
      return i;
    }
    face(points,material,edge="",width=.65){
      const n=unit(cross(minus(points[1],points[0]),minus(points[2],points[0])));
      this.primitives.push({ids:points.map(p=>this.vertex(p)),n,mat:material,edge,width,alpha:1});
    }
    line(a,b,edge="ink",width=.8,alpha=1){
      this.primitives.push({ids:[this.vertex(a),this.vertex(b)],edge,width,alpha});
    }
    path(ps,edge,width,alpha,close=false){
      for(let i=1;i<ps.length;i++)this.line(ps[i-1],ps[i],edge,width,alpha);
      if(close)this.line(ps.at(-1),ps[0],edge,width,alpha);
    }
    box(c,size,material="metal",edge="line"){
      const [a,b,d]=size.map(n=>n/2),verts=[[-a,-b,-d],[a,-b,-d],[a,b,-d],[-a,b,-d],[-a,-b,d],[a,-b,d],[a,b,d],[-a,b,d]].map(v=>plus(v,c));
      for(const ids of [[3,2,1,0],[0,1,5,4],[1,2,6,5],[2,3,7,6],[3,0,4,7],[4,5,6,7]])this.face(ids.map(i=>verts[i]),material,edge);
    }
    ring(c,n,r,edge="line",width=1,alpha=.9,count=48,a=0,b=TAU){
      const [u,v]=frame(n),ps=[];
      for(let i=0;i<=count;i++)ps.push(around(c,u,v,r,range(a,b,i/count)));
      this.path(ps,edge,width,alpha);
    }
    tube(a,b,r1,r2,mat="metal",count=16,ends=true){
      const [u,v]=frame(minus(b,a)),near=[],far=[];
      for(let i=0;i<count;i++){near.push(around(a,u,v,r1,TAU*i/count));far.push(around(b,u,v,r2,TAU*i/count));}
      for(let i=0;i<count;i++){let j=(i+1)%count;this.face([near[i],near[j],far[j],far[i]],mat);}
      if(ends){this.face(near.slice().reverse(),mat);this.face(far,mat);}
    }
    // A square-section structural member with independent faces and cap planes.
    beam(a,b,r,mat="metal",edge="line"){
      const [u,v]=frame(minus(b,a)),rim=o=>[[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,y])=>plus(o,plus(mul(u,x*r),mul(v,y*r))));
      const A=rim(a),B=rim(b);
      for(let i=0;i<4;i++){const j=(i+1)%4;this.face([A[i],A[j],B[j],B[i]],mat,edge);}
      this.face(A.slice().reverse(),mat,edge);this.face(B,mat,edge);
    }
    pin(c,normal,r=.04){this.tube(c,shift(c,normal,.026),r,r,"pin",8);this.ring(shift(c,normal,.029),normal,r,"ink",.6,.85,10);}
  }
  class Assembly {
    constructor(){this.parts=[];}
    part(name,layer=0){const p=new Part(name,layer);this.parts.push(p);return p;}
  }
  function usb(){
    const model=new Assembly(),plug=model.part("plug"),socket=model.part("socket");
    plug.box([-.9,0,0],[1.42,.70,1.04],"rubber","line");
    plug.box([-.78,.364,0],[1.12,.036,.82],"dark","low");
    // Trident embossed on the boot, including circle, fork and square.
    plug.path([[-1.21,.392,.04],[-.51,.392,.04],[-.63,.392,-.035]],"ink",1.25,.85);
    plug.path([[-.93,.394,.04],[-.78,.394,.23],[-.63,.394,.23]],"ink",1.05,.85);
    plug.path([[-1.04,.394,.04],[-.92,.394,-.15],[-.77,.394,-.15]],"ink",1.05,.85);
    plug.ring([-1.25,.395,.04],Y,.048,"ink",.9,.95,12);
    plug.tube([-1.64,0,0],[-2.12,0,0],.30,.17,"rubber",16);
    for(let i=0;i<5;i++)plug.ring([-1.66-i*.09,0,0],X,.29-i*.024,"line",1,.95,22);
    const cable=[[-2.1,0,0],[-2.32,.03,.01],[-2.59,.10,.09],[-2.78,.16,.23],[-2.98,.21,.41],[-3.14,.21,.53]];
    for(let i=1;i<cable.length;i++)plug.tube(cable[i-1],cable[i],.14,.14,"rubber",10);
    // USB-A shell has a real opening and a separate contact tongue.
    plug.box([.22,.248,0],[.95,.045,.93],"shell","light");plug.box([.22,-.248,0],[.95,.045,.93],"shell","line");
    for(const z of [-.45,.45])plug.box([.22,0,z],[.95,.50,.043],"shell","line");
    plug.box([.23,-.11,0],[.86,.12,.81],"dark","low");
    for(const z of [-.28,-.09,.09,.28])plug.box([.29,-.041,z],[.72,.016,.085],"copper","hot");
    for(const z of [-.23,.23])plug.box([.19,.278,z],[.21,.007,.12],"dark","low");
    socket.box([.58,0,0],[.4,.95,1.32],"metal","line");
    socket.box([.365,0,0],[.045,.78,1.08],"dark","ink");
    for(const y of [-.32,.32])socket.box([.16,y,0],[.48,.07,1.02],"shell","line");
    for(const z of [-.48,.48])socket.box([.16,0,z],[.48,.59,.06],"shell","line");
    socket.box([.06,.10,0],[.39,.07,.87],"dark","low");
    for(const z of [-.32,-.11,.11,.32])socket.box([.07,.06,z],[.35,.025,.072],"copper","hot");
    socket.box([1.0,-.5,0],[1.7,.10,1.65],"board","ink");
    for(let i=0;i<8;i++){
      const z=-.65+.18*i;socket.path([[.82,-.438,z*.65],[1.09,-.438,z*.65],[1.24,-.438,z],[1.76,-.438,z]],i%3?"line":"hot",.82,.85);
      socket.pin([1.77,-.43,z],Y,.032);
    }
    for(const x of [.25,1.7])for(const z of [-.70,.70])socket.pin([x,-.424,z],Y,.047);
    return model;
  }

  function audio(){
    const model=new Assembly(),back=model.part("basket"),coil=model.part("coil"),cone=model.part("cone"),wave=model.part("acoustic");
    // Loudspeaker magnet, back plate, open-window basket and riveted flange.
    back.tube([0,0,-1.03],[0,0,-.88],.68,.74,"shell",36);
    back.tube([0,0,-.88],[0,0,-.52],.72,.72,"rubber",36);
    back.tube([0,0,-.54],[0,0,-.45],.79,.78,"metal",36);
    for(let k=0;k<5;k++)back.ring([0,0,-.86+k*.078],Z,.723,"low",.75,.9,40);
    for(let i=0;i<8;i++){
      const a=i*TAU/8, b=a+.20;
      const p=(r,t,z)=>[r*Math.cos(t),r*Math.sin(t),z];
      back.face([p(.55,a,-.47),p(.69,b,-.47),p(1.25,b+.04,.18),p(1.26,a-.06,.18)],"metal","line");
      back.beam(p(.67,a,-.45),p(1.27,a,.20),.035,"shell","line");
      back.pin(p(1.28,a+.12,.23),Z,.055);
    }
    back.ring([0,0,.205],Z,1.29,"light",2,.93,64);
    back.ring([0,0,.16],Z,1.33,"line",1.4,.95,64);
    back.box([.64,-.43,-.62],[.47,.4,.11],"dark","line");
    for(const x of [.52,.77])back.box([x,-.44,-.72],[.10,.26,.05],"copper","hot");
    coil.tube([0,0,-.37],[0,0,.035],.33,.33,"copper",32);
    for(let i=0;i<12;i++)coil.ring([0,0,-.37+i*.033],Z,.343,"hot",.85,.8,30);
    for(const [z,r] of [[.04,.44],[.048,.50],[.055,.56],[.045,.62],[.034,.67]])coil.ring([0,0,z],Z,r,"hot",1,.67,36);
    const contour=[[.03,-.06],[.28,.17],[.36,.09],[.52,.12],[.82,.28],[1.04,.44],[1.10,.48],[1.16,.51],[1.23,.47],[1.27,.41]];
    for(let i=1;i<contour.length;i++){const [ar,az]=contour[i-1],[br,bz]=contour[i];cone.tube([0,0,az],[0,0,bz],ar,br,i<3?"shell":i>=7?"rubber":"diaphragm",48,false);}
    for(const i of [1,2,4,5,6,8,9])cone.ring([0,0,contour[i][1]+.012],Z,contour[i][0],i===2?"hot":"line",i===9?1.5:.6,.86,48);
    for(let i=0;i<24;i++){
      const a=i*TAU/24;
      cone.path(contour.slice(2,7).map(([r,z])=>[r*Math.cos(a),r*Math.sin(a),z+.014]),"ink",.65,i%2?.25:.50);
    }
    wave.ring([0,0,0],Z,1,"ink",1.5,.75,58);
    wave.ring([0,0,-.11],Z,.94,"hot",.85,.55,42,.15,2.4);
    return model;
  }

  function bluetooth(){
    const model=new Assembly(),board=model.part("radio"),rune=model.part("rune"),peer=model.part("peer"),orbit=model.part("rfOrbit");
    board.box([-.32,-.54,0],[2.74,.10,1.68],"board","ink");
    board.box([-.37,-.405,0],[1.14,.18,1.06],"dark","line");
    board.box([-.37,-.296,0],[.90,.045,.78],"shell","light");
    for(let i=0;i<11;i++)for(const sign of [-1,1]){
      const x=-.85+i*.095;board.box([x,-.46,sign*.59],[.045,.055,.14],"copper");
      board.box([-.37+sign*.63,-.46,-.46+i*.09],[.14,.055,.045],"copper");
    }
    for(let i=0;i<5;i++){
      const z=-.64+i*.28;
      board.path([[-1.50,-.468,z],[-1.28,-.468,z],[-1.11,-.468,z*.68],[-1.00,-.468,z*.68]],"line",.83,.9);
      board.pin([-1.53,-.462,z],Y,.038);
    }
    // Printed inverted-F antenna above a grounded controller package.
    board.path([[.31,-.468,-.58],[.86,-.468,-.58],[.86,-.468,-.34],[.51,-.468,-.34],[.51,-.468,-.10],[.87,-.468,-.10],[.87,-.468,.15],[.50,-.468,.15],[.50,-.468,.44],[.91,-.468,.44]],"hot",2.25,.95);
    for(const x of [-1.54,.91])for(const z of [-.70,.70])board.pin([x,-.465,z],Y,.053);
    const pts=[[-.59,.47,0],[.46,-.36,0],[-.06,-.77,0],[-.06,.90,0],[.47,.43,0],[-.55,-.45,0]];
    for(let i=1;i<pts.length;i++)rune.beam(pts[i-1],pts[i],.067,"ceramic","ink");
    for(const p of [pts[0],pts.at(-1)])rune.pin(p,Z,.061);
    peer.box(O,[.45,.09,.7],"board","ink");peer.box([0,.08,0],[.31,.11,.35],"metal","light");
    for(let j=0;j<4;j++)for(const side of [-1,1])peer.box([side*.195,.02,-.21+j*.13],[.10,.045,.04],"copper");
    for(let i=0;i<3;i++)orbit.ring(O,[.15+i*.19,.92,-.21+i*.20],.91+i*.19,i===1?"hot":"ink",1,.66,24,-1.22,1.5);
    return model;
  }

  function wifi(){
    const model=new Assembly(),foot=model.part("mast"),dish=model.part("dish"),radiation=model.part("radiation");
    foot.box([0,-1.15,-.36],[1.12,.17,.88],"metal","line");
    for(const x of [-.44,.44])for(const z of [-.67,-.05])foot.pin([x,-1.053,z],Y,.052);
    foot.tube([0,-1.07,-.37],[0,-.42,-.37],.16,.13,"shell",15);
    for(let k=0;k<4;k++)foot.ring([0,-.96+k*.10,-.37],Y,.163,"line",.8,.9,24);
    for(const x of [-.24,.24])foot.beam([x,-.81,-.40],[x,-.29,-.10],.068,"shell","line");
    foot.tube([-.34,-.30,-.1],[.34,-.30,-.1],.13,.13,"metal",20);
    const r=1.15,depth=.49,slices=32,bands=6;
    const point=(radius,angle,extra=0)=>[radius*Math.cos(angle),radius*Math.sin(angle),depth*(radius/r)**2+extra];
    for(let j=0;j<bands;j++)for(let i=0;i<slices;i++){
      const a=i*TAU/slices,b=(i+1)*TAU/slices,ra=.07+(r-.07)*j/bands,rb=.07+(r-.07)*(j+1)/bands;
      const inner=point(ra,a),outer=point(rb,a),next=point(rb,b),end=point(ra,b);
      dish.face([inner,outer,next,end],i%8===0?"metal":"diaphragm");
      dish.line(shift(outer,Z,.007),shift(next,Z,.007),"line",.74,.88);
      dish.line(shift(inner,Z,.01),shift(outer,Z,.01),i%4===0?"light":"ink",i%4===0?.9:.56,i%4===0?.85:.46);
    }
    dish.ring([0,0,depth+.02],Z,r,"ink",1.8,.95,64);
    for(let i=0;i<4;i++){const a=TAU*i/4+.35;dish.beam(point(1.04,a,.025),[.035*Math.cos(a),.035*Math.sin(a),.85],.025,"shell","light");}
    dish.tube([0,0,.77],[0,0,.97],.13,.11,"copper",18);
    dish.ring([0,0,.97],Z,.12,"hot",1.15,1,24);
    for(let i=0;i<2;i++)radiation.ring([0,0,i*.13],Z,.70+i*.16,i?"ink":"hot",1,.82,48);
    return model;
  }

  function ethernet(){
    const model=new Assembly(),plug=model.part("networkPlug"),jack=model.part("networkJack"),plate=model.part("networkPlate",-1);
    const cover=model.part("networkCover",1),farLight=model.part("linkLight"),nearLight=model.part("nearLinkLight",1);
    const pinPitch=.092;
    // The clear modular body is cut away along the top to expose all eight contact blades.
    plug.box([-.50,-.21,0],[1.50,.12,.83],"shell","light");
    for(const z of [-.405,.405]){
      plug.box([-.52,.04,z],[1.47,.46,.046],"metal","ink");
      plug.line([-1.25,.275,z],[.23,.275,z],"light",1,.9);
    }
    plug.box([-.54,-.01,0],[1.32,.16,.71],"dark","low");
    for(let i=0;i<8;i++){
      const z=(i-3.5)*pinPitch;
      plug.path([[-1.30,.052,z*.48],[-1.04,.103,z*.6],[-.80,.113,z],[-.26,.113,z] ],i%2?"hot":"ink",1.3,.9);
      plug.box([-.055,.145,z],[.53,.074,.048],"copper","hot");
    }
    // The retaining spring bends back over the ribbed cable boot.
    for(const z of [-.12,.12])plug.beam([-.02,.28,z],[-1.23,.54,z],.025,"shell","light");
    plug.box([-1.24,.54,0],[.20,.045,.31],"shell","ink");
    plug.box([-1.37,-.012,0],[.45,.50,.78],"rubber","line");
    plug.tube([-1.59,-.05,0],[-2.10,-.05,0],.32,.16,"rubber",12);
    for(let i=0;i<5;i++)plug.ring([-1.62-i*.09,-.05,0],X,.31-i*.026,"line",.9,.85,18);
    const cable=[[-2.09,-.05,0],[-2.30,-.08,.01],[-2.52,-.14,.10],[-2.72,-.24,.23]];
    for(let i=1;i<cable.length;i++)plug.tube(cable[i-1],cable[i],.145,.145,"board",12);

    plate.box([.94,-.49,0],[1.93,.10,1.62],"board","ink");
    // The mouth is the x=0 plane in the jack's own coordinates.
    jack.box([.57,-.32,0],[1.14,.13,1.08],"metal","light");
    jack.box([.57,.07,-.54],[1.14,.80,.085],"shell","ink");
    cover.box([.57,.07,.54],[1.14,.80,.085],"shell","ink");
    // Dividing the roof around the clip recess keeps the plug and jack silhouettes legible.
    for(const z of [-.385,.385])cover.box([.57,.445,z],[1.14,.09,.32],"shell","line");
    cover.box([.84,.51,0],[.66,.085,.48],"metal","line");
    jack.box([1.08,.08,0],[.14,.72,.98],"dark","low");
    for(let i=0;i<8;i++){
      const z=(i-3.5)*pinPitch;
      jack.path([[.99,.34,z],[.76,.34,z],[.45,.227,z],[.35,.227,z]],"hot",.85,.9);
      jack.path([[1.23,-.429,z],[1.38,-.429,z],[1.50,-.429,z*1.38],[1.80,-.429,z*1.38]],"ink",.78,.8);
    }
    for(const z of [-.656,.656]){
      const housing=z>0?cover:jack,light=z>0?nearLight:farLight;
      housing.box([.18,-.02,z],[.34,.26,.16],"rubber","low");
      housing.box([.001,-.015,z],[.018,.105,.10],"dark","line");
      light.box([-.012,-.015,z],[.025,.098,.091],z>0?"copper":"ceramic",z>0?"hot":"ink");
    }
    for(const x of [.1,1.78])for(const z of [-.71,.71])jack.pin([x,-.428,z],Y,.049);
    return model;
  }

  function charger(){
    const model=new Assembly(),lead=model.part("dcLead"),board=model.part("powerBoard"),plate=model.part("powerPlate",-1);
    const mains=model.part("mainsPath"),battery=model.part("batteryPath");
    // A coaxial DC connector with a hollow tip and two exposed conductive sleeves.
    const axisZ=-.50,centerY=.10;
    lead.tube([-1.86,centerY,axisZ],[-1.04,centerY,axisZ],.24,.285,"rubber",20);
    for(let i=0;i<6;i++)lead.ring([-1.82+i*.095,centerY,axisZ],X,.251+i*.006,"line",.9,.9,24);
    lead.tube([-1.06,centerY,axisZ],[-.87,centerY,axisZ],.29,.19,"dark",18);
    lead.tube([-.87,centerY,axisZ],[-.21,centerY,axisZ],.142,.142,"shell",20,false);
    for(const [x,r] of [[-.79,.144],[-.33,.145],[-.22,.145]])lead.ring([x,centerY,axisZ],X,r,"light",.9,.95,24);
    lead.tube([-.235,centerY,axisZ],[-.19,centerY,axisZ],.143,.143,"copper",20,false);
    lead.ring([-.185,centerY,axisZ],X,.103,"hot",1,.98,22);
    const cord=[[-1.85,centerY,axisZ],[-2.06,.075,-.47],[-2.25,.005,-.38],[-2.4,-.035,-.21]];
    for(let i=1;i<cord.length;i++)lead.tube(cord[i-1],cord[i],.118,.118,"rubber",14);

    plate.box([.62,-.31,0],[2.76,.11,1.94],"board","ink");
    for(const x of [-.63,1.85])for(const z of [-.82,.82])board.pin([x,-.242,z],Y,.062);
    board.box([-.44,-.025,axisZ],[.50,.44,.54],"dark","line");
    board.tube([-.70,centerY,axisZ],[-.36,centerY,axisZ],.25,.25,"metal",22,false);
    board.ring([-.708,centerY,axisZ],X,.24,"light",1.4,1,26);
    board.ring([-.711,centerY,axisZ],X,.178,"ink",1,.75,24);
    board.tube([-.60,centerY,axisZ],[-.41,centerY,axisZ],.039,.046,"copper",12);
    // Three pouch cells, folded seams, bus bars and a power-management package.
    for(let i=0;i<3;i++){
      const x=-.30+i*.62;
      board.box([x,-.072,.38],[.575,.27,.70],"shell","line");
      board.box([x,.073,.38],[.48,.025,.58],"diaphragm","light");
      for(const z of [.14,.62])board.box([x,.096,z],[.39,.018,.044],"metal","low");
      board.line([x-.15,.091,.27],[x-.03,.091,.27],"light",.9,1);
      board.line([x-.09,.091,.21],[x-.09,.091,.33],"light",.9,1);
      board.line([x+.05,.091,.49],[x+.17,.091,.49],"line",.9,1);
      board.box([x,-.075,-.035],[.10,.06,.15],"copper","hot");
      board.box([x,-.16,.765],[.09,.055,.12],"copper","line");
    }
    board.box([.32,-.084,-.118],[1.37,.032,.052],"copper","hot");
    board.box([1.56,-.13,-.33],[.49,.18,.56],"dark","line");
    board.box([1.56,-.022,-.33],[.34,.033,.37],"metal","ink");
    for(let i=0;i<5;i++)for(const z of [-.655,-.008])
      board.box([1.38+i*.09,-.18,z],[.042,.057,.11],"copper","line");
    for(const [part,points,color] of [
      [mains,[[-.24,-.244,-.50],[.23,-.244,-.50],[.47,-.244,-.75],[1.09,-.244,-.75],[1.36,-.244,-.50]],"ink"],
      [battery,[[-.30,-.240,.79],[-.22,-.240,.87],[1.31,-.240,.87],[1.64,-.240,.54],[1.64,-.240,-.07]],"hot"]
    ]){
      board.path(points,"line",1,.85);
      part.path(points.map(p=>shift(p,Y,.014)),color,2.7,1);
      for(const p of [points[0],points.at(-1)])part.ring(shift(p,Y,.016),Y,.061,color,1.4,.95,14);
    }
    mains.box([1.57,.008,-.45],[.21,.023,.055],"ceramic","ink");
    battery.box([1.57,.008,-.23],[.21,.023,.055],"copper","hot");
    return model;
  }

  const builders={usb,audio,bluetooth,wifi,ethernet,charger};
  const families={usb:"USB peripheral",audio:"Audio device",bluetooth:"Bluetooth radio",wifi:"Wi-Fi network",ethernet:"Ethernet link",charger:"Laptop charger"};
  const examples={usb:"USB peripheral",audio:"Playback endpoint",bluetooth:"Bluetooth accessory",wifi:"Wireless network",ethernet:"Ethernet adapter",charger:"AC adapter"};
  const geometry=new Map();
  const opt={motion:true,paused:false,enabled:true,fps:24};
  const media=window.matchMedia("(prefers-reduced-motion: reduce)");
  const pending=[], ids=new Set(), idOrder=[];
  let current=null, nodes=null, ctx=null, timer=0, animation=0;
  const RGB = (s,fallback) => {
    const h=String(s||"").trim().replace(/^#/,"");
    if(!/^[0-9a-f]{6}$/i.test(h))return fallback;
    return [0,2,4].map(i=>parseInt(h.slice(i,i+2),16));
  };
  const blend = (a,b,t) => a.map((n,i)=>Math.round(range(n,b[i],t)));
  const css = v => "rgb("+v.join(",")+")";
  function palette(){
    const style=getComputedStyle(document.documentElement);
    const read=(key,fallback)=>RGB(style.getPropertyValue(key),fallback);
    const ink=read("--arc-mint",[168,243,192]),hot=read("--arc-amber",[255,186,118]),base=read("--base",[10,16,15]);
    const gray=blend(ink,[213,231,224],.65);
    const palettes={
      metal:[blend(base,gray,.09),blend(base,gray,.46)],shell:[blend(base,gray,.18),blend(base,gray,.70)],
      dark:[blend(base,ink,.02),blend(base,ink,.14)],rubber:[blend(base,gray,.04),blend(base,gray,.23)],
      board:[blend(base,ink,.06),blend(base,ink,.28)],copper:[blend(base,hot,.30),blend(base,hot,.81)],
      ceramic:[blend(base,ink,.26),blend(ink,[238,249,242],.5)],pin:[blend(base,gray,.27),gray],
      diaphragm:[blend(base,ink,.075),blend(base,ink,.36)]
    };
    const tones={};
    for(const [key,[shadow,bright]] of Object.entries(palettes))tones[key]=Array.from({length:32},(_,i)=>css(blend(shadow,bright,i/31)));
    return {tones,ink:css(ink),hot:css(hot),line:css(blend(base,ink,.50)),low:css(blend(base,ink,.27)),light:css(gray),base:css(base)};
  }
  function basis(yaw,pitch,roll){
    const y=Math.cos(yaw),a=Math.sin(yaw),x=Math.cos(pitch),b=Math.sin(pitch),z=Math.cos(roll),c=Math.sin(roll);
    // Rz * Ry * Rx, represented as three row vectors.
    return [[z*y,z*a*b-c*x,z*a*x+c*b],[c*y,c*a*b+z*x,c*a*x-z*b],[-a,y*b,y*x]];
  }
  function orientation(x,y,z,ay=0,ax=0,az=0,scale=1,alpha=1){return {t:[x,y,z],r:basis(ay,ax,az),s:scale,a:alpha};}
  function pose(name,t,action){
    const detach=action==="disconnected",travel=ease((t-.07)/.55);
    const open=detach?travel:1-travel;
    const spin=t*TAU;
    switch(name){
      case "plug":return orientation(.07-.90*open,.06+.13*open,.04+.11*open, .08*open,-.04*open,.06*open);
      case "socket":return orientation(.52+.51*open,-.02,0,-.035*open);
      case "basket":return orientation(0,0,-.57-.35*open);
      case "coil":return orientation(0,0,-.10+.03*open);
      case "cone":return orientation(0,0,.28+.89*open+.045*Math.sin(11*spin)*(1-t));
      case "acoustic":{
        const wave=detach?1-t:(t*2.6%1);
        return orientation(0,0,1.17+.95*wave,0,0,0,.83+.65*wave, .65*Math.sin(wave*Math.PI));
      }
      case "radio":return orientation(-.20,-.12,0,-.15,0);
      case "rune":return orientation(-.49,.59+.32*open,-.01,-.18+open*.22,0,-open*.12,.86);
      case "peer":return orientation(1.18+.66*open,.11+.24*open,.08, .23-open*.34,0,open*.21);
      case "rfOrbit":return orientation(.34,.1,0,.35+.37*t,.36+.2*t,0,1+.15*open,.62+.22*Math.sin(Math.PI*t));
      case "mast":return orientation(0,-.1,0);
      case "dish":return orientation(0,.03+.38*open,-.14,-.14+open*.31,-.44-open*.27,.05);
      case "radiation":{
        const pulse=(t*2.4)%1;
        return orientation(-.14,.52+pulse*.52,1+pulse*.85,-.18,-.45,0,.52+.55*pulse,detach?.64*(1-t):.7*Math.sin(pulse*Math.PI));
      }
      case "networkPlug":return orientation(.46-1.15*open,.045,0);
      case "networkPlate":case "networkJack":case "networkCover":return orientation(.22+.31*open,0,0);
      case "linkLight":case "nearLinkLight":return orientation(.22+.31*open,0,0,0,0,0,1,1-ease(open/.28));
      case "dcLead":return orientation(-.17-.96*open,.12*open,.06*open,.055*open,0,.075*open);
      case "mainsPath":case "batteryPath":{
        const external=1-ease((open-.12)/.28);
        return orientation(0,0,0,0,0,0,1,name==="mainsPath"?external:1-external);
      }
    }
    return orientation(0,0,0);
  }
  function camera(kind,t,w,h){
    const orbit=ease(t);
    const settings={
      usb:[.50,.36,.16,6.10,2.73,.14,-.06],
      audio:[.76,.18,-.14,4.32,3.38,.02,.00],
      bluetooth:[.32,.28,-.065,5.06,3.21,.02,-.17],
      wifi:[.51,.17,-.055,3.97,3.53,.04,-.05],
      ethernet:[.61,.45,.09,5.88,2.63,.15,-.09],
      charger:[.42,.68,.10,5.70,2.73,.14,-.09]
    };
    const [yaw,elevation,bank,spanW,spanH,offsetX,offsetY]=settings[kind];
    const az=yaw+.26*(orbit-.45),ca=Math.cos(az),sa=Math.sin(az),ce=Math.cos(elevation),se=Math.sin(elevation);
    const c=Math.cos(bank),s=Math.sin(bank);
    const right=[ca,0,sa],up=[sa*se,ce,-ca*se],front=[-sa*ce,se,ca*ce];
    const xaxis=plus(mul(right,c),mul(up,-s)),yaxis=plus(mul(right,s),mul(up,c));
    return {xaxis,yaxis,front,ox:w*.50+(offsetX*w*.12),oy:h*.50+(offsetY*h*.24),
      scale:Math.min(w/spanW,h/spanH)*(.95+.05*ease(t/.23))};
  }
  function project(v,cam) {
    const z=dot(v,cam.front),lens=9.5/(9.5-z);
    return [cam.ox+dot(v,cam.xaxis)*cam.scale*lens,cam.oy-dot(v,cam.yaxis)*cam.scale*lens,z];
  }
  function queueFace(commands,vertices,primitive,layer,tone,alpha,clipped=false) {
    let depth=0;
    for(const v of vertices)depth+=v[2];
    commands.push({vertices,primitive,order:depth/vertices.length+(primitive.n?0:.012)+10*layer,tone,a:alpha,clipped});
  }
  // A face crossing the RJ45 mouth has an exposed half and a half behind the housing.
  // Sort them separately so the long side of the plug cannot paint over the jack wall.
  function queuePlug(commands,part,primitive,projected,offset,mouth,cam,tone){
    const ids=primitive.ids;
    const outside=ids.some(id=>part.points[id][0]<mouth);
    const inside=ids.some(id=>part.points[id][0]>mouth);
    if(!outside || !inside){
      queueFace(commands,ids.map(id=>projected[id]),primitive,inside?0:2,tone,1);
      return;
    }
    const exposed=[],inserted=[];
    for(let i=0;i<ids.length;i++){
      const id=ids[i],p=part.points[id],side=p[0]-mouth;
      const v=projected[id];
      if(side===0)v[3]=true;
      if(side<=0)exposed.push(v);
      if(side>=0)inserted.push(v);
      if(!primitive.n && i===ids.length-1)break;
      const q=part.points[ids[(i+1)%ids.length]];
      if(side*(q[0]-mouth)>=0)continue;
      const f=-side/(q[0]-p[0]);
      const hit=project(plus([mouth,range(p[1],q[1],f),range(p[2],q[2],f)],offset),cam);
      hit[3]=true; // The cut is not an edge of the physical plug.
      exposed.push(hit);inserted.push(hit);
    }
    queueFace(commands,inserted,primitive,0,tone,1,true);
    queueFace(commands,exposed,primitive,2,tone,1,true);
  }
  function stroke(g,a,b,color,alpha,width){
    g.globalAlpha=alpha;g.strokeStyle=color;g.lineWidth=width;g.beginPath();g.moveTo(a[0],a[1]);g.lineTo(b[0],b[1]);g.stroke();
  }
  function staging(g,w,h,kind,cam,color,t) {
    // Projection grid and orbital calibration ticks sit beneath the CAD object.
    g.save();g.beginPath();g.rect(0,0,w,h);g.clip();
    const y=kind==="usb"?-.78:-1.38;
    for(let i=-6;i<=6;i++){
      const v=i*.45;
      stroke(g,project([-2.85,y,v],cam),project([2.85,y,v],cam),color.low,.26,.6);
      stroke(g,project([v,y,-2.65],cam),project([v,y,2.25],cam),color.low,.26,.6);
    }
    const ringPoint=(r,angle)=>project([r*Math.cos(angle),y,r*.68*Math.sin(angle)],cam);
    let prev=ringPoint(2.38,0);
    for(let i=1;i<=96;i++){const theta=TAU*i/96,p=ringPoint(2.38,theta);
      if(i%8!==0)stroke(g,prev,p,color.ink,.27,.72);
      if(i%3===0)stroke(g,p,ringPoint(i%12===0?2.53:2.45,theta),i%12===0?color.hot:color.line,.74,.86);
      prev=p;
    }
    // A moving azimuth reference rotates in the same 3D plane as the floor.
    stroke(g,ringPoint(2.03,t*TAU+.72),ringPoint(2.48,t*TAU+.72),color.hot,.9,1.45);
    g.restore();
  }
  function drawAssembly(g,w,h,state,t,still){
    const {kind,action}=state.event,colors=state.colors;
    if(!geometry.has(kind))geometry.set(kind,builders[kind]());
    const model=geometry.get(kind),cam=camera(kind,t,w,h),commands=[];
    g.clearRect(0,0,w,h);staging(g,w,h,kind,cam,colors,t);
    const source=unit([-.48,.83,.62]);
    for(const part of model.parts){
      const {t:offset,r,s,a}=pose(part.name,t,action);
      if(a<.005)continue;
      const projected=part.points.map(p=>project([s*dot(p,r[0])+offset[0],s*dot(p,r[1])+offset[1],s*dot(p,r[2])+offset[2]],cam));
      const lamp=[0,1,2].map(i=>r[0][i]*source[0]+r[1][i]*source[1]+r[2][i]*source[2]);
      const plugMouth=part.name==="networkPlug"?pose("networkJack",t,action).t[0]-offset[0]:null;
      for(const primitive of part.primitives){
        const tone=primitive.n?Math.round(31*(.12+.88*Math.abs(dot(primitive.n,lamp)))):0;
        if(plugMouth!==null)queuePlug(commands,part,primitive,projected,offset,plugMouth,cam,tone);
        else queueFace(commands,primitive.ids.map(i=>projected[i]),primitive,part.layer,tone,a);
      }
    }
    commands.sort((a,b)=>a.order-b.order);
    const hair=cap(h/230,.65,1.35);
    g.lineJoin="round";g.lineCap="round";
    for(const {vertices:v,primitive:p,tone,a,clipped} of commands){
      g.globalAlpha=a*p.alpha;g.beginPath();g.moveTo(v[0][0],v[0][1]);
      for(let i=1;i<v.length;i++)g.lineTo(v[i][0],v[i][1]);
      if(p.n){g.closePath();g.fillStyle=colors.tones[p.mat][tone];g.fill();}
      if(p.edge){
        if(p.n && clipped){
          g.beginPath();
          for(let i=0;i<v.length;i++){
            const a=v[i],b=v[(i+1)%v.length];
            if(a[3]&&b[3])continue;
            g.moveTo(a[0],a[1]);g.lineTo(b[0],b[1]);
          }
        }
        g.strokeStyle=colors[p.edge];g.lineWidth=p.width*hair;g.stroke();
      }
    }
    g.globalAlpha=1;
    if(!still && t<.27){
      const x=w*(.02+.96*ease(t/.27));
      const glow=g.createLinearGradient(x-10,0,x+1,0);
      glow.addColorStop(0,"transparent");glow.addColorStop(1,colors.ink);
      g.fillStyle=glow;g.globalAlpha=.14*Math.sin(t/.27*Math.PI);g.fillRect(x-10,8,11,h-16);g.globalAlpha=1;
    }
  }
  function el(tag,cls){const n=document.createElement(tag);if(cls)n.className=cls;return n;}
  function mount(){
    if(nodes)return;
    const root=el("div","arc-device-fx"),shell=el("div","arc-fx-shell"),head=el("div","arc-fx-head"),flag=el("span"),at=el("time");
    const copy=el("div","arc-fx-copy"),family=el("span","arc-fx-family"),action=el("strong","arc-fx-action"),name=el("span","arc-fx-name");
    const supply=el("span","arc-fx-supply");
    const canvas=el("canvas","arc-fx-art"),track=el("div","arc-fx-track"),bar=el("i");
    root.hidden=true;root.setAttribute("role","status");root.setAttribute("aria-live","polite");canvas.setAttribute("aria-hidden","true");
    head.append(flag,at);copy.append(family,action,name,supply);track.append(bar);shell.append(head,canvas,copy,track);root.append(shell);document.body.append(root);
    ctx=canvas.getContext("2d");nodes={root,shell,flag,at,family,action,name,supply,canvas,bar};
  }
  const reduced=()=>media.matches||!opt.motion;
  function blocked(preview){
    if(document.querySelector(".arc-boot,.arc-welcome"))return true;
    return !preview && !!document.querySelector("#settings:not([hidden]),.arc-entry:not([hidden])");
  }
  const nowClock=ms=>new Date(ms).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:false});
  function begin(event){
    mount();
    const {root,flag,at,family,action,name,supply}=nodes;
    root.dataset.action=event.action;root.dataset.kind=event.kind;
    flag.textContent=event.preview?"Hardware event preview":"Hardware event";
    at.textContent=nowClock(event.when);
    family.textContent=families[event.kind];
    action.textContent=event.action==="selected"?"Route selected":event.action==="disconnected"?"Disconnected":"Connected";
    name.textContent=event.name||examples[event.kind];
    supply.hidden=event.kind!=="charger";
    supply.textContent=supply.hidden?"":event.action==="disconnected"?"Switched to battery power":"Switched to AC power";
    current={event,colors:palette(),elapsed:0,prev:performance.now(),drawAt:-1000,painted:false};
    root.hidden=false;tick(current.prev);
  }
  function cancelTimers(){clearTimeout(timer);timer=0;cancelAnimationFrame(animation);animation=0;}
  function schedule(delay=0){
    if(timer||animation||!pending.length||current||opt.paused||document.hidden)return;
    timer=setTimeout(()=>{
      timer=0;
      while(pending.length&&Date.now()-pending[0].queuedAt>35000)pending.shift();
      if(!pending.length||opt.paused||document.hidden)return;
      if(blocked(pending[0].preview)){schedule(300);return;}
      begin(pending.shift());
    },delay);
  }
  function end(){current=null;nodes.root.hidden=true;nodes.shell.style.opacity="";schedule(180);}
  function tick(now){
    animation=0;const s=current;if(!s||opt.paused||document.hidden)return;
    if(blocked(s.event.preview)){nodes.root.hidden=true;s.prev=now;timer=setTimeout(()=>{timer=0;if(current){current.prev=performance.now();tick(current.prev);}},300);return;}
    nodes.root.hidden=false;
    const still=reduced(),duration=still?1750:3750;
    s.elapsed+=Math.max(0,now-s.prev);s.prev=now;
    if(s.elapsed>=duration){end();return;}
    const progress=s.elapsed/duration,dt=1000/Math.min(opt.fps,30);
    if(now-s.drawAt>=dt-.3){
      s.drawAt=now;
      const shell=nodes.shell,canvas=nodes.canvas;
      const w=Math.max(1,canvas.clientWidth),h=Math.max(1,canvas.clientHeight),dpr=Math.min(1.7,window.devicePixelRatio||1);
      const pw=Math.round(w*dpr),ph=Math.round(h*dpr),changed=canvas.width!==pw||canvas.height!==ph;
      if(changed){canvas.width=pw;canvas.height=ph;}
      if(ctx&&(!still||!s.painted||changed)){
        // The mechanical movement ends at 3.29 s on this clock.
        ctx.setTransform(pw/w,0,0,ph/h,0,0);drawAssembly(ctx,w,h,s,still?.64:s.elapsed/5300,still);s.painted=true;
      }
      const inOut=still?1:Math.min(ease(s.elapsed/345),ease((duration-s.elapsed)/310));
      shell.style.opacity=String(inOut);
      shell.style.transform=still?"none":"perspective(1200px) translateY("+((1-inOut)*18).toFixed(2)+"px) rotateX("+((1-inOut)*-8).toFixed(1)+"deg)";
      nodes.bar.style.transform="scaleX("+(1-progress).toFixed(3)+")";
    }
    // Wake near the selected FPS instead of running a 165 Hz idle rAF loop.
    const delay=still?Math.max(80,dt-6):Math.max(0,dt-(performance.now()-s.drawAt)-5);
    timer=setTimeout(()=>{timer=0;animation=requestAnimationFrame(tick);},delay);
  }
  function enqueue(candidate,preview=false){
    if(!preview&&!opt.enabled)return false;
    const kind=String(candidate?.kind||"").toLowerCase(),action=String(candidate?.action||"").toLowerCase();
    if(!Object.hasOwn(builders,kind)||!["connected","disconnected","selected"].includes(action)||(action==="selected"&&kind!=="audio"))return false;
    const uid=candidate.id==null?"":String(candidate.id);
    if(uid&&!preview){
      if(ids.has(uid))return false;ids.add(uid);idOrder.push(uid);
      if(idOrder.length>128)ids.delete(idOrder.shift());
    }
    const queuedAt=Date.now(),parsed=typeof candidate.timestamp==="number"?candidate.timestamp:Date.parse(candidate.timestamp);
    const event={kind,action,name:String(candidate.name||examples[kind]).trim().slice(0,120),preview,queuedAt,when:Number.isFinite(parsed)?parsed:queuedAt};
    const last=pending.at(-1)||current?.event;
    if(!preview&&last&&!last.preview&&last.kind===kind&&last.action===action&&last.name===event.name&&queuedAt-last.queuedAt<1600)return false;
    if(pending.length>=5)pending.shift();
    if(preview)pending.unshift(event);else pending.push(event);
    schedule();return true;
  }
  function refresh(){
    cancelTimers();
    if(opt.paused||document.hidden){if(current)nodes.root.hidden=true;return;}
    if(current){current.prev=performance.now();current.painted=false;current.colors=palette();tick(current.prev);}
    else schedule();
  }
  function setOptions(values={}){
    if(typeof values.enabled==="boolean" && opt.enabled!==values.enabled){
      opt.enabled=values.enabled;
      if(!opt.enabled){
        for(let i=pending.length-1;i>=0;i--)if(!pending[i].preview)pending.splice(i,1);
        if(current&&!current.event.preview){cancelTimers();current=null;nodes.root.hidden=true;}
      }
    }
    if(typeof values.motion==="boolean")opt.motion=values.motion;
    if(typeof values.paused==="boolean")opt.paused=values.paused;
    if(Number.isFinite(values.fps))opt.fps=cap(values.fps,1,120);
    refresh();
  }
  window.ArcDeviceFX=Object.freeze({push: value=>enqueue(value),preview:(kind="usb",action="connected")=>enqueue({kind,action,name:examples[kind]},true),setOptions});
  document.addEventListener("visibilitychange",refresh);
  if(media.addEventListener)media.addEventListener("change",refresh);
  else if(media.addListener)media.addListener(refresh);
})();

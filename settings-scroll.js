(() => {
  "use strict";
  const panel=document.getElementById("settings"), body=document.getElementById("settings-scroll");
  const pager=panel.querySelector(".settings-pager"), up=document.getElementById("settings-up"), down=document.getElementById("settings-down");
  const page=()=>Math.max(32,Math.round(body.clientHeight*.82));
  const inEngine=typeof window.wallpaperRegisterAudioListener==="function";
  let open=false, session=null, browserWheel=false;

  function update(){
    if(!open)return;
    const available=body.clientHeight+pager.offsetHeight;
    // An open pager reduces the viewport. Compare with the full height to avoid a layout loop.
    pager.hidden=body.scrollHeight<=available+1;
    up.setAttribute("aria-disabled",String(body.scrollTop<=1));
    down.setAttribute("aria-disabled",String(body.scrollHeight-body.clientHeight-body.scrollTop<=1));
  }
  function move(amount){body.scrollTop+=amount;update();}
  up.onclick=()=>move(-page());
  down.onclick=()=>move(page());
  body.addEventListener("scroll",update,{passive:true});
  const resize=new ResizeObserver(update);
  resize.observe(body);resize.observe(body.firstElementChild);
  panel.addEventListener("keydown",event=>{
    if(event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
       event.target.closest("input,textarea,select,[contenteditable=true]"))return;
    const amount={PageDown:page(),PageUp:-page(),Home:-body.scrollHeight,End:body.scrollHeight}[event.key];
    if(amount!==undefined){event.preventDefault();move(amount);}
  });

  const regions=".detail-pad,.volumes,.xr-body,.peak-list,.rec-brief-body,.sample-values,#daily-cards";
  const scrollable=el=>el && el.clientHeight>0 && el.scrollHeight>el.clientHeight+1 && /^(auto|scroll)$/.test(getComputedStyle(el).overflowY);
  for(const el of document.querySelectorAll(regions)){
    const heading=el.closest(".panel")?.querySelector(".panel-heading");
    if(!heading)continue;
    el.classList.add("panel-scroller");el.tabIndex=0;
    const name=heading.querySelector("h2").textContent, controls=document.createElement("span");
    controls.className="panel-scroll-buttons";controls.hidden=true;
    for(const [sign,arrow,label] of [[-1,"\u2191","up"],[1,"\u2193","down"]]){
      const button=document.createElement("button");button.type="button";button.textContent=arrow;
      button.setAttribute("aria-label","Scroll "+name+" "+label);button.title=button.getAttribute("aria-label");
      button.onclick=()=>el.scrollBy(0,sign*Math.max(32,el.clientHeight*.8));controls.append(button);
    }
    heading.append(controls);
    const refresh=()=>{controls.hidden=!scrollable(el);};
    new ResizeObserver(refresh).observe(el);
    new MutationObserver(refresh).observe(el,{childList:true,subtree:true,characterData:true});
  }
  let target=null;
  function pick(node){
    if(!(node instanceof Element))return null;
    if(open)return body.contains(node)&&!pager.hidden?body:null;
    const inner=node.closest(regions) || node.closest(".panel-heading")?.parentElement.querySelector(regions);
    if(scrollable(inner))return inner;
    const outer=node.closest(".page");return scrollable(outer)?outer:null;
  }
  function scrollPanel(el,delta){
    const before=el.scrollTop;
    el.scrollTop+=delta;
    const outer=el.parentElement.closest(".page");
    if(el.scrollTop===before && scrollable(outer))outer.scrollTop+=delta;
  }
  function focusWheel(next){
    if(target===next)return;
    stopWheel();browserWheel=false;target=next;
    if(target)startWheel(target);
  }
  function stopWheel(){
    if(session){session.abort();session=null;}
  }
  // Some desktop hosts forward clicks but omit wheel events. Ask the local companion
  // only while the pointer is over this open scroller. Native browser wheel takes priority.
  async function startWheel(scroller){
    if(!inEngine || document.hidden || browserWheel || session)return;
    const owner=new AbortController();session=owner;
    const ticket=Array.from(crypto.getRandomValues(new Uint8Array(12)),n=>n.toString(16).padStart(2,"0")).join("");
    try{
      while(!owner.signal.aborted && scrollable(scroller)){
        const r=scroller.getBoundingClientRect();
        const bounds=[r.left/innerWidth,r.top/innerHeight,r.right/innerWidth,r.bottom/innerHeight]
          .map(n=>Math.max(0,Math.min(10000,Math.round(n*10000)))).join(",");
        const reply=await fetch("http://127.0.0.1:47831/input/wheel/"+ticket+"/"+bounds,{
          method:"POST",headers:{"X-Arc-Input":"1"},cache:"no-store",credentials:"omit",signal:owner.signal
        });
        if(!reply.ok)break;
        const {delta,lines}=await reply.json();
        if(delta && !owner.signal.aborted){
          // Wait one frame for a forwarded DOM wheel event to cancel the fallback.
          await new Promise(resolve=>setTimeout(resolve,36));
          if(!owner.signal.aborted)scrollPanel(scroller,-delta/120*(lines<0?scroller.clientHeight*.82:lines*18));
        }
        await new Promise(resolve=>setTimeout(resolve,85));
      }
    }catch(_){/* The panel also has a draggable scrollbar and page buttons. */}
    finally{if(session===owner)session=null;}
  }
  document.addEventListener("wheel",event=>{
    const el=pick(event.target);
    if(!el || !event.deltaY || event.ctrlKey || event.metaKey)return;
    focusWheel(el);browserWheel=true;stopWheel();
    if(event.cancelable){
      event.preventDefault();
      scrollPanel(el,event.deltaY*(event.deltaMode===1?18:event.deltaMode===2?el.clientHeight:1));
    }
  },{passive:false});
  document.addEventListener("mouseover",event=>focusWheel(pick(event.target)));
  document.addEventListener("mouseout",event=>{if(!event.relatedTarget)focusWheel(null);});
  document.addEventListener("visibilitychange",()=>{if(document.hidden)focusWheel(null);});
  window.addEventListener("pagehide",()=>focusWheel(null));
  window.ArcSettingsScroll={setOpen(value){
    open=value;focusWheel(null);
    if(open){update();if(body.matches(":hover"))focusWheel(body);}
  }};
})();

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

  function stopWheel(){
    if(session){session.abort();session=null;}
  }
  // Some desktop hosts forward clicks but omit wheel events. Ask the local companion
  // only while the pointer is over this open scroller. Native browser wheel takes priority.
  async function startWheel(){
    if(!open || !inEngine || document.hidden || browserWheel || session || pager.hidden)return;
    const owner=new AbortController();session=owner;
    const ticket=Array.from(crypto.getRandomValues(new Uint8Array(12)),n=>n.toString(16).padStart(2,"0")).join("");
    try{
      while(!owner.signal.aborted){
        const r=body.getBoundingClientRect();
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
          if(!owner.signal.aborted)move(-delta/120*(lines<0?page():lines*18));
        }
        await new Promise(resolve=>setTimeout(resolve,85));
      }
    }catch(_){/* The panel also has a draggable scrollbar and page buttons. */}
    finally{if(session===owner)session=null;}
  }
  body.addEventListener("wheel",event=>{
    if(!event.deltaY || event.ctrlKey || event.metaKey || pager.hidden)return;
    browserWheel=true;stopWheel();
    if(event.cancelable){
      event.preventDefault();
      const unit=event.deltaMode===1?18:event.deltaMode===2?body.clientHeight:1;
      move(event.deltaY*unit);
    }
  },{passive:false});
  body.addEventListener("mouseenter",startWheel);
  body.addEventListener("mouseleave",()=>{browserWheel=false;stopWheel();});
  document.addEventListener("visibilitychange",()=>{if(document.hidden)stopWheel();else if(body.matches(":hover"))startWheel();});
  window.addEventListener("pagehide",stopWheel);
  window.ArcSettingsScroll={setOpen(value){
    open=value;browserWheel=false;stopWheel();
    if(open){update();if(body.matches(":hover"))startWheel();}
  }};
})();

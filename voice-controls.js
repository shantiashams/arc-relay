(() => {
  "use strict";
  const el=id=>document.getElementById(id);
  let settings, list=null, change;
  function draw(){
    if(!settings)return;
    const enabled=settings.spokenwelcome;
    el("set-spokenwelcome").checked=enabled;
    document.querySelector(".voice-choices").hidden=!enabled;
    el("set-speechrate").value=settings.speechrate;
    el("set-speechvolume").value=settings.speechvolume;
    el("voice-speed").textContent=settings.speechrate===0?"Normal":(settings.speechrate>0?"+":"")+settings.speechrate;
    el("voice-level").textContent=settings.speechvolume+"%";
    const preferred=list&&window.ArcVoice.choose(list,settings.briefingvoice);
    const automatic=settings.briefingvoice==="auto";
    el("voice-choice").textContent=automatic?"Automatic":settings.briefingvoice;
    let source="Finding local voices…";
    if(list){
      if(!preferred)source="Captions only · no local voice";
      else if(!automatic&&preferred.id!==settings.briefingvoice)source="Using "+preferred.name;
      else source=automatic?preferred.name:(preferred.id==="Kokoro Fable"?"Offline neural voice":list.source==="windows"?"Windows voice":"Browser voice")+" · "+preferred.lang;
    }
    el("voice-source").textContent=source;
    el("voice-next").disabled=el("voice-prev").disabled=!list?.voices.length;
    el("preview-briefing").textContent=enabled?"Preview briefing ▷":"Preview silent welcome ▷";
  }
  async function refresh(force=false){
    list=await window.ArcVoice.catalog(force);draw();
  }
  function cycle(direction){
    if(!list?.voices.length)return;
    const ids=["auto",...new Set(list.voices.map(v=>v.id))];
    const current=Math.max(0,ids.indexOf(settings.briefingvoice));
    change("briefingvoice",ids[(current+direction+ids.length)%ids.length]);
  }
  function mount(write,preview){
    change=write;
    el("set-spokenwelcome").onchange=e=>{change("spokenwelcome",e.target.checked);if(e.target.checked)refresh();};
    el("voice-prev").onclick=()=>cycle(-1);el("voice-next").onclick=()=>cycle(1);
    for(const id of ["speechrate","speechvolume"])el("set-"+id).oninput=e=>change(id,e.target.valueAsNumber);
    el("preview-briefing").onclick=preview;
    window.speechSynthesis?.addEventListener?.("voiceschanged",()=>refresh(true));
  }
  window.ArcVoiceControls={mount,refresh,update(values){settings=values;draw();}};
})();

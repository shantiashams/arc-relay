/* Speak one briefing at a time, with visuals driven by the spoken phrases. */
(() => {
  "use strict";
  const endpoint="http://127.0.0.1:47831/voice/";
  let inventory=null, inventoryAt=0, loading=null;
  const stopped=()=>new DOMException("Briefing stopped","AbortError");
  const guard=signal=>{if(signal.aborted)throw stopped();};

  async function request(path, method, signal, timeout=2400) {
    const controller=new AbortController();
    const abort=()=>controller.abort();
    if(signal){guard(signal);signal.addEventListener("abort",abort,{once:true});}
    const timer=setTimeout(abort,timeout);
    try {
      const response=await fetch(endpoint+path,{method,cache:"no-store",credentials:"omit",
        referrerPolicy:"no-referrer",headers:method==="POST"?{"X-Arc-Voice":"1"}:{},
        keepalive:path.endsWith("/cancel"),signal:controller.signal});
      if(!response.ok){const error=new Error("Voice request "+response.status);error.status=response.status;throw error;}
      return response.status===204?null:await response.json();
    } finally {clearTimeout(timer);signal?.removeEventListener("abort",abort);}
  }
  function localBrowserVoices() {
    try {return (window.speechSynthesis?.getVoices()||[]).filter(v=>v.localService);}
    catch(_){return [];}
  }
  async function catalog(force=false) {
    if(loading)return loading;
    if(!force&&inventory&&Date.now()-inventoryAt<(inventory.source==="windows"?60000:4500))return inventory;
    loading=(async()=>{
      try {
        const info=await request("voices","GET",null);
        if(Array.isArray(info.voices)&&info.voices.length){
          return {source:"windows",voices:info.voices,system:info.defaultVoice,continuous:info.continuous===true};
        }
      }catch(_){}
      const list=localBrowserVoices();
      return {source:list.length?"browser":"silent",system:list.find(v=>v.default)?.name,
        voices:list.map(v=>({id:v.name,name:v.name,lang:v.lang,gender:""}))};
    })();
    try{inventory=await loading;inventoryAt=Date.now();return inventory;}
    finally{loading=null;}
  }
  function choose(list, preference) {
    const voices=list.voices;
    const english=v=>/^en(?:[-_]|$)/i.test(v.lang);
    const british=v=>/^en[-_]GB/i.test(v.lang);
    const male=v=>String(v.gender).toLowerCase()==="male";
    return voices.find(v=>v.id===preference) || voices.find(v=>british(v)&&male(v)) ||
      voices.find(british) || voices.find(v=>english(v)&&male(v)) ||
      voices.find(english) || voices.find(v=>v.id===list.system) || voices[0];
  }
  function delay(ms,signal) {
    guard(signal);
    return new Promise((resolve,reject)=>{
      const abort=()=>{clearTimeout(timer);reject(stopped());};
      const timer=setTimeout(()=>{signal.removeEventListener("abort",abort);resolve();},ms);
      signal.addEventListener("abort",abort,{once:true});
    });
  }
  function token() {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,"0")).join("");
  }
  function speakBrowser(lines, voice, prefs, signal, onSpeak) {
    guard(signal);
    return new Promise((resolve,reject)=>{
      const synth=window.speechSynthesis, utterance=new SpeechSynthesisUtterance(lines.join(" "));
      utterance.voice=localBrowserVoices().find(v=>v.name===voice?.id)||null;
      if(!utterance.voice){reject(new Error("Local voice unavailable"));return;}
      utterance.lang=utterance.voice.lang;utterance.rate=Math.pow(1.12,prefs.speechrate);
      utterance.volume=prefs.speechvolume/100;
      let timer, offset=0, cue=0;
      const estimates=[], offsets=lines.map(line=>{const start=offset;offset+=line.length+1;return start;});
      function advance(index){if(index>=cue&&!signal.aborted){cue=index;onSpeak(index);}}
      function clearEstimates(){estimates.forEach(clearTimeout);}
      const finish=(error,cancel=false)=>{
        clearTimeout(timer);signal.removeEventListener("abort",abort);
        clearEstimates();utterance.onend=utterance.onerror=utterance.onstart=utterance.onboundary=null;
        if(cancel)synth.cancel();
        if(error)reject(error);else resolve();
      };
      const abort=()=>finish(stopped(),true);
      signal.addEventListener("abort",abort,{once:true});
      timer=setTimeout(()=>finish(new Error("Speech did not start"),true),2200);
      utterance.onstart=()=>{
        clearTimeout(timer);advance(0);
        for(let i=1;i<lines.length;i++)estimates.push(setTimeout(()=>advance(i),offsets[i]*61/utterance.rate));
        timer=setTimeout(()=>finish(new Error("Speech timed out"),true),65000);
      };
      utterance.onboundary=e=>{
        if(e.name!=="word" || !Number.isFinite(e.charIndex))return;
        clearEstimates();
        while(!signal.aborted && cue+1<offsets.length && offsets[cue+1]<=e.charIndex)advance(cue+1);
      };
      utterance.onend=()=>finish();
      utterance.onerror=e=>finish(new Error(e.error||"Speech unavailable"));
      synth.speak(utterance);
    });
  }
  function briefing(build, prefs) {
    const stages=build();
    return {stages,start(callbacks) {
      let closed=false, held=false, run=null, stageIndex=0, clauseIndex=0, stage=null;
      let lease="", sequence=0, release=Promise.resolve(), silent=false, visualIndex=-1;
      function releaseLease(){
        if(!lease)return;
        const old=lease;lease="";sequence=0;
        release=request(old+"/cancel","POST",null,1200).catch(()=>{});
      }
      function interrupt(){
        run?.abort();run=null;releaseLease();
      }
      async function nativeClause(clause, voice, signal, onSpeak) {
        if(!lease){lease=token();sequence=0;}
        const path=lease+"/"+sequence++;
        const query=new URLSearchParams({part:clause.cue,text:clause.speech,voice:voice?.id||"",
          rate:String(prefs.speechrate),volume:String(prefs.speechvolume)});
        let reply=await request(path+"?"+query,"POST",signal);
        const deadline=Date.now()+(clause.cue==="briefing"?65000:30000);
        for(;;){
          guard(signal);
          if(reply?.state==="speaking"||reply?.state==="done")onSpeak(reply.cue||0);
          if(reply?.state==="done")return;
          if(!["queued","speaking"].includes(reply?.state)||Date.now()>deadline)throw new Error("Speech unavailable");
          await delay(clause.cue==="briefing"?65:130,signal);reply=await request(path,"GET",signal);
        }
      }
      async function play(signal){
        await release;guard(signal);
        const list=await catalog();guard(signal);
        const voice=choose(list,prefs.briefingvoice);
        callbacks.onMode?.(silent||list.source==="silent"?"captions":"voice");
        while(stageIndex<stages.length){
          if(!stage){
            let nextStage=build()[stageIndex];
            // Weather sometimes finishes during the greeting on first launch.
            if(nextStage.kind==="weather"&&nextStage.source==="loading"){
              for(let i=0;i<5&&nextStage.source==="loading";i++){await delay(140,signal);nextStage=build()[stageIndex];}
            }
            guard(signal);stage=nextStage;
          }
          guard(signal);
          if(!silent && (list.continuous || list.source==="browser")){
            let snapshot=build();
            // Wait briefly before speaking so a connecting station cannot interrupt the narration.
            for(let i=0;i<8 && stageIndex===0 && snapshot[1]?.source==="loading";i++){
              await delay(140,signal);snapshot=build();
            }
            snapshot[stageIndex]=stage;
            const end=snapshot.length;
            const entries=[];
            for(let i=stageIndex;i<end;i++){
              const first=i===stageIndex?clauseIndex:0;
              for(let j=first;j<snapshot[i].clauses.length;j++)
                entries.push({i,j,stage:snapshot[i],line:snapshot[i].clauses[j]});
            }
            const lines=entries.map(e=>e.line.speech);
            let shown=-1;
            const mark=index=>{
              if(signal.aborted)return;
              while(shown+1<entries.length && shown<index){
                const e=entries[++shown];
                stageIndex=e.i;clauseIndex=e.j;stage=e.stage;
                if(visualIndex!==e.i){visualIndex=e.i;callbacks.onStage(e.i,stage);}
                callbacks.onCue?.(e.line.cue);
              }
            };
            try{
              if(list.source==="browser")await speakBrowser(lines,voice,prefs,signal,mark);
              else await nativeClause({cue:"briefing",speech:JSON.stringify(lines)},voice,signal,mark);
              guard(signal);mark(entries.length-1);
              stageIndex=end;clauseIndex=0;stage=null;
            }catch(error){
              guard(signal);silent=true;releaseLease();callbacks.onMode?.("captions");
            }
            continue;
          }
          const clause=stage.clauses[clauseIndex];
          let presented=false;
          const present=()=>{
            if(presented||signal.aborted)return;
            presented=true;
            if(visualIndex!==stageIndex){visualIndex=stageIndex;callbacks.onStage(stageIndex,stage);}
            callbacks.onCue?.(clause.cue);
          };
          if(!silent&&list.source!=="silent"){
            try{
              await nativeClause(clause,voice,signal,present);
            }catch(error){
              guard(signal);silent=true;releaseLease();callbacks.onMode?.("captions");
            }
          }
          guard(signal);present();
          if(silent||list.source==="silent"){
            await delay(Math.max(1250,Math.min(3500,clause.speech.length*42)),signal);
          }
          if(++clauseIndex>=stage.clauses.length){stageIndex++;clauseIndex=0;stage=null;}
        }
        releaseLease();callbacks.onDone();
      }
      function startRun(){
        if(held||closed||run)return;
        run=new AbortController();const signal=run.signal;
        play(signal).catch(()=>{if(!signal.aborted&&!closed){releaseLease();callbacks.onDone();}});
      }
      const controls={
        cancel(){if(closed)return;closed=true;interrupt();window.removeEventListener("pagehide",controls.cancel);},
        setPaused(value){
          if(closed||held===!!value)return;held=!!value;
          if(held)interrupt();else startRun();
        }
      };
      window.addEventListener("pagehide",controls.cancel,{once:true});
      queueMicrotask(startRun);
      return controls;
    }};
  }
  window.ArcVoice=Object.freeze({briefing,catalog,choose});
})();

/* Read the same weather report and live sensor sample as the dashboard. */
(() => {
  "use strict";
  const weatherRefreshMs = 15 * 60 * 1000;
  const weatherExpiryMs = 24 * 60 * 60 * 1000;
  const sampleExpiryMs = 18000;
  const thermalLimits = Object.freeze({cpu:90, gpu:85});

  function cleanLabel(value, length) {
    if (typeof value !== "string") return "";
    return value.replace(/[\s\u0000-\u001f\u007f-\u009f]+/gu," ").trim().slice(0,length).replace(/[\uD800-\uDBFF]$/u,"");
  }

  function stage(kind, title, data, clauses) {
    const lines = clauses.map(([cue,speech]) => ({cue,speech}));
    const caption = lines.map(line => line.speech).join(" ");
    return {kind,title,...data,caption,speech:caption,clauses:lines};
  }

  function stationDate(timeZone, now) {
    if (!timeZone) return null;
    try {
      const formatter = new Intl.DateTimeFormat("en-US", {timeZone,year:"numeric",month:"2-digit",day:"2-digit"});
      const parts = Object.fromEntries(formatter.formatToParts(now).map(p => [p.type,p.value]));
      return [parts.year,parts.month,parts.day].join("-");
    } catch (_) { return null; }
  }

  function degrees(value, unit) {
    const number = value < 0 ? "minus "+Math.abs(value) : String(value);
    return number+(Math.abs(value)===1?" degree":" degrees")+(unit==="F"?" Fahrenheit":unit==="C"?" Celsius":"");
  }

  function forecastStage(weather, now) {
    const city = cleanLabel(weather?.city,100);
    const unit = weather?.unit==="F" ? "F" : "C";
    const date = stationDate(weather?.timezone,now);
    let source = weather?.status || "loading";
    const age = now-Date.parse(weather?.updatedAt);
    let high = null, low = null;
    if (source==="live" || source==="cached") {
      // The first entry in yesterday's saved forecast can be yesterday at the station.
      const day = date && Array.isArray(weather.forecast) && weather.forecast.find(d => d?.date===date);
      if (day && Number.isFinite(age) && age>=-60000 && age<=weatherExpiryMs &&
          (weather.unit==="C" || weather.unit==="F")) {
        high = Number.isFinite(day.high) ? Number(day.high.toFixed(0)) : null;
        low = Number.isFinite(day.low) ? Number(day.low.toFixed(0)) : null;
        if (age>weatherRefreshMs) source = "cached";
      }
      if ((high===null && low===null) || (high!==null && low!==null && high<low)) source="unavailable";
    }
    const clauses=[];
    if (source==="live" || source==="cached") {
      // The coordinate picker supplies a formatted coordinate pair as its city.
      const place = city && !/^[+-]?\d+(?:\.\d+)?°?\s*,\s*[+-]?\d+(?:\.\d+)?°?$/.test(city) ? " in "+city : "";
      const intro = source==="cached" ? "The saved forecast for today"+place+" gives " : "Today"+place+", expect ";
      if (high!==null) clauses.push(["high",intro+"a high of "+degrees(high,low===null?unit:null)+(low===null?".":"")]);
      if (low!==null) {
        const text = (high===null ? intro : "and ")+"a low of "+degrees(low,unit);
        clauses.push(["low",text+"."]);
      }
      if (high===null) clauses.push(["high","The forecast high is unavailable."]);
      if (low===null) clauses.push(["low","The forecast low is unavailable."]);
    } else {
      high=null; low=null;
      if (source!=="loading" && source!=="disabled") source="unavailable";
      const message = source==="loading" ? "The weather station is still connecting." :
        source==="disabled" ? "The weather station is switched off." : "Today's forecast is unavailable.";
      clauses.push(["weather",message]);
    }
    return stage("weather","Today's forecast",{city,high,low,unit,date,source},clauses);
  }

  function thermalStage(sample, now) {
    const fresh = Math.abs(now-Date.parse(sample?.timestamp))<=sampleExpiryMs;
    const cpu = fresh && Number.isFinite(sample.cpu?.tempC) ? sample.cpu.tempC : null;
    const gpu = fresh && Number.isFinite(sample.gpu?.tempC) ? sample.gpu.tempC : null;
    const cpuHot = cpu!==null && cpu>=thermalLimits.cpu, gpuHot = gpu!==null && gpu>=thermalLimits.gpu;
    let status, speech;
    if (cpu===null && gpu===null) {
      status="unavailable"; speech="Current hardware temperatures are unavailable.";
    } else if (cpu!==null && gpu!==null && cpuHot===gpuHot) {
      status=cpuHot?"elevated":"normal";
      speech=cpuHot?"Both CPU and GPU temperatures are elevated.":"All monitored temperatures are normal.";
    } else {
      const reading = (part,value,hot) => value===null ? part+" telemetry is unavailable." :
        part+" temperature is "+(hot?"elevated.":"normal.");
      status=cpuHot||gpuHot?"elevated":"partial";
      speech=reading("CPU",cpu,cpuHot)+" "+reading("GPU",gpu,gpuHot);
    }
    return stage("thermal","System temperatures",{cpu,gpu,cpuHot,gpuHot,status},[["thermal",speech]]);
  }

  function build({name,weather,sample,now=Date.now()} = {}) {
    const operator=cleanLabel(name,40) || "Operator";
    return [
      stage("identity","Operator",{name:operator},[["identity","Welcome back "+operator+"."]]),
      forecastStage(weather,now),
      thermalStage(sample,now)
    ];
  }
  window.ArcBriefing=Object.freeze({build,thermalLimits});
})();

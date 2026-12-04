/* Correlate the boot inventory with its explicit Windows rescan. */
(() => {
  "use strict";
  let scan = null, latest = null, stream = "", cursor = 0;
  const publish = (s, status) => window.ArcGraphics.setDiscovery(s, undefined, status);

  function confirm(current) {
    if (!latest || !Number.isSafeInteger(current.id) || latest.scanId < current.id ||
        !Number.isSafeInteger(latest.scanId) || (current.stream && latest.devices?.streamId !== current.stream)) return false;
    clearTimeout(current.timeout);
    scan = null;
    publish(latest, "online");
    current.log("Hardware rescan complete / inventory " + latest.scanId + ".", "good");
    return true;
  }
  function fail(current, status) {
    if (current !== scan) return;
    current.failure = status;
    publish(null, status);
    current.log(status === "unsupported" ? "Hardware rescan needs the updated Arc Relay companion." :
      status === "timeout" ? "Hardware rescan is still waiting for a fresh inventory." : "Hardware rescan could not reach the companion.", "warn");
    if (current.introEnded) { clearTimeout(current.timeout); scan = null; }
  }
  async function start(log, poll) {
    if (scan) clearTimeout(scan.timeout);
    const current = {log, id:null, stream:"", failure:""};
    scan = current;
    publish(null, "scanning");
    current.timeout = setTimeout(() => fail(current, "timeout"), 15500);
    for (let attempt = 0; attempt < 2 && current === scan; attempt++) {
      const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 3500);
      try {
        const response = await fetch("http://127.0.0.1:47831/rescan", {
          method:"POST", headers:{"X-Arc-Scan":"1"}, credentials:"omit", cache:"no-store",
          referrerPolicy:"no-referrer", signal:controller.signal
        });
        if (current !== scan) return;
        if ([404,405].includes(response.status)) { clearTimeout(current.timeout); fail(current,"unsupported"); return; }
        if (!response.ok) throw Error();
        const result = await response.json();
        if (current !== scan) return;
        if (!Number.isSafeInteger(result.scanId) || result.scanId < 1) throw Error();
        current.id = result.scanId;
        current.stream = result.streamId || "";
        if (!confirm(current)) poll();
        return;
      } catch (_) {
        if (attempt === 1) { clearTimeout(current.timeout); fail(current,"offline"); }
        else await new Promise(done => setTimeout(done, 900));
      } finally { clearTimeout(timer); }
    }
  }
  function sample(s) {
    latest = s;
    if (!scan) publish(s, "online");
    else confirm(scan);
  }
  function unavailable(status) {
    latest = null;
    if (!scan) publish(null, status);
  }
  function finishIntro() {
    if (!scan) return;
    scan.introEnded = true;
    if (scan.failure) {
      clearTimeout(scan.timeout); scan = null;
    }
  }
  function devices(data, show, log) {
    if (!data?.streamId || !Number.isSafeInteger(data.latestId)) return;
    if (data.streamId !== stream || data.latestId < cursor) {
      stream = data.streamId; cursor = data.latestId; return;
    }
    const now = Date.now();
    for (const e of (data.events || [])) {
      if (!Number.isSafeInteger(e.id) || e.id <= cursor || e.id > data.latestId ||
          !Number.isFinite(e.timeMs) || Math.abs(now - e.timeMs) > 15000) continue;
      const label = {usb:"USB", audio:"Audio", bluetooth:"Bluetooth", wifi:"Wi-Fi", ethernet:"Ethernet", charger:"Charger"}[e.kind];
      if (!label || !["connected","disconnected","selected"].includes(e.action)) continue;
      log(label + " " + e.action + " / " + e.name + ".");
      if (show) window.ArcDeviceFX.push({...e, timestamp:e.timeMs, id:stream + ":" + e.id});
    }
    cursor = data.latestId;
  }
  window.ArcDiscovery = {start, sample, unavailable, finishIntro, devices, awaitingSample() { return !!scan && scan.id !== null && !scan.failure; }, resetDevices() { stream = ""; cursor = 0; }};
})();

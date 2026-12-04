(() => {
  'use strict';

  const windowMs = 120000;
  const channels = [
    { key: 'cpuTempC', label: 'CPU', color: 'var(--arc-mint)' },
    { key: 'gpuTempC', label: 'GPU', color: 'var(--arc-amber)' }
  ];
  const gray = 'var(--muted)';
  const rule = 'var(--subborder)';

  function label(text, x, y, color, align = 'start') {
    return `<text x="${x}%" y="${y}%" fill="${color}" text-anchor="${align}" dominant-baseline="middle">${text}</text>`;
  }

  function path(d, color, width, opacity = 1) {
    return `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" opacity="${opacity}" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"/>`;
  }

  function draw(holder, history) {
    if (!holder) return;
    const samples = (Array.isArray(history) ? history.slice(-60) : [])
      .filter(s => s && Number.isFinite(Date.parse(s.timestamp)))
      .map(s => ({ ...s, time: Date.parse(s.timestamp) }))
      .sort((a, b) => a.time - b.time);
    const latest = samples[samples.length - 1];
    const end = latest ? latest.time : 0;
    const visible = samples.filter(s => s.time >= end-windowMs);
    const values = [];
    for (const s of visible) {
      for (const { key } of channels) if (Number.isFinite(s[key])) values.push(s[key]);
    }
    const low = values.length ? Math.floor((Math.min(...values) - 2) / 10) * 10 : 0;
    const high = values.length ? Math.max(low + 20, Math.ceil((Math.max(...values) + 2) / 10) * 10) : 100;
    const status = !values.length ? 'Awaiting temperature sensors' : visible.length === 1 ? 'Collecting history' : '';
    let legend = label('THERMAL HISTORY', 0, 9, gray);
    let plots = '';
    for (const [index, channel] of channels.entries()) {
      const { key, color } = channel;
      const current = latest && Number.isFinite(latest[key]) ? Math.round(latest[key]) + '°C' : '—';
      legend += label(channel.label + ' ' + current, index === 0 ? 82 : 99.5, 9, color, 'end');
      let previousTime = null, d = '', lastPoint = '';
      for (const s of visible) {
        if (!Number.isFinite(s[key])) { previousTime = null; continue; }
        const x = (1000 * (1 - (end - s.time) / windowMs)).toFixed(2);
        const y = (100 * (high - s[key]) / (high - low)).toFixed(2);
        const connected = previousTime !== null && s.time - previousTime <= 6000;
        // Preserve isolated samples and break the trace across a missed sensor reading.
        d += (connected ? ' L' : ' M') + x + ' ' + y;
        if (!connected) d += ' l0 .02';
        lastPoint = x + ' ' + y;
        previousTime = s.time;
      }
      if (d) plots += path(d, color, 1.55);
      if (lastPoint && latest && Number.isFinite(latest[key])) plots += path('M' + lastPoint + ' l-.2 0', color, 3.1);
    }
    const grid = path('M0 1H1000 M0 50H1000 M0 99H1000 M1 0V100 M250 0V100 M500 0V100 M750 0V100 M999 0V100', rule, .8);
    const yLabels = values.length
      ? label(high+'°', 5.2, 27, gray, 'end') + label((high+low)/2+'°', 5.2, 52, gray, 'end') + label(low+'°', 5.2, 77, gray, 'end')
      : '';
    const xLabels = label('−2 MIN', 7, 92, gray) + label('−1 MIN', 53, 92, gray, 'middle') + label('NOW', 99.5, 92, gray, 'end');
    holder.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="CPU and GPU temperature history over the last two minutes" style="font: .62rem var(--mono)">
      ${legend}${yLabels}${xLabels}
      <svg x="7%" y="27%" width="92.5%" height="50%" viewBox="0 0 1000 100" preserveAspectRatio="none" overflow="visible">${grid}${plots}</svg>
      ${status ? label(status, 53, 50, gray, 'middle') : ''}
    </svg>`;
  }

  window.ArcThermal = Object.freeze({ draw });
})();

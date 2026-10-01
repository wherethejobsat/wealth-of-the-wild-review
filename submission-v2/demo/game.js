/* Local browser adapter. No network dependencies or participant data. */
'use strict';
const G = SupplyRun;
const $ = id => document.getElementById(id);
const htmlCache = new Map();
function html(id, content) {
  if (htmlCache.get(id) === content) return;
  const focused = document.activeElement;
  const key = focused?.dataset?.command;
  const value = focused?.dataset?.value;
  const restore = key && $(id).contains(focused);
  $(id).innerHTML = content; htmlCache.set(id, content);
  if (restore) Array.from($(id).querySelectorAll('button')).find(b => b.dataset.command === key && b.dataset.value === value && !b.disabled)?.focus({preventScroll:true});
}
const query = new URLSearchParams(location.search);
const isProjector = query.get('view') === 'projector';
const room = query.get('room') || Math.random().toString(36).slice(2, 10);
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('supply-run-' + room) : null;
let receivedAt = 0;
let s = G.create(), safe = true, paused = false, replay = false, accumulator = 0, lastTime = performance.now(), lastPaint = 0;
if (isProjector) document.body.classList.add('projector');
const mirror = new URL(location.href); mirror.search = ''; mirror.searchParams.set('room', room); mirror.searchParams.set('view', 'projector');
$('projector').href = mirror.href;
const tokens = (items, kind) => items.map(x => {
  const color = typeof x === 'string' ? x : x.color;
  const shape = typeof x === 'string' ? kind : x.kind;
  return `<span class="token ${shape} ${color}" title="${color} ${shape === 'raw' ? 'ingredient' : 'finished order'}">${color[0].toUpperCase()}</span>`;
}).join('') || '<span class="empty">Empty</span>';
const button = (label, type, value, disabled) => `<button data-command="${type}" ${value === undefined ? '' : `data-value="${value}"`} ${disabled ? 'disabled' : ''}>${label}</button>`;
function drawMap() {
  const line = (a, b) => `M${a.x * 10},${a.y * 5 + 15} L${b.x * 10},${b.y * 5 + 15}`;
  const shop = G.NODES.shop;
  let svg = '<defs><pattern id="field" width="40" height="40" patternUnits="userSpaceOnUse"><path d="M4 28l4 -6 4 6" fill="none" stroke="#37554b" stroke-width="2"/></pattern></defs><rect width="1000" height="530" fill="url(#field)"/><path d="M320 0 Q450 150 380 260 T450 530" stroke="#336570" stroke-width="48" fill="none"/><path d="M70 40H930" stroke="#9d947b" stroke-width="15" fill="none"/>';
  for (const [id, n] of Object.entries(G.NODES)) {
    svg += `<path d="M${n.x * 10} 40 V${n.y * 5 + 15}" stroke="#9d947b" stroke-width="10" fill="none"/>`;
    if (id !== 'shop') svg += `<path d="${line(n, shop)}" stroke="#8d735f" stroke-width="5" stroke-dasharray="9 8" fill="none"/>`;
  }
  svg += '<text x="500" y="27" text-anchor="middle">SAFE ROAD</text><rect x="340" y="203" width="112" height="40" rx="8" fill="#172930"/><text x="396" y="228" text-anchor="middle">PATROL</text>';
  if (s.machine) svg += '<path d="M520 83V212" stroke="#e9c477" stroke-width="9" stroke-dasharray="10 7"/><text x="540" y="107">AUTO SUPPLY</text>';
  for (const [id, n] of Object.entries(G.NODES)) {
    const x = n.x * 10, y = n.y * 5 + 15;
    const color = ['red', 'north'].includes(id) ? '#ed8e7e' : ['blue', 'south'].includes(id) ? '#86c8ef' : '#e9c477';
    svg += `<g class="stop" data-destination="${id}"><rect class="ground" x="${x - 62}" y="${y - 34}" width="124" height="68" rx="13" fill="#182e35" stroke="${color}" stroke-width="2"/><text x="${x}" y="${y - 3}" text-anchor="middle">${n.label}</text><text class="sub" x="${x}" y="${y + 19}" text-anchor="middle">${id === 'north' ? s.delivered.red + ' delivered' : id === 'south' ? s.delivered.blue + ' delivered' : id === 'shop' ? s.raw.length + ' raw / ' + s.ready.length + ' ready' : '2s per ingredient'}</text></g>`;
  }
  if (s.trip) {
    const pts = [{x: s.x, y: s.y}, ...s.trip.points.slice(s.trip.index)];
    svg += `<polyline points="${pts.map(p => `${p.x * 10},${p.y * 5 + 15}`).join(' ')}" fill="none" stroke="#f8df9a" stroke-width="3" stroke-dasharray="5 5"/>`;
  }
  svg += `<g transform="translate(${s.x * 10},${s.y * 5 + (s.trip ? 15 : 62)})"><circle r="17" fill="#faf3d2" stroke="#101d24" stroke-width="4"/><path d="M-8 -6L0 -20L9 -6Z" fill="#6b9062"/><text x="0" y="5" text-anchor="middle" style="fill:#15252d;font-size:12px">${s.cargo.length}</text></g>`;
  $('map').innerHTML = svg;
}
function render() {
  document.body.classList.toggle('started', s.phase !== 'ready');
  document.body.classList.toggle('finished', s.phase === 'done');
  const busy = !!s.trip || !!s.job;
  const disabled = isProjector || s.phase !== 'playing' || paused || replay || busy;
  $('clock').textContent = `${Math.ceil(G.CONFIG.seconds - s.t)}s${paused ? ' PAUSED' : ''}`;
  $('replayBadge').hidden = !replay;
  $('start').disabled = s.phase !== 'ready'; $('pause').disabled = s.phase !== 'playing';
  $('pause').textContent = paused ? 'Resume' : 'Pause'; $('scenario').disabled = s.phase === 'playing';
  $('export').disabled = s.phase !== 'done';
  $('feed').textContent = s.message;
  $('machine').textContent = s.machine ? 'Chute ON: red + blue every 4s' : s.mode === 'manual' ? 'Manual supply all shift' : `Chute starts in ${Math.max(0, Math.ceil(30 - s.t))}s`;
  $('patrol').textContent = `Shortcut: ${G.danger(s.t) ? 'GUARDED' : 'CLEAR'} now`;
  $('shiftProgress').style.width = `${100 * s.t / G.CONFIG.seconds}%`;
  $('location').textContent = s.trip ? `To ${G.NODES[s.trip.destination].label}` : G.NODES[s.at].label;
  $('capacity').textContent = `${s.cargo.length} / ${G.capacity(s)}`;
  $('cargo').innerHTML = tokens(s.cargo);
  $('task').textContent = s.job ? `Working: ${Math.ceil(s.job.remaining)}s left` : s.trip ? `${s.trip.safe ? 'Safe road' : 'Shortcut'}: ${Math.ceil(s.trip.remaining / G.CONFIG.speed + s.trip.delay)}s left` : 'Ready for your next decision.';
  $('raw').innerHTML = tokens(s.raw, 'raw'); $('ready').innerHTML = tokens(s.ready, 'cloth');
  $('rawCount').textContent = `${s.raw.length} / 8`; $('readyCount').textContent = `${s.ready.length} / 8`;
  $('vat').textContent = s.vat ? `Dyeing ${s.vat.color}: ${Math.ceil(Math.max(0, s.vat.remaining))}s` : s.ready.length >= 8 ? 'Finished rack full: collect orders.' : 'Vat idle: needs ingredients.';
  const duration = s.vat?.duration || 6;
  $('vatProgress').style.width = s.vat ? `${Math.max(0, Math.min(100, 100 * (1 - s.vat.remaining / duration)))}%` : '0%';
  $('upgrade').textContent = `Upgrade: ${s.upgrade || 'permit unused'}.`;
  $('metrics').innerHTML = [[G.total(s), 'DELIVERED'], [s.stats.crafted, 'DYED'], [s.ready.length, 'WAITING PICKUP'], [s.stats.gathered + s.stats.supplied, 'INPUTS RECEIVED']].map(([n, label]) => `<div class="metric"><b>${n}</b><small>${label}</small></div>`).join('');
  $('safe').classList.toggle('selected', safe); $('risk').classList.toggle('selected', !safe);
  $('routeHelp').textContent = safe ? 'Longer, no patrol loss. Applies to your next trip.' : 'Guard checked at midpoint, not departure: +2s and last item lost if guarded. Clear/guarded alternates every 5s.';
  html('destinations', Object.entries(G.NODES).map(([id, n]) => {
    let label = n.label;
    if (id !== s.at && !busy) {
      const tr = G.route(s, id, safe), seconds = tr.length / G.CONFIG.speed;
      label += ` (${Math.ceil(seconds)}s${!safe && G.danger(s.t + seconds / 2) ? ', patrol likely' : ''})`;
    }
    return button(label, 'go', id, disabled || s.at === id);
  }).join(''));
  let actions = '';
  if (s.at === 'red' || s.at === 'blue') {
    actions = button('Gather 1 (2s)', 'gather', 1, disabled || s.cargo.length >= G.capacity(s)) + button('Fill basket', 'gather', 'fill', disabled || s.cargo.length >= G.capacity(s));
  } else if (s.at === 'shop') {
    actions = button('Unload ingredients', 'unload', undefined, disabled || !s.cargo.some(x => x.kind === 'raw') || s.raw.length >= 8);
    for (const color of ['red', 'blue']) actions += button(`Load ${color} order`, 'load', color, disabled || !s.ready.includes(color) || s.cargo.length >= G.capacity(s));
    actions += button('Discard last carried item', 'discard', undefined, disabled || !s.cargo.length);
    actions += button('Fit fast vat (3s)', 'upgrade', 'vat', disabled || !!s.upgrade) + button('Fit bigger basket (3s)', 'upgrade', 'basket', disabled || !!s.upgrade);
  } else actions = button('Deliver matching orders', 'deliver', undefined, disabled || !s.cargo.some(x => x.kind === 'cloth' && x.color === (s.at === 'north' ? 'red' : 'blue')));
  html('actions', actions);
  $('events').textContent = s.events.slice(-3).map(e => `${e.t}s: ${e.text}`).join(' | ');
  $('receipt').hidden = s.phase !== 'done';
  if (s.phase === 'done') {
    const r = G.summary(s);
    $('receipt').innerHTML = `<h2>${r.delivered} orders delivered</h2><p>${r.red} red, ${r.blue} blue. ${r.crafted} dyed; ${r.readyLeft} still at the workshop; ${r.cargoLeft} items in transit or carried. ${r.lost} cargo lost or discarded; ${r.overflow} automatic inputs rejected by the full rack.</p><p>Upgrade: ${r.upgrade}. Courier travelling or delayed: ${r.moving}s. Vat working: ${r.vatBusy}s. These times overlap; do not add them as labor.</p><b>What limited your next delivery?</b><p>More ingredients helped only when the rest of your plan could use them. Compare the queues, not just the final score. A later run also benefits from practice.</p><p class="hint">${replay ? 'SCRIPTED DEMONSTRATION' : 'Local player receipt'}. Constructed output counts, not NPC welfare, employment, or AI evidence.</p>`;
  }
  drawMap();
}
function reset() { s = G.create($('scenario').value); paused = false; replay = false; accumulator = 0; $('warning').textContent = ''; render(); }
function attempt(type, value) {
  if (isProjector || replay || paused) return;
  try { G.command(s, type, type === 'gather' && value !== 'fill' ? Number(value) : value, safe); $('warning').textContent = ''; }
  catch (e) { $('warning').textContent = e.message; }
  render();
}
$('start').onclick = () => { G.begin(s); accumulator = 0; render(); };
$('restart').onclick = reset;
$('pause').onclick = () => { paused = !paused; accumulator = 0; render(); };
$('scenario').onchange = reset;
$('demo').onclick = () => { reset(); replay = true; G.begin(s); render(); };
$('safe').onclick = () => { safe = true; render(); }; $('risk').onclick = () => { safe = false; render(); };
document.addEventListener('click', e => {
  const b = e.target.closest('[data-command]');
  if (b && !b.disabled) attempt(b.dataset.command, b.dataset.value);

});
$('map').addEventListener('pointerdown', e => {
  const n = e.target.closest('[data-destination]');
  if (n) attempt('go', n.dataset.destination);
});
$('export').onclick = () => {
  const data = JSON.stringify({ schema: 1, prototype: 'supply-run', mode: s.mode, scripted: replay,
    config: G.CONFIG, receipt: G.summary(s), queueSnapshots: s.snapshots, recentEvents: s.events,
    boundary: 'Local play or authored demo, not NPC observations. No identity collected.' }, null, 2);
  const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
  const a = document.createElement('a'); a.href = url; a.download = 'supply-run-receipt.json'; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
if (channel) {
  channel.onmessage = event => {
    if (isProjector && event.data.type === 'snapshot') { s = event.data.state; paused = event.data.paused; replay = event.data.replay; receivedAt = performance.now(); render(); }
    if (!isProjector && event.data.type === 'request') channel.postMessage({ type: 'snapshot', state: s, paused, replay });
  };
  if (isProjector) channel.postMessage({ type: 'request' });
} else $('projector').textContent = 'Projector mirror unsupported in this browser';
document.addEventListener('visibilitychange', () => {
  if (!isProjector && document.hidden && s.phase === 'playing') { paused = true; accumulator = 0; render(); }
});
function frame(now) {
  const dt = Math.min(0.25, (now - lastTime) / 1000); lastTime = now;
  if (!isProjector && !paused && s.phase === 'playing') {
    accumulator += dt;
    while (accumulator >= G.CONFIG.step) { if (replay) G.demo(s); G.step(s); accumulator -= G.CONFIG.step; }
  }
  if (now - lastPaint >= 100) {
    if (!isProjector) { render(); channel?.postMessage({ type: 'snapshot', state: s, paused, replay }); }
    if (isProjector && (!receivedAt || now - receivedAt > 2000)) $('feed').textContent = 'WAITING FOR LOCAL PLAYER - mirror has no recent update. Open this link from the playing tab in the same browser.';
    lastPaint = now;
  }
  requestAnimationFrame(frame);
}
// Read-only snapshots for automated checks, not an alternative scoring implementation.
globalThis.inspectSupplyRun = () => structuredClone({ state: s, paused, replay });
render(); requestAnimationFrame(frame);

/* Invented deterministic rules, not BOTW/TOTK mechanics. Also usable in Node. */
(function (root) {
  'use strict';
  const NODES = {
    red: { x: 12, y: 24, label: 'Red grove' },
    blue: { x: 12, y: 76, label: 'Blue grove' },
    shop: { x: 50, y: 50, label: 'Dye workshop' },
    north: { x: 88, y: 24, label: 'Red order' },
    south: { x: 88, y: 76, label: 'Blue order' }
  };
  const CONFIG = Object.freeze({ seconds: 90, step: 0.05, machineAt: 30, machineEvery: 4,
    vatSeconds: 6, tunedSeconds: 2, gatherSeconds: 2, capacity: 4, stockCap: 8, speed: 14 });
  const need = (ok, message) => { if (!ok) throw new Error(message); };
  function create(mode = 'surge') {
    need(['surge', 'manual'].includes(mode), 'Unknown supply scenario.');
    return { mode, phase: 'ready', t: 0, tick: 0, at: 'shop', x: 50, y: 50, trip: null,
      job: null, cargo: [], raw: [], ready: [], vat: null, upgrade: null,
      machine: false, nextSupply: 30, delivered: { red: 0, blue: 0 },
      stats: { gathered: 0, supplied: 0, overflow: 0, crafted: 0, lost: 0,
        lossRaw: 0, lossCloth: 0, spills: 0, moving: 0, gathering: 0, upgrading: 0,
        idle: 0, vatBusy: 0, rawArea: 0, readyArea: 0 },
      message: 'Choose a grove. Bring ingredients back, collect dyed orders, then deliver.',
      events: [], snapshots: [] };
  }
  function note(s, text) {
    s.message = text;
    s.events.push({ t: Math.round(s.t * 10) / 10, text });
    if (s.events.length > 40) s.events.shift();
  }
  const capacity = s => s.upgrade === 'basket' ? 7 : CONFIG.capacity;
  const total = s => s.delivered.red + s.delivered.blue;
  function begin(s) { need(s.phase === 'ready', 'Restart for a new shift.'); s.phase = 'playing'; }
  function route(s, destination, safe) {
    const a = NODES[s.at], b = NODES[destination];
    const points = safe ? [{ x: a.x, y: 5 }, { x: b.x, y: 5 }, b] : [b];
    // Safe route is longer and risk-free. Shortcut danger is checked at midpoint.
    const length = points.reduce((sum, p, i) => {
      const q = i ? points[i - 1] : a;
      return sum + Math.hypot(p.x - q.x, p.y - q.y);
    }, 0);
    return { destination, safe, points, length, remaining: length, index: 0, checked: safe, delay: 0 };
  }
  const danger = t => t % 10 >= 5; // 5 seconds clear, 5 seconds guarded; fully disclosed.
  function command(s, type, value, safe = true) {
    need(s.phase === 'playing', 'The shift is not running.');
    need(!s.trip && !s.job, 'Finish this trip or task first.');
    if (type === 'go') {
      need(Object.hasOwn(NODES, value) && value !== s.at, 'Choose another map stop.');
      s.trip = route(s, value, safe); note(s, `Travelling to ${NODES[value].label} by ${safe ? 'safe road' : 'shortcut'}.`);
    } else if (type === 'gather') {
      need(s.at === 'red' || s.at === 'blue', 'Gather at a grove.');
      need(s.cargo.length < capacity(s), 'Basket full. Deliver or unload first.');
      const count = value === 'fill' ? capacity(s) - s.cargo.length : (value ?? 1);
      need(Number.isInteger(count) && count > 0 && count <= capacity(s) - s.cargo.length, 'Batch exceeds basket space.');
      s.job = { type, color: s.at, count, remaining: CONFIG.gatherSeconds * count }; note(s, `Gathering ${count} ingredients; ${CONFIG.gatherSeconds * count} seconds.`);
    } else if (type === 'unload') {
      need(s.at === 'shop', 'Unload at the workshop.');
      const moving = s.cargo.filter(x => x.kind === 'raw');
      need(moving.length > 0, 'No ingredients in your basket.');
      const room = CONFIG.stockCap - s.raw.length;
      need(room > 0, 'Ingredient rack full. Nothing discarded; try later.');
      let moved = 0;
      s.cargo = s.cargo.filter(x => {
        if (x.kind === 'raw' && moved < room) { s.raw.push(x.color); moved++; return false; }
        return true;
      }); note(s, `${moved} ingredients unloaded. The vat runs while you travel.`);
    } else if (type === 'load') {
      need(s.at === 'shop', 'Collect finished orders at the workshop.');
      need(['red', 'blue'].includes(value), 'Choose red or blue.');
      need(s.cargo.length < capacity(s), 'Basket full.');
      const i = s.ready.indexOf(value); need(i >= 0, `No finished ${value} order yet.`);
      s.ready.splice(i, 1); s.cargo.push({ kind: 'cloth', color: value });
      note(s, `Loaded one ${value} order.`);
    } else if (type === 'deliver') {
      const color = s.at === 'north' ? 'red' : s.at === 'south' ? 'blue' : null;
      need(color, 'Deliver at a customer stop.');
      const n = s.cargo.filter(x => x.kind === 'cloth' && x.color === color).length;
      need(n > 0, `This customer needs finished ${color} orders, not ingredients.`);
      s.cargo = s.cargo.filter(x => x.kind !== 'cloth' || x.color !== color);
      s.delivered[color] += n; note(s, `${n} ${color} orders delivered. ${total(s)} completed in all.`);
    } else if (type === 'discard') {
      need(s.at === 'shop', 'Discard cargo at the workshop.');
      need(s.cargo.length > 0, 'Basket already empty.');
      const lost = s.cargo.pop(); s.stats.lost++;
      s.stats[lost.kind === 'raw' ? 'lossRaw' : 'lossCloth']++;
      note(s, `Discarded last cargo item: ${lost.color} ${lost.kind}. Space freed, no output earned.`);
    } else if (type === 'upgrade') {
      need(s.at === 'shop', 'Fit the upgrade at the workshop.');
      need(!s.upgrade, 'Your one upgrade permit is already used.');
      need(['basket', 'vat'].includes(value), 'Choose basket or vat.');
      s.job = { type, choice: value, remaining: 3 }; note(s, 'Fitting upgrade: three seconds. Other production continues.');
    } else throw new Error('Unknown action.');
  }
  function move(s, dt) {
    const tr = s.trip; s.stats.moving += dt;
    if (tr.delay > 0) { tr.delay = Math.max(0, tr.delay - dt); return; }
    let distance = CONFIG.speed * dt;
    while (distance > 0 && s.trip) {
      const p = tr.points[tr.index], dx = p.x - s.x, dy = p.y - s.y;
      const len = Math.hypot(dx, dy), d = Math.min(len, distance);
      if (len) { s.x += dx / len * d; s.y += dy / len * d; }
      tr.remaining -= d; distance -= d;
      if (!tr.checked && tr.remaining <= tr.length / 2) {
        tr.checked = true;
        if (danger(s.t)) {
          tr.delay = 2; s.stats.spills++;
          const lost = s.cargo.pop();
          if (lost) { s.stats.lost++; s.stats[lost.kind === 'raw' ? 'lossRaw' : 'lossCloth']++; }
          note(s, `Guarded crossing: two-second delay${lost ? ', last cargo item lost' : ', empty basket'}.`);
          break;
        }
      }
      if (len <= d + 1e-9) {
        tr.index++;
        if (tr.index === tr.points.length) {
          s.at = tr.destination; s.trip = null; s.x = NODES[s.at].x; s.y = NODES[s.at].y;
          note(s, `Arrived: ${NODES[s.at].label}.`);
        }
      }
    }
  }
  function step(s) {
    if (s.phase !== 'playing') return;
    s.tick++; s.t = Math.min(CONFIG.seconds, s.tick * CONFIG.step);
    const dt = CONFIG.step;
    if (s.mode === 'surge' && s.t >= s.nextSupply) {
      if (!s.machine) { s.machine = true; note(s, 'SUPPLY CHUTE ONLINE: gathering and inbound delivery now automated.'); }
      for (const color of ['red', 'blue']) {
        if (s.raw.length < CONFIG.stockCap) { s.raw.push(color); s.stats.supplied++; }
        else s.stats.overflow++;
      }
      s.nextSupply += CONFIG.machineEvery;
    }
    if (s.trip) move(s, dt);
    else if (s.job) {
      const job = s.job; s.stats[job.type === 'gather' ? 'gathering' : 'upgrading'] += dt;
      job.remaining -= dt;
      if (job.remaining <= 1e-8) {
        if (job.type === 'gather') {
          for (let i = 0; i < job.count; i++) s.cargo.push({ kind: 'raw', color: job.color });
          s.stats.gathered += job.count;
          note(s, 'Ingredient collected. Choose another, or take this load back.');
        } else { s.upgrade = job.choice; note(s, `${job.choice === 'vat' ? 'Fast vat' : 'Bigger basket'} ready.`); }
        s.job = null;
      }
    } else s.stats.idle += dt;
    if (!s.vat && s.raw.length && s.ready.length < CONFIG.stockCap) {
      const duration = s.upgrade === 'vat' ? CONFIG.tunedSeconds : CONFIG.vatSeconds;
      s.vat = { color: s.raw.shift(), remaining: duration, duration };
    }
    if (s.vat) {
      s.stats.vatBusy += dt; s.vat.remaining -= dt;
      if (s.vat.remaining <= 1e-8) { s.ready.push(s.vat.color); s.stats.crafted++; s.vat = null; }
    }
    s.stats.rawArea += s.raw.length * dt; s.stats.readyArea += s.ready.length * dt;
    if (s.tick % 100 === 0) s.snapshots.push({ t: s.t, raw: s.raw.length, ready: s.ready.length, delivered: total(s) });
    if (s.t >= CONFIG.seconds) { s.phase = 'done'; note(s, 'Shift over. Unfinished work stays unfinished; no automatic delivery.'); }
  }
  function summary(s) {
    return { delivered: total(s), red: s.delivered.red, blue: s.delivered.blue,
      gathered: s.stats.gathered, supplied: s.stats.supplied, crafted: s.stats.crafted,
      rawLeft: s.raw.length, readyLeft: s.ready.length, cargoLeft: s.cargo.length,
      lost: s.stats.lost, overflow: s.stats.overflow, upgrade: s.upgrade || 'none',
      seconds: s.t, vatBusy: Math.round(s.stats.vatBusy), moving: Math.round(s.stats.moving) };
  }
  // An authored demonstration policy. Not an AI, optimizer, or human record.
  function demo(s) {
    if (s.phase !== 'playing' || s.trip || s.job) return;
    const c = (t, v) => command(s, t, v, true);
    if (s.at === 'north' || s.at === 'south') {
      const color = s.at === 'north' ? 'red' : 'blue';
      if (s.cargo.some(x => x.kind === 'cloth' && x.color === color)) return c('deliver');
      return c('go', 'shop');
    }
    if (s.at === 'red' || s.at === 'blue') {
      if (s.cargo.length < 3 && !s.machine) return c('gather', 3 - s.cargo.length);
      return c('go', 'shop');
    }
    if (s.cargo.some(x => x.kind === 'raw') && s.raw.length < CONFIG.stockCap) return c('unload');
    if (s.machine && !s.upgrade) return c('upgrade', 'vat');
    const carrying = s.cargo.find(x => x.kind === 'cloth');
    const color = carrying?.color || (s.ready.filter(x => x === 'red').length >= s.ready.filter(x => x === 'blue').length ? 'red' : 'blue');
    if (s.ready.includes(color) && s.cargo.length < capacity(s)) return c('load', color);
    if (carrying) return c('go', color === 'red' ? 'north' : 'south');
    if (!s.machine && s.t < 22) return c('go', s.stats.gathered ? 'blue' : 'red');
  }
  const api = { NODES, CONFIG, create, begin, capacity, total, danger, route, command, step, summary, demo };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SupplyRun = api;
})(globalThis);

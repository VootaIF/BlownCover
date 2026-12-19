// net.js — online play through the page's "room": everyone who has this page open right now.
// Each player publishes one small state object (position, score, round, the set of destroyed blocks,
// and a short ring of recent events such as shots and explosions). Nothing here is trusted: every
// value read from another player is range-checked and only ever written to the page as text.

const remotes = new Map();   // peer label -> record of another player
const net = { room: null, p2p: null, connected: false, dead: false, myPeer: '', seq: 0, events: [], lastPeers: null, lastSend: 0, urgent: false, impacts: [] };

const num = v => (typeof v === 'number' && isFinite(v) ? v : 0);
function cleanName(v) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 14);
}

// queue something that just happened so the others see it
function netEvent(arr) {
  arr.unshift(++net.seq);
  net.events.push({ at: NOW, e: arr });
  net.urgent = true;
}

async function initNet() {
  let room = null;
  const cl = window.claude;
  try { if (cl && typeof cl.use === 'function') room = await cl.use('room'); } catch (err) { room = null; }
  // On its own website there is no Claude room: connect players to each other directly instead.
  if (!room && !cl && window.Peer && typeof makeP2PRoom === 'function') { net.p2p = makeP2PRoom(currentRoomCode(), refreshNetUi); room = net.p2p; showRoomBox(); }
  if (!room) { net.dead = true; refreshNetUi(); return; }
  net.room = room;
  const fail = () => { net.room = null; net.dead = true; net.connected = false; for (const r of remotes.values()) dropRemote(r, true); remotes.clear(); refreshNetUi(); };
  try {
    room.onConnection(c => { net.connected = !!c; refreshNetUi(); }, fail);
    room.onPeers(() => {}, fail);
  } catch (err) { fail(); return; }
  bitsDirty = true; net.urgent = true;
  refreshNetUi();
}

function newRemote(peer) {
  return { remote: true, peer, name: '', color: -1, rx: 0, ry: 0, rz: 0, yaw: 0, pitch: 0, snaps: [], inGame: false, alive: false, k: 0, d: 0, rk: 0,
    lastSeq: -1, first: true, lastB: '', pres: null, model: null, speed: 0, weapon: 1, lx: 0, lz: 0 };
}
function dropRemote(r, quiet) {
  if (r.model) disposeAgent(r.model);
  for (let i = projs.length - 1; i >= 0; i--) if (projs[i].owner === r) removeProjectile(i);
  if (!quiet && r.inGame && r.name) feedNote(r.name + ' left');
}
function remotesInGame() { let n = 0; for (const r of remotes.values()) if (r.inGame) n++; return n; }

function netReceive() {
  if (!net.room) return;
  let ps;
  try { ps = net.room.peers(); } catch (err) { return; }
  if (ps === net.lastPeers) return;
  net.lastPeers = ps;
  const seen = new Set();
  for (const p of ps) {
    if (!p || p.kind === 'agent' || typeof p.peer !== 'string') continue;
    if (p.sameTab) { net.myPeer = p.peer; continue; }
    seen.add(p.peer);
    let r = remotes.get(p.peer);
    if (!r) { r = newRemote(p.peer); remotes.set(p.peer, r); }
    if (r.pres !== p.presence) { r.pres = p.presence; readRemote(r, p.presence || {}); }
  }
  for (const [id, r] of remotes) if (!seen.has(id)) { dropRemote(r); remotes.delete(id); }
  refreshNetUi();
}

function readRemote(r, pr) {
  const name = cleanName(pr.n) || 'Agent', color = (num(pr.c) | 0) & 7;
  if (name !== r.name || color !== r.color || !r.model) {
    r.name = name; r.color = color;
    if (r.model) disposeAgent(r.model);
    r.model = makeAgent(color, name);
  }
  r.k = clamp(num(pr.k) | 0, 0, 999); r.d = clamp(num(pr.d) | 0, 0, 999); r.rk = clamp(num(pr.rk) | 0, 0, 1e9);
  const s = pr.s;
  if (Array.isArray(s) && s.length >= 7) {
    const flags = num(s[6]) | 0, alive = !!(flags & 1), wasIn = r.inGame;
    r.inGame = !!(flags & 2);
    if (r.inGame && !wasIn && !r.first) feedNote(r.name + ' joined');
    if (alive && !r.alive) r.snaps.length = 0;   // respawned somewhere else: do not glide across the map
    r.alive = alive;
    r.weapon = clamp(num(s[5]) | 0, 0, WEAPONS.length - 1);
    r.snaps.push({ t: performance.now(), x: clamp(num(s[0]) / 20, 0, SX), y: clamp(num(s[1]) / 20, 0, SY + 4), z: clamp(num(s[2]) / 20, 0, SZ), yaw: num(s[3]) / 100, pitch: clamp(num(s[4]) / 100, -1.6, 1.6) });
    if (r.snaps.length > 24) r.snaps.shift();
  }
  if (r.rk > G.rk) adoptRound(r.rk);
  const ev = pr.e;
  if (Array.isArray(ev)) {
    let top = r.lastSeq;
    for (const e of ev) {
      if (!Array.isArray(e)) continue;
      const q = num(e[0]);
      if (q <= r.lastSeq) continue;
      if (q > top) top = q;
      if (!r.first) handleEvent(r, e);
    }
    r.lastSeq = top;
  }
  r.first = false;
  if (typeof pr.b === 'string' && pr.b !== r.lastB && pr.b.length < 6000) {
    r.lastB = pr.b;
    const k = pr.b.indexOf(':');
    if (k > 0 && +pr.b.slice(0, k) === G.rk) mergeBits(pr.b.slice(k + 1));
  }
}

function takeHits(hits, r, cause) {
  if (!Array.isArray(hits) || !net.myPeer) return;
  for (let i = 0; i + 1 < hits.length && i < 40; i += 2) if (hits[i] === net.myPeer) hurt(me, clamp(num(hits[i + 1]), 0, 250), r, cause);
}
function handleEvent(r, e) {
  const kind = e[1];
  if (kind === 'f') {
    const w = clamp(num(e[2]) | 0, 0, WEAPONS.length - 1), ox = num(e[3]) / 10, oy = num(e[4]) / 10, oz = num(e[5]) / 10, ends = e[6];
    sfx(WEAPONS[w].snd || 'smg', ox, oy, oz);
    if (Array.isArray(ends)) for (let i = 0; i + 2 < ends.length && i < 36; i += 3) {
      const ex = num(ends[i]) / 10, ey = num(ends[i + 1]) / 10, ez = num(ends[i + 2]) / 10;
      tracer(ox, oy, oz, ex, ey, ez);
      puff(ex, ey, ez, 2, 0x9a9a94, { speed: 2.5, size: 0.3, life: 0.4, grav: 10 });
      net.impacts.push({ x: ex, y: ey, z: ez, r: 1.9, at: NOW });
    }
    takeHits(e[7], r, WEAPONS[w].id);
  } else if (kind === 'p') {
    const kd = num(e[3]) ? 'nade' : 'rocket', x = num(e[4]) / 10, y = num(e[5]) / 10, z = num(e[6]) / 10;
    spawnProjectile(r, kd, x, y, z, clamp(num(e[7]) / 10, -90, 90), clamp(num(e[8]) / 10, -90, 90), clamp(num(e[9]) / 10, -90, 90), num(e[2]) | 0);
    sfx(kd === 'rocket' ? 'launch' : 'toss', x, y, z);
  } else if (kind === 'x') {
    const id = num(e[2]) | 0, x = num(e[3]) / 10, y = num(e[4]) / 10, z = num(e[5]) / 10, rad = clamp(num(e[6]) / 10, 1, 8);
    if (id) for (let i = projs.length - 1; i >= 0; i--) if (projs[i].owner === r && projs[i].id === id) removeProjectile(i);
    net.impacts.push({ x, y, z, r: rad + 1.2, at: NOW });
    boomFx(x, y, z, rad);
    takeHits(e[7], r, 'blast');
  } else if (kind === 'k') {
    const killer = e[2], cause = String(e[3] || '').slice(0, 12);
    r.alive = false;
    let who = '';
    const mine = !!net.myPeer && killer === net.myPeer;
    if (mine) { who = me.name; me.k++; me.killFlash = 0.5; me.hitFlash = 0.5; sfx('kill'); }
    else if (typeof killer === 'string' && remotes.has(killer)) who = remotes.get(killer).name;
    feedKill(who, r.name, cause, mine);
  }
}

// fold another player's destroyed blocks into this map
function nearImpact(x, y, z) {
  for (let i = net.impacts.length - 1; i >= 0; i--) {
    const m = net.impacts[i];
    if (NOW - m.at < 0.9 && Math.hypot(m.x - x, m.y - y, m.z - z) <= m.r) return m;
  }
  return null;
}
function mergeBits(b64) {
  const inc = decBits(b64);
  if (!inc) return;
  const fresh = [];
  for (let i = 0; i < bits.length; i++) {
    const add = inc[i] & ~bits[i];
    if (!add) continue;
    for (let b = 0; b < 8; b++) if (add & (1 << b)) { const bi = i * 8 + b; if (bi < NB) fresh.push(bitCell[bi]); }
  }
  if (!fresh.length) return;
  const quiet = fresh.length > 220;   // arriving late: just show the map as it already is
  for (const c of fresh) {
    if (!blk[c]) continue;
    if (quiet) { destroyCell(c, 0); continue; }
    const x = (c % SX) + 0.5, z = (((c / SX) | 0) % SZ) + 0.5, y = ((c / LAYER) | 0) + 0.5;
    const m = nearImpact(x, y, z);
    if (m) destroyCell(c, 1, m.x, m.y, m.z, 10); else destroyCell(c, 2);
  }
}

function netSend() {
  while (net.events.length && (NOW - net.events[0].at > 1.3 || net.events.length > 22)) net.events.shift();
  while (net.impacts.length && NOW - net.impacts[0].at > 1.2) net.impacts.shift();
  if (!net.room) return;
  const t = performance.now(), since = t - net.lastSend;
  if (since < 33 || (since < 66 && !net.urgent)) return;   // about 15 updates a second, 30 right after an event
  net.lastSend = t; net.urgent = false;
  const ev = net.events.map(o => o.e);
  let size = JSON.stringify(ev).length;
  while (size > 2300 && ev.length > 1) { size -= JSON.stringify(ev[0]).length + 1; ev.shift(); }
  const patch = {
    n: me.name, c: me.color,
    s: [Math.round(me.x * 20), Math.round(me.y * 20), Math.round(me.z * 20), Math.round(me.yaw * 100), Math.round(me.pitch * 100), me.weapon, (me.alive ? 1 : 0) | (me.inGame ? 2 : 0)],
    k: me.k, d: me.d, rk: G.rk, e: ev
  };
  if (bitsDirty) { patch.b = G.rk + ':' + encBits(); bitsDirty = false; }
  try { const pr = net.room.presence(patch); if (pr && pr.catch) pr.catch(() => {}); } catch (err) { /* dropped update: the next one carries everything */ }
}

function updateRemotes(dt) {
  const rt = performance.now() - 110;   // draw others slightly in the past so movement is smooth
  for (const r of remotes.values()) {
    if (!r.model) continue;
    const sn = r.snaps;
    if (sn.length) {
      let a = sn[0], b = sn[sn.length - 1];
      if (rt >= b.t) a = b;
      else for (let i = sn.length - 1; i > 0; i--) if (sn[i - 1].t <= rt) { a = sn[i - 1]; b = sn[i]; break; }
      const f = a === b ? 0 : clamp((rt - a.t) / (b.t - a.t), 0, 1);
      r.rx = lerp(a.x, b.x, f); r.ry = lerp(a.y, b.y, f); r.rz = lerp(a.z, b.z, f);
      r.yaw = a.yaw + angDiff(a.yaw, b.yaw) * f; r.pitch = lerp(a.pitch, b.pitch, f);
    }
    const sp = dt > 0 ? Math.hypot(r.rx - r.lx, r.rz - r.lz) / dt : 0;
    r.speed = lerp(r.speed, Math.min(sp, RUN_SPEED * 1.3), 0.25); r.lx = r.rx; r.lz = r.rz;
    r.model.visible = r.inGame;
    if (r.inGame) poseAgent(r.model, r.rx, r.ry, r.rz, r.yaw, r.pitch, r.speed, r.alive, dt);
  }
}

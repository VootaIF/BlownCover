// play.js — bodies and movement, agent models, weapons, projectiles, explosions, bots.

const KILL_LIMIT = 15;
const EYE = 3.2, BODY_H = 3.5, BODY_HW = 0.6;
const RUN_SPEED = 13, JUMP_V = 14.8;
const AGENT_COLORS = [0xd9a441, 0xe5484d, 0x4cc9f0, 0x5bd38c, 0xb388ff, 0xff8a3d, 0xe9e4d6, 0xff6fae];

const WEAPONS = [
  { id: 'pistol', name: 'Whisper .32', tag: '.32', auto: false, rate: 0.2, dmg: 28, head: 2.5, bdmg: 16, spread: 0.003, pellets: 1, clip: 8, reserve: Infinity, reload: 1.1, kick: 0.5, snd: 'pistol' },
  { id: 'smg', name: 'Kestrel SMG', tag: 'SMG', auto: true, rate: 0.085, dmg: 11, head: 2, bdmg: 10, spread: 0.02, pellets: 1, clip: 32, reserve: 160, reload: 1.5, kick: 0.25, snd: 'smg' },
  { id: 'shotgun', name: 'Bulldog 12g', tag: '12G', auto: false, rate: 0.75, dmg: 9, head: 1.5, bdmg: 8, spread: 0.075, pellets: 8, clip: 6, reserve: 30, reload: 1.9, kick: 1, snd: 'shotgun' },
  { id: 'rocket', name: 'Mole launcher', tag: 'RPG', proj: 'rocket', rate: 0.9, clip: 1, reserve: 6, reload: 1.5, kick: 1.2, snd: 'launch' },
  { id: 'frag', name: 'Frag grenade', tag: 'FRAG', proj: 'nade', rate: 0.8, clip: 1, reserve: 3, reload: 0.5, kick: 0.3, snd: 'toss' }
];
const BLAST = { rocket: 4.6, nade: 4.1, barrel: 4.2 };

const G = { rk: 10, state: 'play', interEnd: 0, winner: '' };   // rk = round number * 10 + map id

const me = {
  isMe: true, name: 'Agent', color: (Math.random() * 8) | 0,
  x: 40, y: 0, z: 40, vx: 0, vy: 0, vz: 0, hw: BODY_HW, h: BODY_H, onGround: false, hitWall: false, stepLag: 0, autoHop: false,
  yaw: 0, pitch: 0, hp: 100, alive: false, inGame: false, k: 0, d: 0,
  weapon: 1, lastWeapon: 0, ammo: [], fireT: 0, reloadT: 0, switchT: 0, kick: 0, bob: 0,
  respawnAt: 0, protectUntil: 0, crushAt: 0, killedBy: '', hitFlash: 0, hurtFlash: 0
};
function refillAmmo() { me.ammo = WEAPONS.map(w => ({ clip: w.clip, res: w.reserve })); }
refillAmmo();

const inp = { f: 0, b: 0, l: 0, r: 0, jump: false, fire: false, fireHeld: false, pressAt: -9, mx: 0, mz: 0 };   // mx,mz: touch stick

// ---------- body vs block collision ----------
function bodyHits(b, x, y, z) {
  const x0 = Math.floor(x - b.hw), x1 = Math.floor(x + b.hw), y0 = Math.floor(y + 0.001), y1 = Math.floor(y + b.h - 0.001), z0 = Math.floor(z - b.hw), z1 = Math.floor(z + b.hw);
  for (let yy = y0; yy <= y1; yy++) for (let zz = z0; zz <= z1; zz++) for (let xx = x0; xx <= x1; xx++) if (solid(xx, yy, zz)) return true;
  return false;
}
function slideAxis(b, dx, dz) {
  const nx = b.x + dx, nz = b.z + dz;
  if (!bodyHits(b, nx, b.y, nz)) { b.x = nx; b.z = nz; return; }
  // one block high? walk up it like a stair
  if (b.onGround) {
    const up = Math.floor(b.y + 0.001) + 1;
    if (!bodyHits(b, b.x, up, b.z) && !bodyHits(b, nx, up, nz)) { b.stepLag += up - b.y; b.y = up; b.x = nx; b.z = nz; return; }
  }
  let ok = 0, f = 0.5;
  for (let i = 0; i < 3; i++) { if (!bodyHits(b, b.x + dx * (ok + f), b.y, b.z + dz * (ok + f))) ok += f; f *= 0.5; }
  b.x += dx * ok; b.z += dz * ok;
  if (dx) b.vx = 0; else b.vz = 0;
  b.hitWall = true;
}
function moveBody(b, dt) {
  b.hitWall = false;
  b.vy = Math.max(-70, b.vy - GRAV * dt);
  if (b.vx) slideAxis(b, b.vx * dt, 0);
  if (b.vz) slideAxis(b, 0, b.vz * dt);
  const ny = b.y + b.vy * dt;
  b.onGround = false;
  if (bodyHits(b, b.x, ny, b.z)) {
    if (b.vy < 0) {
      const top = Math.floor(ny + 0.001) + 1;
      if (!bodyHits(b, b.x, top, b.z)) b.y = top;
      b.onGround = true;
    } else {
      const cap = Math.floor(ny + b.h) - b.h - 0.002;
      if (cap > b.y && !bodyHits(b, b.x, cap, b.z)) b.y = cap;
    }
    b.vy = 0;
  } else b.y = ny;
  if (b.y < 0) { b.y = 0; b.vy = 0; b.onGround = true; }
}
// accelerate a body toward a wished horizontal velocity
function steer(b, wx, wz, dt) {
  const rate = b.onGround ? 12 : 2.5, f = Math.min(1, rate * dt);
  b.vx += (wx - b.vx) * f; b.vz += (wz - b.vz) * f;
}
function aimDir(yaw, pitch, out) {
  const cp = Math.cos(pitch);
  out[0] = -Math.sin(yaw) * cp; out[1] = Math.sin(pitch); out[2] = -Math.cos(yaw) * cp;
  return out;
}

// ---------- spawning ----------
function columnClear(x, z) {
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) for (let y = 0; y < 4; y++) if (solid(x + dx, y, z + dz)) return false;
  return true;
}
function findClear(x, z) {
  for (let r = 0; r < 12; r++) for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
    if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
    if (columnClear(x + dx, z + dz)) return [x + dx, z + dz];
  }
  return [x, z];
}
function enemiesOf(who) {
  const list = [];
  if (who !== me && me.inGame && me.alive) list.push(me);
  for (const r of remotes.values()) if (r.inGame && r.alive && r !== who) list.push(r);
  if (botsOn) for (const b of bots) if (b.alive && b !== who) list.push(b);
  return list;
}
function pickSpawn(who) {
  const foes = enemiesOf(who);
  let best = null, bestScore = -1;
  for (const s of curMap.spawns) {
    let near = 200;
    for (const f of foes) near = Math.min(near, Math.hypot(posX(f) - s[0], posZ(f) - s[1]));
    const score = Math.min(near, 60) + Math.random() * 18;
    if (score > bestScore) { bestScore = score; best = s; }
  }
  return findClear(best[0], best[1]);
}
const posX = t => (t.remote ? t.rx : t.x), posY = t => (t.remote ? t.ry : t.y), posZ = t => (t.remote ? t.rz : t.z);

function spawnMe() {
  const s = pickSpawn(me);
  me.x = s[0] + 0.5; me.z = s[1] + 0.5; me.y = 0; me.vx = me.vy = me.vz = 0; me.stepLag = 0;
  me.hp = 100; me.alive = true; me.protectUntil = NOW + 1.6;
  me.yaw = Math.atan2(-(SX / 2 - me.x), -(SZ / 2 - me.z)); me.pitch = 0;
  me.weapon = 1; me.fireT = 0; me.reloadT = 0; me.switchT = 0.2;
  refillAmmo();
}

// ---------- agent models ----------
const skinMat = new T.MeshLambertMaterial({ color: 0xe0b48c }), darkMat = new T.MeshLambertMaterial({ color: 0x1d1f24 }), shirtMat = new T.MeshLambertMaterial({ color: 0xf2efe6 });
const suitMats = AGENT_COLORS.map(c => new T.MeshLambertMaterial({ color: c }));
function makeTag(text, colorIdx) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const g = c.getContext('2d');
  g.font = '700 34px "Chakra Petch", "Arial Narrow", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 7; g.strokeStyle = 'rgba(0,0,0,.85)'; g.strokeText(text, 128, 34);
  g.fillStyle = hex(AGENT_COLORS[colorIdx % 8]); g.fillText(text, 128, 34);
  const tex = new T.CanvasTexture(c);
  const sp = new T.Sprite(new T.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  sp.scale.set(3.6, 0.9, 1); sp.position.y = 4.35;
  return sp;
}
function makeAgent(colorIdx, label) {
  const g = new T.Group(), suit = suitMats[colorIdx % 8];
  const part = (w, h, d, mat, x, y, z, parent) => { const m = new T.Mesh(boxGeo, mat); m.scale.set(w, h, d); m.position.set(x, y, z); (parent || g).add(m); return m; };
  const hipL = new T.Group(), hipR = new T.Group(), armL = new T.Group(), armR = new T.Group();
  hipL.position.set(-0.28, 1.5, 0); hipR.position.set(0.28, 1.5, 0); armL.position.set(-0.72, 2.75, 0); armR.position.set(0.72, 2.75, 0);
  g.add(hipL, hipR, armL, armR);
  part(0.44, 1.5, 0.46, darkMat, 0, -0.75, 0, hipL); part(0.44, 1.5, 0.46, darkMat, 0, -0.75, 0, hipR);
  part(1.12, 1.3, 0.62, suit, 0, 2.15, 0); part(0.3, 0.9, 0.06, shirtMat, 0, 2.3, -0.31); part(0.1, 0.7, 0.07, darkMat, 0, 2.3, -0.34);
  part(0.62, 0.62, 0.62, skinMat, 0, 3.13, 0); part(0.68, 0.2, 0.68, darkMat, 0, 3.5, 0.02);
  part(0.3, 1.15, 0.32, suit, 0, -0.55, 0, armL); part(0.3, 1.15, 0.32, suit, 0, -0.55, 0, armR);
  part(0.18, 0.95, 0.24, darkMat, 0, -1.45, -0.02, armR);
  const tag = makeTag(label, colorIdx);
  g.add(tag);
  g.userData = { hipL, hipR, armL, armR, tag, phase: 0, fall: 0 };
  g.visible = false;
  scene.add(g);
  return g;
}
function disposeAgent(g) { scene.remove(g); const t = g.userData.tag; if (t) { t.material.map.dispose(); t.material.dispose(); } }
function poseAgent(g, x, y, z, yaw, pitch, speed, alive, dt) {
  const u = g.userData;
  g.position.set(x, y, z);
  g.rotation.y = yaw;
  u.fall = alive ? 0 : Math.min(1, u.fall + dt * 3.2);
  g.rotation.x = -u.fall * 1.5;
  if (u.fall > 0) g.position.y = y + u.fall * 0.3;
  u.phase += speed * dt * 0.75;
  const sw = Math.sin(u.phase) * clamp(speed / RUN_SPEED, 0, 1) * 0.9;
  u.hipL.rotation.x = sw; u.hipR.rotation.x = -sw; u.armL.rotation.x = -sw * 0.8;
  u.armR.rotation.x = Math.PI / 2 + pitch;
  u.tag.visible = alive && Math.hypot(x - cam.position.x, z - cam.position.z) > 5;   // no giant label in your face
}

// ---------- held weapon (drawn over the world) ----------
const vmGuns = [];
const vmFlash = new T.Mesh(boxGeo, new T.MeshBasicMaterial({ color: 0xffe08a }));
(function buildGuns() {
  const metal = new T.MeshLambertMaterial({ color: 0x2b2e35 }), steelM = new T.MeshLambertMaterial({ color: 0x6d7682 }), woodM = new T.MeshLambertMaterial({ color: 0x7a5632 }), olive = new T.MeshLambertMaterial({ color: 0x4d5a3a }), sleeve = new T.MeshLambertMaterial({ color: 0x1d1f24 });
  const mk = (grp, w, h, d, mat, x, y, z) => { const m = new T.Mesh(boxGeo, mat); m.scale.set(w, h, d); m.position.set(x, y, z); grp.add(m); };
  const defs = [
    g => { mk(g, 0.07, 0.09, 0.34, metal, 0, 0, -0.1); mk(g, 0.05, 0.05, 0.22, steelM, 0, 0.01, -0.36); mk(g, 0.07, 0.16, 0.08, woodM, 0, -0.11, 0.02); g.userData.tip = -0.5; },
    g => { mk(g, 0.08, 0.11, 0.5, metal, 0, 0, -0.15); mk(g, 0.04, 0.04, 0.2, steelM, 0, 0.01, -0.48); mk(g, 0.06, 0.26, 0.07, metal, 0, -0.17, -0.12); mk(g, 0.07, 0.15, 0.08, metal, 0, -0.11, 0.06); mk(g, 0.05, 0.06, 0.22, metal, 0, 0.0, 0.2); g.userData.tip = -0.62; },
    g => { mk(g, 0.07, 0.08, 0.74, steelM, 0, 0.02, -0.28); mk(g, 0.09, 0.09, 0.3, woodM, 0, -0.05, -0.32); mk(g, 0.08, 0.13, 0.3, woodM, 0, -0.04, 0.2); g.userData.tip = -0.7; },
    g => { mk(g, 0.17, 0.17, 0.95, olive, 0, 0.03, -0.15); mk(g, 0.2, 0.2, 0.12, metal, 0, 0.03, -0.62); mk(g, 0.2, 0.2, 0.1, metal, 0, 0.03, 0.3); mk(g, 0.06, 0.16, 0.07, metal, 0, -0.12, -0.05); g.userData.tip = -0.72; },
    g => { mk(g, 0.14, 0.17, 0.14, olive, 0, 0, -0.2); mk(g, 0.06, 0.06, 0.06, steelM, 0, 0.11, -0.2); g.userData.tip = -0.3; }
  ];
  for (const d of defs) {
    const g = new T.Group();
    d(g);
    mk(g, 0.11, 0.11, 0.3, sleeve, 0.02, -0.15, 0.22);
    g.scale.setScalar(0.64);
    g.visible = false; vmScene.add(g); vmGuns.push(g);
  }
  vmFlash.scale.set(0.12, 0.12, 0.12); vmFlash.visible = false; vmScene.add(vmFlash);
})();
function updateViewModel(dt) {
  const show = me.inGame && me.alive;
  for (let i = 0; i < vmGuns.length; i++) vmGuns[i].visible = show && i === me.weapon;
  vmFlash.visible = false;
  if (!show) return;
  const g = vmGuns[me.weapon];
  me.kick = Math.max(0, me.kick - dt * 6);
  const sp = Math.hypot(me.vx, me.vz);
  if (me.onGround) me.bob += sp * dt * 0.8;
  const bobX = Math.cos(me.bob * 0.5) * 0.012 * Math.min(1, sp / 8), bobY = Math.abs(Math.sin(me.bob * 0.5)) * 0.016 * Math.min(1, sp / 8);
  const w = WEAPONS[me.weapon];
  let dip = 0;
  if (me.switchT > 0) dip = me.switchT / 0.2;
  else if (me.reloadT > 0) dip = Math.sin(clamp(1 - me.reloadT / w.reload, 0, 1) * Math.PI) * 0.9;
  g.position.set(0.25 + bobX, -0.23 - bobY - dip * 0.3, -0.8 + me.kick * 0.09);
  g.rotation.set(me.kick * 0.16 - dip * 0.5, 0, 0);
  if (me.flashT > 0) {
    me.flashT -= dt;
    vmFlash.visible = true;
    vmFlash.position.set(0.25 + bobX, -0.217 - bobY, -0.8 + (g.userData.tip - 0.06) * 0.64);
    vmFlash.rotation.z = Math.random() * 3;
  }
}

// ---------- shooting ----------
const SHOT = { ex: 0, ey: 0, ez: 0, target: null, head: false };
const tmpDir = [0, 0, 0];
function rayBox(ox, oy, oz, dx, dy, dz, x0, y0, z0, x1, y1, z1) {
  let t0 = 0, t1 = 1e9;
  if (Math.abs(dx) < 1e-9) { if (ox < x0 || ox > x1) return -1; } else { let a = (x0 - ox) / dx, b = (x1 - ox) / dx; if (a > b) { const s = a; a = b; b = s; } t0 = Math.max(t0, a); t1 = Math.min(t1, b); if (t0 > t1) return -1; }
  if (Math.abs(dy) < 1e-9) { if (oy < y0 || oy > y1) return -1; } else { let a = (y0 - oy) / dy, b = (y1 - oy) / dy; if (a > b) { const s = a; a = b; b = s; } t0 = Math.max(t0, a); t1 = Math.min(t1, b); if (t0 > t1) return -1; }
  if (Math.abs(dz) < 1e-9) { if (oz < z0 || oz > z1) return -1; } else { let a = (z0 - oz) / dz, b = (z1 - oz) / dz; if (a > b) { const s = a; a = b; b = s; } t0 = Math.max(t0, a); t1 = Math.min(t1, b); if (t0 > t1) return -1; }
  return t0;
}
// One bullet. Breaks glass on the way, damages the block it stops in, reports who it hit.
function shootRay(shooter, ox, oy, oz, dx, dy, dz, bdmg) {
  let limit = 170, hitCell = -1, type = 0;
  for (let pass = 0; pass < 4; pass++) {
    const r = voxelRay(ox, oy, oz, dx, dy, dz, limit);
    if (!r) break;
    if (r.type === GLASS) { destroyCell(r.cell, 1, ox, oy, oz, 9); continue; }
    limit = r.t; hitCell = r.cell; type = r.type; break;
  }
  let best = limit, target = null, head = false;
  for (const t of enemiesOf(shooter)) {
    const px = posX(t), py = posY(t), pz = posZ(t);
    const tb = rayBox(ox, oy, oz, dx, dy, dz, px - 0.62, py, pz - 0.62, px + 0.62, py + 2.85, pz + 0.62);
    const th = rayBox(ox, oy, oz, dx, dy, dz, px - 0.36, py + 2.85, pz - 0.36, px + 0.36, py + 3.55, pz + 0.36);
    if (th >= 0 && th < best) { best = th; target = t; head = true; }
    if (tb >= 0 && tb < best) { best = tb; target = t; head = false; }
  }
  SHOT.ex = ox + dx * best; SHOT.ey = oy + dy * best; SHOT.ez = oz + dz * best; SHOT.target = target; SHOT.head = head;
  if (target) { if (target !== me) puff(SHOT.ex, SHOT.ey, SHOT.ez, 4, 0xc22a2a, { speed: 3, size: 0.35, life: 0.35, grav: 14 }); }
  else if (hitCell >= 0 || type) {
    const col = type ? BT[type].col : 0x777777;
    puff(SHOT.ex - dx * 0.15, SHOT.ey - dy * 0.15, SHOT.ez - dz * 0.15, 3, col, { speed: 2.5, size: 0.3, life: 0.4, grav: 10 });
    if (hitCell >= 0 && type !== STEEL) {
      cellDmg[hitCell] += bdmg;
      if (cellDmg[hitCell] >= BT[type].hp) {
        destroyCell(hitCell, 1, SHOT.ex - dx * 0.6, SHOT.ey - dy * 0.6, SHOT.ez - dz * 0.6, 7);
        if (type === BARREL) queueBoom(shooter, (hitCell % SX) + 0.5, ((hitCell / LAYER) | 0) + 0.5, (((hitCell / SX) | 0) % SZ) + 0.5, BLAST.barrel, 0.05);
      } else tintCell(hitCell);
    }
  }
  return SHOT;
}

function startReload() {
  const w = WEAPONS[me.weapon], a = me.ammo[me.weapon];
  if (me.reloadT > 0 || a.clip >= w.clip || a.res <= 0) return;
  me.reloadT = w.reload;
  if (!w.proj) sfx('reload');
}
function switchWeapon(i) {
  if (i === me.weapon || i < 0 || i >= WEAPONS.length || !me.alive) return;
  me.lastWeapon = me.weapon; me.weapon = i; me.reloadT = 0; me.switchT = 0.2; me.fireT = Math.max(me.fireT, 0.2);
  const a = me.ammo[i];
  if (a.clip <= 0 && a.res > 0) me.reloadT = WEAPONS[i].reload;
}
function fireWeapon() {
  const w = WEAPONS[me.weapon], a = me.ammo[me.weapon];
  if (a.clip <= 0) { if (a.res > 0) startReload(); else if (!me.dryAt || NOW > me.dryAt) { me.dryAt = NOW + 0.4; sfx('dry'); } return; }
  a.clip--; me.fireT = w.rate; me.kick = Math.min(1.5, me.kick + w.kick); me.flashT = w.proj ? 0 : 0.045;
  me.protectUntil = 0;
  const ox = me.x, oy = me.y + EYE, oz = me.z;
  sfx(w.snd, undefined, undefined, undefined, 0.7);
  if (w.proj) {
    aimDir(me.yaw, me.pitch, tmpDir);
    const sp = w.proj === 'rocket' ? 62 : 30, lift = w.proj === 'nade' ? 7 : 0;
    const p = spawnProjectile(me, w.proj, ox + tmpDir[0] * 1.3, oy + tmpDir[1] * 1.3 - 0.25, oz + tmpDir[2] * 1.3, tmpDir[0] * sp + me.vx * 0.5, tmpDir[1] * sp + lift, tmpDir[2] * sp + me.vz * 0.5, 0);
    netEvent(['p', p.id, w.proj === 'rocket' ? 0 : 1, Math.round(p.x * 10), Math.round(p.y * 10), Math.round(p.z * 10), Math.round(p.vx * 10), Math.round(p.vy * 10), Math.round(p.vz * 10)]);
  } else {
    const ends = [], tally = new Map();
    const rx = Math.cos(me.yaw), rz = -Math.sin(me.yaw);
    const mx = ox + rx * 0.45, my = oy - 0.4, mz = oz + rz * 0.45;
    let hitAny = false, headAny = false;
    for (let k = 0; k < w.pellets; k++) {
      aimDir(me.yaw + rnd(-w.spread, w.spread), me.pitch + rnd(-w.spread, w.spread) * 0.8, tmpDir);
      const s = shootRay(me, ox, oy, oz, tmpDir[0], tmpDir[1], tmpDir[2], w.bdmg);
      tracer(mx + tmpDir[0] * 1.2, my + tmpDir[1] * 1.2, mz + tmpDir[2] * 1.2, s.ex, s.ey, s.ez);
      ends.push(Math.round(s.ex * 10), Math.round(s.ey * 10), Math.round(s.ez * 10));
      if (s.target) {
        const dmg = Math.round(w.dmg * (s.head ? w.head : 1));
        hitAny = true; headAny = headAny || s.head;
        if (s.target.remote) tally.set(s.target.peer, (tally.get(s.target.peer) || 0) + dmg);
        else hurt(s.target, dmg, me, w.id);
      }
    }
    const hits = [];
    tally.forEach((v, k) => hits.push(k, v));
    netEvent(['f', me.weapon, Math.round(mx * 10), Math.round(my * 10), Math.round(mz * 10), ends, hits]);
    if (hitAny) { me.hitFlash = headAny ? 0.3 : 0.18; sfx('hit'); }
  }
  if (a.clip <= 0 && a.res > 0) me.reloadT = w.reload + (w.proj ? 0 : 0.1);
}

// ---------- damage and death ----------
function nameOf(t) { return t ? t.name : ''; }
// apply damage to a local body (me or a bot). Remote players apply their own from the event stream.
function hurt(target, dmg, attacker, cause) {
  if (!target.alive) return;
  if (target === me) {
    if (NOW < me.protectUntil || G.state !== 'play') return;
    me.hp -= dmg; me.hurtFlash = Math.min(1, me.hurtFlash + dmg / 45); sfx('hurt');
    if (me.hp <= 0) killMe(attacker, cause);
  } else if (target.bot) {
    target.hp -= dmg; target.alertT = NOW + 3;
    if (target.hp <= 0) {
      target.alive = false; target.d++; target.respawnAt = NOW + 3.5;
      if (attacker && attacker !== target) { attacker.k++; if (attacker === me) { me.hitFlash = 0.5; me.killFlash = 0.5; sfx('kill'); } }
      feedKill(attacker && attacker !== target ? nameOf(attacker) : '', target.name, cause, attacker === me);
    }
  }
}
function killMe(attacker, cause) {
  me.hp = 0; me.alive = false; me.d++; me.respawnAt = NOW + 3.2; me.reloadT = 0;
  const self = !attacker || attacker === me;
  me.killedBy = self ? (cause === 'crush' ? 'Crushed by falling debris' : 'Caught in your own blast') : 'Taken out by ' + nameOf(attacker);
  if (attacker && attacker.bot) attacker.k++;
  netEvent(['k', attacker && attacker.remote ? attacker.peer : self ? '' : 'bot', cause]);
  feedKill(self ? '' : nameOf(attacker), me.name, cause, true);
  shakeAmt = Math.min(1.5, shakeAmt + 0.6);
}
// called for every falling block: being under a collapsing roof hurts
function crushCheck(x, y, z) {
  if (!me.inGame || !me.alive || NOW < me.crushAt) return;
  if (Math.abs(x - me.x) < 1.0 && Math.abs(z - me.z) < 1.0 && y > me.y + 0.5 && y < me.y + BODY_H + 0.6) { me.crushAt = NOW + 0.3; hurt(me, 34, null, 'crush'); }
  if (botsOn) for (const b of bots) if (b.alive && Math.abs(x - b.x) < 1 && Math.abs(z - b.z) < 1 && y > b.y + 0.5 && y < b.y + BODY_H + 0.6 && NOW > (b.crushAt || 0)) { b.crushAt = NOW + 0.3; hurt(b, 34, null, 'crush'); }
}

// ---------- projectiles ----------
const projs = [];
let projSeq = 1;
const rocketMat = new T.MeshLambertMaterial({ color: 0x4d5a3a }), nadeMat = new T.MeshLambertMaterial({ color: 0x2c3a22 });
function spawnProjectile(owner, kind, x, y, z, vx, vy, vz, id) {
  const mesh = new T.Mesh(boxGeo, kind === 'rocket' ? rocketMat : nadeMat);
  if (kind === 'rocket') mesh.scale.set(0.3, 0.3, 1); else mesh.scale.set(0.36, 0.36, 0.36);
  mesh.position.set(x, y, z); scene.add(mesh);
  const p = { owner, kind, x, y, z, vx, vy, vz, age: 0, id: id || projSeq++, mesh, stuck: false };
  projs.push(p);
  return p;
}
function removeProjectile(i) { scene.remove(projs[i].mesh); projs.splice(i, 1); }
function clearProjectiles() { for (const p of projs) scene.remove(p.mesh); projs.length = 0; }
function nearBody(p) {
  for (const t of enemiesOf(p.owner)) {
    const dx = posX(t) - p.x, dz = posZ(t) - p.z, dy = posY(t) + 1.8 - p.y;
    if (dx * dx + dz * dz < 0.9 && Math.abs(dy) < 2) return true;
  }
  return false;
}
function updateProjectiles(dt) {
  for (let i = projs.length - 1; i >= 0; i--) {
    const p = projs[i];
    const local = !p.owner.remote;
    p.age += dt;
    let hit = false;
    if (!p.stuck) {
      const n = p.kind === 'rocket' ? 5 : 2, h = dt / n;
      for (let s = 0; s < n && !hit; s++) {
        if (p.kind === 'nade') {
          p.vy -= 30 * h;
          const nx = p.x + p.vx * h; if (solidAt(nx, p.y, p.z)) { p.vx *= -0.45; if (Math.abs(p.vx) > 4) sfx('bounce', p.x, p.y, p.z); } else p.x = nx;
          const nz = p.z + p.vz * h; if (solidAt(p.x, p.y, nz)) { p.vz *= -0.45; if (Math.abs(p.vz) > 4) sfx('bounce', p.x, p.y, p.z); } else p.z = nz;
          const ny = p.y + p.vy * h;
          if (ny < 0.18 || solidAt(p.x, ny - 0.18, p.z) || solidAt(p.x, ny + 0.18, p.z)) { if (Math.abs(p.vy) > 5) sfx('bounce', p.x, p.y, p.z); p.vy *= -0.4; p.vx *= 0.72; p.vz *= 0.72; if (Math.abs(p.vy) < 1.5) p.vy = 0; }
          else p.y = ny;
        } else {
          p.x += p.vx * h; p.y += p.vy * h; p.z += p.vz * h;
          if (p.y < 0.1 || solidAt(p.x, p.y, p.z) || (local && nearBody(p))) { hit = true; p.x -= p.vx * h * 0.6; p.y -= p.vy * h * 0.6; p.z -= p.vz * h * 0.6; }
        }
      }
    }
    p.mesh.position.set(p.x, p.y, p.z);
    if (p.kind === 'rocket') {
      p.mesh.rotation.set(0, 0, 0); p.mesh.lookAt(p.x + p.vx, p.y + p.vy, p.z + p.vz);
      if (!p.stuck) puff(p.x, p.y, p.z, 1, 0xbbbbbb, { speed: 0.6, size: 0.7, life: 0.5, grav: -1, grow: 1.5, alpha: 0.5 });
    } else { p.mesh.rotation.x += dt * 9; p.mesh.rotation.z += dt * 6; }
    if (local) {
      if (hit || p.age > (p.kind === 'nade' ? 1.9 : 4)) { const o = p.owner, k = p.kind, id = p.id, x = p.x, y = p.y, z = p.z; removeProjectile(i); explodeLocal(o, x, y, z, BLAST[k], id); }
    } else {
      if (hit) { p.stuck = true; p.mesh.visible = false; }   // wait for the owner's explosion event
      if (p.age > 6) removeProjectile(i);
    }
  }
}

// ---------- explosions ----------
const booms = [];
function queueBoom(owner, x, y, z, r, delay) { booms.push({ at: NOW + delay, owner, x, y, z, r }); }
function processBooms() {
  for (let i = booms.length - 1; i >= 0; i--) if (NOW >= booms[i].at) { const b = booms[i]; booms.splice(i, 1); explodeLocal(b.owner, b.x, b.y, b.z, b.r, 0); }
}
// An explosion this browser is responsible for (mine, or a bot's): breaks blocks, deals damage, tells everyone.
function explodeLocal(owner, x, y, z, r, pid) {
  const x0 = Math.max(0, Math.floor(x - r)), x1 = Math.min(SX - 1, Math.floor(x + r)), y0 = Math.max(0, Math.floor(y - r)), y1 = Math.min(SY - 1, Math.floor(y + r)), z0 = Math.max(0, Math.floor(z - r)), z1 = Math.min(SZ - 1, Math.floor(z + r));
  for (let cy = y0; cy <= y1; cy++) for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
    const c = cx + cz * SX + cy * LAYER, t = blk[c];
    if (!t || t === STEEL) continue;
    const d = Math.hypot(cx + 0.5 - x, cy + 0.5 - y, cz + 0.5 - z);
    if (d > r) continue;
    destroyCell(c, 1, x, y, z, 11 + (r - d) * 3);
    if (t === BARREL && d > 1.6) queueBoom(owner, cx + 0.5, cy + 0.5, cz + 0.5, BLAST.barrel, rnd(0.1, 0.3));
  }
  const R = r * 1.9, hits = [];
  const victims = [];
  if (me.inGame && me.alive) victims.push(me);
  for (const t of remotes.values()) if (t.inGame && t.alive) victims.push(t);
  if (botsOn) for (const b of bots) if (b.alive) victims.push(b);
  for (const t of victims) {
    const tx = posX(t), ty = posY(t) + 1.8, tz = posZ(t);
    const d = Math.hypot(tx - x, ty - y, tz - z);
    if (d >= R) continue;
    let dmg = 125 * (1 - d / R);
    if (!clearLine(x, y, z, tx, ty, tz)) dmg *= 0.3;          // a wall that survived the blast shields you
    if (t === owner) dmg *= 0.55;
    dmg = Math.round(dmg);
    if (dmg < 1) continue;
    if (t.remote) { if (owner === me) hits.push(t.peer, dmg); }
    else hurt(t, dmg, owner, 'blast');
    if (owner === me && t !== me) me.hitFlash = 0.2;
  }
  if (owner === me) netEvent(['x', pid || 0, Math.round(x * 10), Math.round(y * 10), Math.round(z * 10), Math.round(r * 10), hits]);
  boomFx(x, y, z, r);
}

// ---------- bots: only there when nobody else is ----------
const BOT_NAMES = ['Agent Sable', 'Agent Moth', 'Agent Quill'];
const bots = [];
let botsOn = false;
function makeBots() {
  for (let i = 0; i < BOT_NAMES.length; i++) {
    const color = (me.color + 2 + i * 2) % 8;
    bots.push({ bot: true, name: BOT_NAMES[i], color, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, hw: BODY_HW, h: BODY_H, onGround: false, hitWall: false, stepLag: 0,
      yaw: 0, pitch: 0, hp: 100, alive: false, k: 0, d: 0, respawnAt: i * 1.5, tx: 40, tz: 40, wanderUntil: 0, think: 0, strafe: 1, adv: 0, shotAt: 0, burst: 0,
      rocketAt: 6 + i * 4, reactAt: 0, crushAt: 0, seenAt: -9, lastX: 0, lastZ: 0, stuck: 0, px: 0, pz: 0, jumpAt: 0, alertT: 0, speed: 0, model: makeAgent(color, BOT_NAMES[i]) });
  }
}
function setBots(on) {
  if (on === botsOn) return;
  botsOn = on;
  for (const b of bots) { b.alive = false; b.respawnAt = NOW + 1 + Math.random() * 2; b.model.visible = false; if (!on) { b.k = 0; b.d = 0; } }
}
function spawnBot(b) {
  const s = pickSpawn(b);
  b.x = s[0] + 0.5; b.z = s[1] + 0.5; b.y = 0; b.vx = b.vy = b.vz = 0; b.hp = 100; b.alive = true; b.seenAt = -9; b.wanderUntil = 0; b.stuck = 0; b.px = b.x; b.pz = b.z;
  b.rocketAt = NOW + rnd(5, 11);
}
function botShoot(b, tx, ty, tz) {
  const ox = b.x, oy = b.y + EYE, oz = b.z;
  let dx = tx - ox, dy = ty - oy, dz = tz - oz; const d = Math.hypot(dx, dy, dz) || 1;
  dx = dx / d + rnd(-0.055, 0.055); dy = dy / d + rnd(-0.05, 0.05); dz = dz / d + rnd(-0.055, 0.055);
  const n = Math.hypot(dx, dy, dz); dx /= n; dy /= n; dz /= n;
  const s = shootRay(b, ox, oy, oz, dx, dy, dz, 9);
  tracer(ox + dx * 1.2, oy - 0.3 + dy * 1.2, oz + dz * 1.2, s.ex, s.ey, s.ez);
  sfx('smg', ox, oy, oz, 0.8);
  if (s.target === me) hurt(me, s.head ? 11 : 7, b, 'smg');
}
function updateBots(dt) {
  if (!botsOn) return;
  for (const b of bots) {
    if (!b.alive) {
      b.speed = 0;
      poseAgent(b.model, b.x, b.y, b.z, b.yaw, 0, 0, false, dt);
      if (NOW >= b.respawnAt && G.state === 'play') { spawnBot(b); b.model.visible = true; }
      continue;
    }
    const ex = b.x, ey = b.y + EYE, ez = b.z;
    const mx = me.x, my = me.y + 2, mz = me.z;
    const dist = Math.hypot(mx - ex, mz - ez);
    const sees = me.inGame && me.alive && dist < 95 && clearLine(ex, ey, ez, mx, my, mz);
    let wantYaw = b.yaw, fx = 0, fz = 0;
    if (sees) {
      b.seenAt = NOW; b.lastX = mx; b.lastZ = mz;
      wantYaw = Math.atan2(-(mx - ex), -(mz - ez));
      b.pitch = Math.atan2(my - ey, dist);
      if (NOW > b.think) { b.think = NOW + rnd(0.5, 1.3); b.strafe = Math.random() < 0.5 ? -1 : 1; b.adv = dist > 30 ? 1 : dist < 12 ? -1 : 0; }
      const fwx = -Math.sin(b.yaw), fwz = -Math.cos(b.yaw), rtx = Math.cos(b.yaw), rtz = -Math.sin(b.yaw);
      fx = fwx * b.adv + rtx * b.strafe * 0.8; fz = fwz * b.adv + rtz * b.strafe * 0.8;
      const facing = Math.abs(angDiff(b.yaw, wantYaw)) < 0.25;
      if (facing && G.state === 'play' && NOW > b.shotAt && NOW - b.reactAt > 0.35) {
        if (NOW > b.rocketAt && dist > 14 && dist < 70) {
          b.rocketAt = NOW + rnd(7, 13); b.shotAt = NOW + 0.8;
          const d3 = Math.hypot(mx - ex, me.y + 0.4 - ey, mz - ez) || 1;
          spawnProjectile(b, 'rocket', ex + (mx - ex) / d3 * 1.3, ey - 0.2, ez + (mz - ez) / d3 * 1.3, (mx - ex) / d3 * 55 + rnd(-3, 3), (me.y + 0.4 - ey) / d3 * 55, (mz - ez) / d3 * 55 + rnd(-3, 3), 0);
          sfx('launch', ex, ey, ez);
        } else {
          botShoot(b, mx, my + rnd(-0.6, 0.9), mz);
          b.burst++;
          if (b.burst >= 5) { b.burst = 0; b.shotAt = NOW + rnd(0.6, 1.2); } else b.shotAt = NOW + 0.13;
        }
      }
    } else {
      b.reactAt = NOW; b.pitch = 0;
      const chase = NOW - b.seenAt < 5;
      if (chase) { b.tx = b.lastX; b.tz = b.lastZ; }
      else if (NOW > b.wanderUntil || Math.hypot(b.tx - b.x, b.tz - b.z) < 2.5) {
        // head for a random open spot somewhere on the map
        for (let tries = 0; tries < 8; tries++) {
          const wx = Math.floor(rnd(4, SX - 4)), wz = Math.floor(rnd(4, SZ - 4));
          if (columnClear(wx, wz)) { b.tx = wx + 0.5; b.tz = wz + 0.5; break; }
        }
        b.wanderUntil = NOW + rnd(6, 11);
      }
      const dx = b.tx - b.x, dz = b.tz - b.z, d = Math.hypot(dx, dz) || 1;
      if (d > 1.5) { fx = dx / d; fz = dz / d; wantYaw = Math.atan2(-dx, -dz); }
    }
    b.yaw += clamp(angDiff(b.yaw, wantYaw), -5.5 * dt, 5.5 * dt);
    const fl = Math.hypot(fx, fz);
    if (fl > 0.01) steer(b, fx / fl * RUN_SPEED * 0.72, fz / fl * RUN_SPEED * 0.72, dt); else steer(b, 0, 0, dt);
    moveBody(b, dt);
    if (b.hitWall && b.onGround && NOW > b.jumpAt) { b.vy = JUMP_V; b.jumpAt = NOW + 0.5; }
    // stuck? first try somewhere else, then make a door
    if (((frameNo + b.color) & 31) === 0) {
      const moved = Math.hypot(b.x - b.px, b.z - b.pz); b.px = b.x; b.pz = b.z;
      if (fl > 0.01 && moved < 0.8) b.stuck++; else b.stuck = 0;
      if (b.stuck === 2) { b.wanderUntil = 0; b.seenAt = -9; b.strafe = -b.strafe; }
      if (b.stuck >= 4 && G.state === 'play') {
        b.stuck = 0;
        spawnProjectile(b, 'rocket', ex - Math.sin(b.yaw) * 1.3, ey - 0.6, ez - Math.cos(b.yaw) * 1.3, -Math.sin(b.yaw) * 50, -3, -Math.cos(b.yaw) * 50, 0);
        sfx('launch', ex, ey, ez);
      }
    }
    b.speed = Math.hypot(b.vx, b.vz);
    b.stepLag = 0;
    poseAgent(b.model, b.x, b.y, b.z, b.yaw, b.pitch, b.speed, true, dt);
  }
}

// ---------- pads ----------
function updatePads(dt) {
  for (const p of pads) {
    const ready = NOW >= p.readyAt;
    p.icon.visible = ready;
    p.icon.rotation.y += dt * 2; p.icon.position.y = 1.5 + Math.sin(NOW * 3 + p.x) * 0.2;
    if (!ready || !me.inGame || !me.alive) continue;
    if (Math.abs(me.x - p.x) < 1.6 && Math.abs(me.z - p.z) < 1.6 && me.y < 2) {
      if (p.kind === 'hp') { if (me.hp >= 100) continue; me.hp = Math.min(100, me.hp + 60); }
      else {
        let need = false;
        me.ammo.forEach((a, i) => { if (a.res < WEAPONS[i].reserve || a.clip < WEAPONS[i].clip) need = true; });
        if (!need) continue;
        me.ammo.forEach((a, i) => { a.res = WEAPONS[i].reserve; a.clip = WEAPONS[i].clip; });
        me.reloadT = 0;
      }
      p.readyAt = NOW + 14; sfx('pickup');
    }
  }
}

// ---------- thumb help: touch players get aim friction, a gentle pull, and optional auto-fire ----------
const assist = { autoFire: true, target: null, lockT: 0, slow: 1, dist: 0 };
const ASSIST_CONE = 0.16;   // about nine degrees around the crosshair
function updateAssist(dt) {
  assist.slow = 1;
  if (!touchMode || !me.inGame || !me.alive || paused || G.state !== 'play') { assist.target = null; assist.lockT = 0; return; }
  aimDir(me.yaw, me.pitch, tmpDir);
  const ox = me.x, oy = me.y + EYE, oz = me.z;
  let best = null, bestAng = ASSIST_CONE, bestD = 0;
  for (const t of enemiesOf(me)) {
    const dx = posX(t) - ox, dy = posY(t) + 2.3 - oy, dz = posZ(t) - oz, d = Math.hypot(dx, dy, dz);
    if (d < 1 || d > 130) continue;
    const ang = Math.acos(clamp((dx * tmpDir[0] + dy * tmpDir[1] + dz * tmpDir[2]) / d, -1, 1));
    if (ang < bestAng) { bestAng = ang; best = t; bestD = d; }
  }
  if (best && !clearLine(ox, oy, oz, posX(best), posY(best) + 2.3, posZ(best))) best = null;
  if (!best) { assist.target = null; assist.lockT = 0; return; }
  assist.slow = 0.55;
  const dx = posX(best) - ox, dz = posZ(best) - oz;
  const pull = 0.9 * dt * (1 - bestAng / ASSIST_CONE);
  me.yaw += clamp(angDiff(me.yaw, Math.atan2(-dx, -dz)), -pull, pull);
  me.pitch += clamp(Math.atan2(posY(best) + 2.3 - oy, Math.hypot(dx, dz)) - me.pitch, -pull, pull);
  if (bestAng < Math.max(0.02, Math.atan2(0.7, bestD))) {
    if (assist.target === best) assist.lockT += dt; else { assist.target = best; assist.lockT = 0; }
    assist.dist = bestD;
  } else { assist.target = null; assist.lockT = 0; }
}
function autoFireNow(w) {
  if (!assist.autoFire || !assist.target || assist.lockT < 0.1) return false;
  if (w.proj === 'nade') return false;
  if (w.proj === 'rocket') return assist.dist > 16;
  return assist.dist < (w.id === 'shotgun' ? 30 : 130);
}

// ---------- me ----------
function updateMe(dt) {
  if (!me.alive) {
    if (NOW >= me.respawnAt && G.state === 'play') spawnMe();
    return;
  }
  const fwx = -Math.sin(me.yaw), fwz = -Math.cos(me.yaw), rtx = Math.cos(me.yaw), rtz = -Math.sin(me.yaw);
  let ix = inp.r - inp.l + inp.mx, iz = inp.f - inp.b + inp.mz;
  if (paused) { ix = 0; iz = 0; }
  const il = Math.hypot(ix, iz);
  if (il > 1) { ix /= il; iz /= il; }
  steer(me, (fwx * iz + rtx * ix) * RUN_SPEED, (fwz * iz + rtz * ix) * RUN_SPEED, dt);
  if (!paused && inp.jump && me.onGround) { me.vy = JUMP_V; me.onGround = false; }
  moveBody(me, dt);
  if (me.autoHop && me.hitWall && me.onGround && il > 0.3) me.vy = JUMP_V;
  me.stepLag *= Math.max(0, 1 - 14 * dt);
  if (me.fireT > 0) me.fireT -= dt;
  if (me.switchT > 0) me.switchT -= dt;
  if (me.reloadT > 0) {
    me.reloadT -= dt;
    if (me.reloadT <= 0) { const w = WEAPONS[me.weapon], a = me.ammo[me.weapon]; const n = Math.min(w.clip - a.clip, a.res); a.clip += n; a.res -= n; }
  }
  // semi-automatic weapons fire once per press; a press just before the gun is ready still counts
  const w = WEAPONS[me.weapon];
  if (inp.fire && !inp.fireHeld) { inp.fireHeld = true; inp.pressAt = NOW; }
  if (!inp.fire) inp.fireHeld = false;
  const want = inp.fire && (w.auto || NOW - inp.pressAt < 0.25) || (!w.auto && NOW - inp.pressAt < 0.2) || autoFireNow(w);
  if (!paused && want && G.state === 'play' && me.fireT <= 0 && me.reloadT <= 0 && me.switchT <= 0) { inp.pressAt = -9; fireWeapon(); }
}

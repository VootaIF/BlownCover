// world.js — the block grid, the three maps, destruction, structural collapse and flying debris.
// One grid unit is half a metre. A player is 3.5 units tall.

const SX = 80, SY = 16, SZ = 80, LAYER = SX * SZ, NCELL = LAYER * SY;
const STEEL = 1, CONC = 2, BRICK = 3, WOOD = 4, GLASS = 5, BARREL = 6, CONT = 7, BOOKS = 8;
// hp is how much bullet damage one block soaks before it breaks. Steel never breaks.
const BT = [null,
  { hp: 1e9, col: 0x59616b, tex: 'steel' },
  { hp: 60, col: 0x9a9a94, tex: 'concrete' },
  { hp: 42, col: 0xa5523c, tex: 'brick' },
  { hp: 20, col: 0xb98a4e, tex: 'wood' },
  { hp: 1, col: 0xcfeef5, tex: 'glass' },
  { hp: 8, col: 0xc0392b, tex: 'barrel' },
  { hp: 50, col: 0x2f7d6b, tex: 'container' },
  { hp: 14, col: 0x8c5a3a, tex: 'books' }];
const GRAV = 46;
const MAXSPAN = 8;   // how far a block may hang out sideways from something that reaches the ground

const blk = new Uint8Array(NCELL);        // block type per cell, 0 is air
const cellInst = new Int32Array(NCELL);   // which instance draws this cell
const cellBit = new Int32Array(NCELL);    // index of this cell in the shared "destroyed" bitfield
const cellDmg = new Float32Array(NCELL);  // damage this player has put into the cell so far
let bitCell = new Int32Array(0), bits = new Uint8Array(0), NB = 0;
let curMap = null, curMapId = 0, collapseAt = Infinity, bitsDirty = false;
const blockMeshes = [];
const blockMats = BT.map((t, i) => t ? new T.MeshLambertMaterial({ map: TEX[t.tex], transparent: i === GLASS, depthWrite: i !== GLASS }) : null);

function solid(x, y, z) {
  if (y < 0) return STEEL;
  if (y >= SY) return 0;
  if (x < 0 || z < 0 || x >= SX || z >= SZ) return STEEL;
  return blk[x + z * SX + y * LAYER];
}
function solidAt(px, py, pz) { return solid(Math.floor(px), Math.floor(py), Math.floor(pz)); }

// ---------- map building helpers ----------
const mb = {
  put(x, y, z, t) { if (x >= 0 && x < SX && z >= 0 && z < SZ && y >= 0 && y < SY) blk[x + z * SX + y * LAYER] = t; },
  box(x0, y0, z0, x1, y1, z1, t) { for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) mb.put(x, y, z, t); },
  ring(x0, z0, x1, z1, y0, y1, t) { mb.box(x0, y0, z0, x1, y1, z0, t); mb.box(x0, y0, z1, x1, y1, z1, t); mb.box(x0, y0, z0, x0, y1, z1, t); mb.box(x1, y0, z0, x1, y1, z1, t); },
  hole(x0, y0, z0, x1, y1, z1) { mb.box(x0, y0, z0, x1, y1, z1, 0); },
  // a staircase: column i is i+1 blocks tall, each step is wx by wz
  steps(x, z, dx, dz, n, wx, wz, t) { for (let i = 0; i < n; i++) mb.box(x + dx * i, 0, z + dz * i, x + dx * i + wx - 1, i, z + dz * i + wz - 1, t); },
  crate(x, y, z) { mb.box(x, y, z, x + 1, y + 1, z + 1, WOOD); },
  barrel(x, z, y) { y = y || 0; mb.put(x, y, z, BARREL); mb.put(x, y + 1, z, BARREL); },
  pillar(x, z, h, t) { mb.box(x, 0, z, x + 1, h - 1, z + 1, t || CONC); },
  // a shipping container with open ends you can run through
  tube(x, z, alongX, y0) {
    y0 = y0 || 0;
    if (alongX) { mb.box(x, y0, z, x + 11, y0 + 4, z, CONT); mb.box(x, y0, z + 4, x + 11, y0 + 4, z + 4, CONT); mb.box(x, y0 + 5, z, x + 11, y0 + 5, z + 4, CONT); }
    else { mb.box(x, y0, z, x, y0 + 4, z + 11, CONT); mb.box(x + 4, y0, z, x + 4, y0 + 4, z + 11, CONT); mb.box(x, y0 + 5, z, x + 4, y0 + 5, z + 11, CONT); }
  }
};

const MAPS = [
  {
    name: 'Bunker 9', sky: 0x1b2430, fog: [38, 165], floor: 'floorConcrete',
    spawns: [[4, 40], [76, 40], [40, 4], [40, 76], [4, 76], [76, 4], [75, 75], [22, 50], [57, 22], [30, 38], [48, 38]],
    pads: [['hp', 37.5, 44.5], ['hp', 65.5, 65.5], ['ammo', 11.5, 11.5], ['ammo', 68.5, 5.5]],
    build(b) {
      // headquarters: concrete shell, brick partition, four pillars holding the roof
      b.ring(26, 26, 53, 49, 0, 6, CONC);
      b.box(26, 7, 26, 53, 7, 49, CONC);
      b.box(40, 0, 27, 40, 6, 48, BRICK); b.hole(40, 0, 36, 40, 4, 38);
      b.pillar(33, 33, 7); b.pillar(33, 42, 7); b.pillar(46, 33, 7); b.pillar(46, 42, 7);
      b.hole(31, 0, 49, 33, 4, 49); b.hole(45, 0, 26, 47, 4, 26); b.hole(26, 0, 36, 26, 4, 38); b.hole(53, 0, 36, 53, 4, 38);
      b.box(42, 2, 49, 47, 4, 49, GLASS); b.box(30, 2, 26, 35, 4, 26, GLASS); b.box(26, 2, 42, 26, 4, 46, GLASS); b.box(53, 2, 29, 53, 4, 33, GLASS);
      b.barrel(28, 28); b.crate(50, 0, 46); b.crate(50, 2, 46); b.crate(48, 0, 46); b.box(29, 0, 44, 34, 1, 45, WOOD);
      b.crate(43, 0, 28); b.barrel(51, 28);
      // stairs up to the roof, and cover up there
      b.steps(61, 42, -1, 0, 8, 1, 3, BRICK);
      b.box(26, 8, 26, 38, 9, 26, BRICK); b.box(44, 8, 49, 53, 9, 49, BRICK); b.box(26, 8, 40, 26, 9, 49, BRICK); b.box(53, 8, 26, 53, 9, 34, BRICK);
      b.crate(39, 8, 37);
      // guard tower
      b.ring(8, 8, 14, 14, 0, 9, BRICK); b.hole(10, 0, 14, 12, 4, 14);
      b.box(6, 10, 6, 16, 10, 16, WOOD); b.ring(6, 6, 16, 16, 11, 11, WOOD); b.hole(16, 11, 10, 16, 11, 11);
      b.steps(27, 10, -1, 0, 11, 1, 2, WOOD);
      // hut
      b.ring(60, 60, 71, 71, 0, 5, BRICK); b.box(60, 6, 60, 71, 6, 71, WOOD); b.hole(60, 0, 64, 60, 4, 66);
      b.box(64, 2, 71, 67, 4, 71, GLASS); b.box(71, 2, 63, 71, 4, 66, GLASS); b.barrel(69, 69); b.crate(62, 0, 68);
      // crate yard
      b.crate(10, 0, 60); b.crate(12, 0, 60); b.crate(10, 2, 60); b.crate(16, 0, 66); b.crate(18, 0, 66); b.crate(17, 2, 66);
      b.crate(8, 0, 70); b.barrel(14, 60); b.barrel(20, 62); b.barrel(21, 62); b.box(6, 0, 54, 20, 2, 54, BRICK);
      // north-east cover
      b.box(60, 0, 10, 71, 3, 10, BRICK); b.box(64, 0, 18, 64, 3, 25, BRICK); b.box(56, 0, 16, 59, 2, 16, CONC);
      b.barrel(66, 12); b.barrel(67, 12); b.crate(70, 0, 20);
      // lane barriers and free-standing pillars
      b.box(16, 0, 30, 16, 3, 41, CONC); b.box(36, 0, 58, 45, 3, 58, CONC); b.box(32, 0, 16, 41, 2, 16, CONC);
      b.pillar(20, 20, 7); b.pillar(58, 32, 7); b.pillar(24, 56, 7);
    }
  },
  {
    name: 'Archive', sky: 0x2a2018, fog: [34, 150], floor: 'floorWood',
    spawns: [[4, 4], [75, 4], [4, 75], [75, 75], [24, 36], [55, 43], [40, 6], [40, 74], [16, 43], [63, 36], [36, 44]],
    pads: [['hp', 42.5, 35.5], ['hp', 6.5, 72.5], ['ammo', 72.5, 6.5], ['ammo', 8.5, 44.5]],
    build(b) {
      // bookshelves
      for (const x of [12, 20, 28, 51, 59, 67]) {
        for (const z of [[8, 32], [46, 71]]) {
          b.box(x, 0, z[0], x, 4, z[1], WOOD); b.box(x, 1, z[0] + 1, x, 3, z[1] - 1, BOOKS);
        }
        b.hole(x, 0, 19, x, 3, 21); b.hole(x, 0, 58, x, 3, 60);
      }
      // mezzanine on pillars, stairs at both ends, glass rails
      b.box(32, 5, 24, 47, 5, 55, CONC);
      for (const x of [32, 39, 46]) for (const z of [24, 32, 40, 48, 54]) b.pillar(x, z, 5);
      b.steps(39, 61, 0, -1, 6, 2, 1, WOOD); b.steps(39, 18, 0, 1, 6, 2, 1, WOOD);
      b.box(32, 6, 26, 32, 7, 53, GLASS); b.box(47, 6, 26, 47, 7, 53, GLASS);
      b.crate(36, 6, 38); b.crate(42, 6, 44); b.barrel(44, 30, 6);
      b.barrel(36, 36); b.barrel(43, 44); b.crate(35, 0, 28);
      // reading-room walls
      b.box(4, 0, 39, 26, 6, 39, BRICK); b.hole(13, 0, 39, 15, 4, 39); b.box(19, 2, 39, 23, 4, 39, GLASS);
      b.box(53, 0, 40, 75, 6, 40, BRICK); b.hole(63, 0, 40, 65, 4, 40); b.box(55, 2, 40, 59, 4, 40, GLASS);
      b.crate(4, 0, 50); b.crate(72, 0, 28); b.crate(74, 0, 60); b.barrel(6, 34); b.barrel(73, 45);
      b.box(34, 0, 68, 45, 2, 68, WOOD); b.box(34, 0, 11, 45, 2, 11, WOOD);
    }
  },
  {
    name: 'Dockyard', sky: 0x16282b, fog: [40, 175], floor: 'floorAsphalt',
    spawns: [[4, 4], [75, 75], [4, 75], [76, 26], [40, 26], [40, 52], [5, 24], [44, 72], [24, 72], [72, 50], [30, 4]],
    pads: [['hp', 40.5, 39.5], ['hp', 67.5, 11.5], ['ammo', 17.5, 12.5], ['ammo', 59.5, 60.5]],
    build(b) {
      // the bridge: cut enough pillars and the deck comes down
      b.box(6, 7, 37, 73, 7, 42, CONC);
      for (const x of [6, 16, 26, 36, 46, 56, 66, 72]) { b.pillar(x, 37, 7); b.pillar(x, 41, 7); }
      b.steps(10, 50, 0, -1, 8, 3, 1, CONC); b.steps(66, 29, 0, 1, 8, 3, 1, CONC);
      b.box(14, 8, 37, 24, 9, 37, BRICK); b.box(30, 8, 42, 42, 9, 42, BRICK); b.box(48, 8, 37, 60, 9, 37, BRICK);
      b.crate(38, 8, 39); b.barrel(27, 39, 8);
      // containers
      b.tube(12, 10, true); b.tube(48, 16, true); b.tube(48, 16, true, 6); b.tube(28, 56, false); b.tube(54, 58, true);
      // crate stacks
      b.crate(36, 0, 14); b.crate(38, 0, 14); b.crate(40, 0, 14); b.crate(37, 2, 14); b.crate(39, 2, 14); b.crate(38, 4, 14);
      b.crate(68, 0, 64); b.crate(70, 0, 64); b.crate(69, 2, 64); b.crate(14, 0, 66); b.crate(16, 0, 66);
      b.barrel(24, 24); b.barrel(25, 24); b.barrel(24, 25); b.barrel(52, 52); b.barrel(53, 52); b.barrel(40, 62); b.barrel(8, 30);
      // dock office
      b.ring(62, 6, 73, 17, 0, 6, BRICK); b.box(62, 7, 6, 73, 7, 17, CONC); b.hole(62, 0, 10, 62, 4, 12);
      b.box(66, 2, 17, 69, 4, 17, GLASS); b.box(66, 2, 6, 69, 4, 6, GLASS);
      b.box(4, 0, 56, 18, 2, 56, CONC); b.box(44, 0, 28, 44, 3, 34, BRICK); b.box(20, 0, 30, 20, 3, 34, BRICK);
    }
  }
];

// ---------- static scenery: floor and the steel perimeter ----------
const floorMesh = new T.Mesh(new T.PlaneGeometry(SX, SZ), new T.MeshLambertMaterial({ map: TEX.floorConcrete }));
floorMesh.rotation.x = -Math.PI / 2; floorMesh.position.set(SX / 2, 0, SZ / 2);
scene.add(floorMesh);
for (const k of ['floorConcrete', 'floorWood', 'floorAsphalt']) TEX[k].repeat.set(SX / 4, SZ / 4);
TEX.steelWall.repeat.set(SX / 2, SY / 2);
(function buildPerimeter() {
  const mat = new T.MeshLambertMaterial({ map: TEX.steelWall, color: 0x9aa3ad });
  const geo = new T.PlaneGeometry(SX, SY);
  const spots = [[SX / 2, 0, 0], [SX / 2, SZ, Math.PI], [0, SZ / 2, Math.PI / 2], [SX, SZ / 2, -Math.PI / 2]];
  for (const s of spots) { const m = new T.Mesh(geo, mat); m.position.set(s[0], SY / 2, s[1]); m.rotation.y = s[2]; scene.add(m); }
})();

// ---------- pads (health / ammo) ----------
const pads = [];
const padGroup = new T.Group();
scene.add(padGroup);
function buildPads() {
  while (padGroup.children.length) padGroup.remove(padGroup.children[0]);
  pads.length = 0;
  for (const p of curMap.pads) {
    const col = p[0] === 'hp' ? 0x5bd38c : 0xe8c33a;
    const base = new T.Mesh(boxGeo, new T.MeshBasicMaterial({ color: col }));
    base.scale.set(2.2, 0.12, 2.2); base.position.set(p[1], 0.06, p[2]);
    const icon = new T.Mesh(boxGeo, new T.MeshBasicMaterial({ color: col }));
    icon.scale.set(0.7, 0.7, 0.7); icon.position.set(p[1], 1.5, p[2]);
    padGroup.add(base); padGroup.add(icon);
    pads.push({ kind: p[0], x: p[1], z: p[2], readyAt: 0, icon });
  }
}

// ---------- load a map ----------
function loadMap(id) {
  curMapId = id; curMap = MAPS[id];
  blk.fill(0); cellDmg.fill(0); cellInst.fill(-1); cellBit.fill(-1);
  curMap.build(mb);
  const counts = new Int32Array(BT.length);
  let nb = 0;
  for (let c = 0; c < NCELL; c++) { const t = blk[c]; if (t) { counts[t]++; if (t !== STEEL) nb++; } }
  NB = nb; bitCell = new Int32Array(nb); bits = new Uint8Array(Math.ceil(nb / 8));
  for (const m of blockMeshes) if (m) { scene.remove(m); if (m.dispose) m.dispose(); }
  blockMeshes.length = 0;
  for (let t = 1; t < BT.length; t++) {
    if (!counts[t]) continue;
    const m = new T.InstancedMesh(boxGeo, blockMats[t], counts[t]);
    m.frustumCulled = false;
    if (t === GLASS) m.renderOrder = 2;
    blockMeshes[t] = m; scene.add(m);
  }
  const fill = new Int32Array(BT.length), M = new T.Matrix4(), rng = mulberry(4242 + id);
  let bi = 0;
  for (let c = 0; c < NCELL; c++) {
    const t = blk[c]; if (!t) continue;
    const x = c % SX, z = ((c / SX) | 0) % SZ, y = (c / LAYER) | 0;
    const m = blockMeshes[t], i = fill[t]++;
    M.makeTranslation(x + 0.5, y + 0.5, z + 0.5); m.setMatrixAt(i, M);
    const v = 0.84 + rng() * 0.16; m.setColorAt(i, tmpCol.setRGB(v, v, v));
    cellInst[c] = i;
    if (t !== STEEL) { cellBit[c] = bi; bitCell[bi] = c; bi++; }
  }
  for (const m of blockMeshes) if (m) { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
  scene.background.setHex(curMap.sky); scene.fog.color.setHex(curMap.sky); scene.fog.near = curMap.fog[0]; scene.fog.far = curMap.fog[1];
  floorMesh.material.map = TEX[curMap.floor]; floorMesh.material.needsUpdate = true;
  resetDebris(); buildPads();
  collapseAt = Infinity; bitsDirty = true;
}

// ---------- the shared "destroyed blocks" bitfield (zero-run compressed, base64) ----------
function encBits() {
  const out = [];
  for (let i = 0; i < bits.length; i++) {
    const b = bits[i];
    if (b === 0) { let n = 1; while (i + 1 < bits.length && bits[i + 1] === 0 && n < 255) { i++; n++; } out.push(0, n); }
    else out.push(b);
  }
  let s = '';
  for (let i = 0; i < out.length; i++) s += String.fromCharCode(out[i]);
  return btoa(s);
}
function decBits(str) {
  let s;
  try { s = atob(str); } catch (err) { return null; }
  const out = new Uint8Array(bits.length);
  let o = 0;
  for (let i = 0; i < s.length && o < out.length; i++) {
    const b = s.charCodeAt(i);
    if (b === 0) o += s.charCodeAt(++i) || 0; else out[o++] = b;
  }
  return out;
}

// ---------- destruction ----------
let crumbleAt = 0, chunkBudget = 0;
// mode 0: just vanish. mode 1: shatter away from (ix,iy,iz). mode 2: drop as a falling slab.
function destroyCell(c, mode, ix, iy, iz, pow) {
  const t = blk[c];
  if (!t || t === STEEL) return 0;
  blk[c] = 0;
  const mesh = blockMeshes[t];
  if (mesh && cellInst[c] >= 0) { mesh.setMatrixAt(cellInst[c], ZERO_M); mesh.instanceMatrix.needsUpdate = true; }
  const bi = cellBit[c];
  if (bi >= 0 && !(bits[bi >> 3] & (1 << (bi & 7)))) { bits[bi >> 3] |= 1 << (bi & 7); bitsDirty = true; }
  if (collapseAt === Infinity) collapseAt = NOW + 0.12;
  if (mode === 0) return t;
  const x = (c % SX) + 0.5, z = (((c / SX) | 0) % SZ) + 0.5, y = ((c / LAYER) | 0) + 0.5;
  const col = BT[t].col;
  if (mode === 2) { spawnDebris(1, x, y, z, rnd(-0.6, 0.6), 0, rnd(-0.6, 0.6), 0.98, col, rnd(0, 0.28)); return t; }
  let dx = x - ix, dy = y - iy, dz = z - iz;
  const d = Math.hypot(dx, dy, dz) || 1; dx /= d; dy /= d; dz /= d;
  const n = chunkBudget > 0 ? (t === GLASS ? 4 : 3) : 1;
  chunkBudget -= n;
  for (let k = 0; k < n; k++) {
    const s = pow * rnd(0.5, 1.2);
    spawnDebris(0, x + rnd(-0.3, 0.3), y + rnd(-0.3, 0.3), z + rnd(-0.3, 0.3), dx * s + rnd(-3, 3), dy * s + rnd(1, 6), dz * s + rnd(-3, 3), t === GLASS ? rnd(0.12, 0.25) : rnd(0.25, 0.5), col, 0);
  }
  if (Math.random() < 0.45) puff(x, y, z, 3, t === GLASS ? 0xdff6fb : col, { speed: 2.5, size: 0.9, life: 0.9, grav: 1, grow: 1.2, alpha: 0.5 });
  if (NOW > crumbleAt) { crumbleAt = NOW + 0.07; sfx(t === GLASS ? 'glass' : 'crumble', x, y, z, 0.8); }
  return t;
}
function tintCell(c) {
  const t = blk[c], mesh = blockMeshes[t];
  if (!mesh) return;
  const v = 0.9 * (1 - 0.6 * clamp(cellDmg[c] / BT[t].hp, 0, 1));
  mesh.setColorAt(cellInst[c], tmpCol.setRGB(v, v * 0.95, v * 0.9));
  mesh.instanceColor.needsUpdate = true;
}

// Anything that can no longer trace a short path down to the ground falls.
// Blocks stacked on a supported block inherit its distance; every sideways or hanging step costs 1.
const supDist = new Uint8Array(NCELL);
const supLevels = [];
for (let i = 0; i <= MAXSPAN; i++) supLevels.push([]);
function runCollapse() {
  supDist.fill(255);
  for (let i = 0; i <= MAXSPAN; i++) supLevels[i].length = 0;
  const q0 = supLevels[0];
  for (let c = 0; c < LAYER; c++) if (blk[c]) { supDist[c] = 0; q0.push(c); }
  for (let c = LAYER; c < NCELL; c++) if (blk[c] === STEEL) { supDist[c] = 0; q0.push(c); }
  for (let d = 0; d <= MAXSPAN; d++) {
    const q = supLevels[d];
    for (let i = 0; i < q.length; i++) {
      const c = q[i];
      if (supDist[c] !== d) continue;
      const up = c + LAYER;
      if (up < NCELL && blk[up] && supDist[up] > d) { supDist[up] = d; q.push(up); }
      if (d === MAXSPAN) continue;
      const x = c % SX, z = ((c / SX) | 0) % SZ, nd = d + 1, nq = supLevels[nd];
      let n;
      if (x > 0) { n = c - 1; if (blk[n] && supDist[n] > nd) { supDist[n] = nd; nq.push(n); } }
      if (x < SX - 1) { n = c + 1; if (blk[n] && supDist[n] > nd) { supDist[n] = nd; nq.push(n); } }
      if (z > 0) { n = c - SX; if (blk[n] && supDist[n] > nd) { supDist[n] = nd; nq.push(n); } }
      if (z < SZ - 1) { n = c + SX; if (blk[n] && supDist[n] > nd) { supDist[n] = nd; nq.push(n); } }
      n = c - LAYER; if (n >= 0 && blk[n] && supDist[n] > nd) { supDist[n] = nd; nq.push(n); }
    }
  }
  let fell = 0, sx = 0, sy = 0, sz = 0;
  for (let c = LAYER; c < NCELL; c++) {
    if (blk[c] && supDist[c] === 255) {
      destroyCell(c, 2);
      fell++; sx += c % SX; sz += ((c / SX) | 0) % SZ; sy += (c / LAYER) | 0;
    }
  }
  if (fell > 3) {
    sfx('rumble', sx / fell, sy / fell, sz / fell, Math.min(1.5, 0.4 + fell / 120));
    const d = Math.hypot(sx / fell - cam.position.x, sz / fell - cam.position.z);
    shakeAmt = Math.min(1.2, shakeAmt + Math.min(1, fell / 150) * 1.5 / (1 + d * 0.08));
  }
  collapseAt = Infinity;
  return fell;
}

// ---------- debris: tumbling chunks and whole falling blocks ----------
const DMAX = 1700;
const dS = new Uint8Array(DMAX);   // 0 free, 1 moving, 2 resting
const dK = new Uint8Array(DMAX);   // 0 chunk, 1 whole falling block
const dP = new Float32Array(DMAX * 3), dV = new Float32Array(DMAX * 3), dR = new Float32Array(DMAX * 3), dW = new Float32Array(DMAX * 3);
const dSz = new Float32Array(DMAX), dLife = new Float32Array(DMAX), dHold = new Float32Array(DMAX);
let dNext = 0, thudAt = 0;
const debrisMesh = new T.InstancedMesh(boxGeo, new T.MeshLambertMaterial({ color: 0xffffff }), DMAX);
debrisMesh.frustumCulled = false;
for (let i = 0; i < DMAX; i++) { debrisMesh.setMatrixAt(i, ZERO_M); debrisMesh.setColorAt(i, tmpCol.setRGB(1, 1, 1)); }
scene.add(debrisMesh);
function resetDebris() {
  dS.fill(0);
  for (let i = 0; i < DMAX; i++) debrisMesh.setMatrixAt(i, ZERO_M);
  debrisMesh.instanceMatrix.needsUpdate = true;
}
function writeDebris(i, scale) {
  const j = i * 3;
  tmpObj.position.set(dP[j], dP[j + 1], dP[j + 2]);
  tmpObj.rotation.set(dR[j], dR[j + 1], dR[j + 2]);
  tmpObj.scale.setScalar(scale);
  tmpObj.updateMatrix();
  debrisMesh.setMatrixAt(i, tmpObj.matrix);
}
function spawnDebris(kind, x, y, z, vx, vy, vz, size, col, hold) {
  let i = -1;
  for (let n = 0; n < 48; n++) { const k = (dNext + n) % DMAX; if (dS[k] === 0) { i = k; break; } }
  if (i < 0) { for (let n = 0; n < 200; n++) { const k = (dNext + n) % DMAX; if (dS[k] === 2 || dS[k] === 0) { i = k; break; } } }
  if (i < 0) i = dNext;
  dNext = (i + 1) % DMAX;
  const j = i * 3;
  dS[i] = 1; dK[i] = kind; dSz[i] = size; dHold[i] = hold; dLife[i] = kind ? 30 : rnd(7, 13);
  dP[j] = x; dP[j + 1] = y; dP[j + 2] = z; dV[j] = vx; dV[j + 1] = vy; dV[j + 2] = vz;
  if (kind) { dR[j] = dR[j + 1] = dR[j + 2] = 0; dW[j] = rnd(-1.5, 1.5); dW[j + 1] = rnd(-1, 1); dW[j + 2] = rnd(-1.5, 1.5); }
  else { dR[j] = rnd(TAU); dR[j + 1] = rnd(TAU); dR[j + 2] = rnd(TAU); dW[j] = rnd(-9, 9); dW[j + 1] = rnd(-9, 9); dW[j + 2] = rnd(-9, 9); }
  const v = rnd(0.62, 1);
  tmpCol.setHex(col); tmpCol.r *= v; tmpCol.g *= v; tmpCol.b *= v;
  debrisMesh.setColorAt(i, tmpCol);
  debrisMesh.instanceColor.needsUpdate = true;
  writeDebris(i, size);
  debrisMesh.instanceMatrix.needsUpdate = true;
}
function updateDebris(dt) {
  let touched = false;
  for (let i = 0; i < DMAX; i++) {
    if (!dS[i]) continue;
    const j = i * 3;
    dLife[i] -= dt;
    if (dLife[i] <= 0) { dS[i] = 0; debrisMesh.setMatrixAt(i, ZERO_M); touched = true; continue; }
    const h = dSz[i] * 0.5;
    if (dS[i] === 2) {
      if (dLife[i] < 1) { writeDebris(i, dSz[i] * dLife[i]); touched = true; }
      else if (((frameNo + i) & 15) === 0 && dP[j + 1] - h > 0.06 && !solidAt(dP[j], dP[j + 1] - h - 0.06, dP[j + 2])) dS[i] = 1;   // its floor is gone
      continue;
    }
    if (dHold[i] > 0) { dHold[i] -= dt; continue; }
    dV[j + 1] -= GRAV * dt;
    let x = dP[j], y = dP[j + 1], z = dP[j + 2];
    const nx = x + dV[j] * dt;
    if (solidAt(nx, y, z)) dV[j] *= -0.35; else x = nx;
    const nz = z + dV[j + 2] * dt;
    if (solidAt(x, y, nz)) dV[j + 2] *= -0.35; else z = nz;
    const ny = y + dV[j + 1] * dt;
    if (dV[j + 1] < 0 && (ny - h <= 0 || solidAt(x, ny - h, z))) {
      const sp = -dV[j + 1];
      if (dK[i] === 1) {
        // a whole block hits the ground and breaks up
        dK[i] = 0; dSz[i] = rnd(0.45, 0.72); dLife[i] = rnd(8, 15);
        dV[j] = rnd(-4, 4); dV[j + 1] = sp * rnd(0.12, 0.3); dV[j + 2] = rnd(-4, 4);
        dW[j] = rnd(-8, 8); dW[j + 1] = rnd(-8, 8); dW[j + 2] = rnd(-8, 8);
        if (Math.random() < 0.3) puff(x, y, z, 2, 0x8d8a84, { speed: 2.5, size: 1.1, life: 1.2, grav: 0.5, grow: 1.4, alpha: 0.45 });
        if (NOW > thudAt) { thudAt = NOW + 0.09; sfx('crumble', x, y, z, 0.9); }
      } else if (sp > 5) {
        dV[j + 1] = sp * 0.3; dV[j] *= 0.6; dV[j + 2] *= 0.6;
        dW[j] *= 0.6; dW[j + 1] *= 0.6; dW[j + 2] *= 0.6;
      } else {
        dS[i] = 2;
        y = (ny - h <= 0 ? 0 : Math.floor(ny - h) + 1) + h;
        dV[j] = dV[j + 1] = dV[j + 2] = 0;
        dR[j] = Math.round(dR[j] / (Math.PI / 2)) * (Math.PI / 2); dR[j + 2] = Math.round(dR[j + 2] / (Math.PI / 2)) * (Math.PI / 2);
      }
    } else if (dV[j + 1] > 0 && solidAt(x, ny + h, z)) dV[j + 1] *= -0.3;
    else y = ny;
    dP[j] = x; dP[j + 1] = y; dP[j + 2] = z;
    dR[j] += dW[j] * dt; dR[j + 1] += dW[j + 1] * dt; dR[j + 2] += dW[j + 2] * dt;
    if (dK[i] === 1 && dV[j + 1] < -9) crushCheck(x, y, z);
    writeDebris(i, dSz[i]);
    touched = true;
  }
  if (touched) debrisMesh.instanceMatrix.needsUpdate = true;
}

// ---------- ray through the grid ----------
const RAY = { t: 0, x: 0, y: 0, z: 0, type: 0, cell: -1 };
function voxelRay(ox, oy, oz, dx, dy, dz, maxT) {
  let x = Math.floor(ox), y = Math.floor(oy), z = Math.floor(oz);
  const sx = dx > 0 ? 1 : -1, sy = dy > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1;
  const tdx = dx !== 0 ? Math.abs(1 / dx) : 1e9, tdy = dy !== 0 ? Math.abs(1 / dy) : 1e9, tdz = dz !== 0 ? Math.abs(1 / dz) : 1e9;
  let tx = dx !== 0 ? (dx > 0 ? x + 1 - ox : ox - x) * tdx : 1e9;
  let ty = dy !== 0 ? (dy > 0 ? y + 1 - oy : oy - y) * tdy : 1e9;
  let tz = dz !== 0 ? (dz > 0 ? z + 1 - oz : oz - z) * tdz : 1e9;
  let t = 0;
  for (let i = 0; i < 420; i++) {
    const s = solid(x, y, z);
    if (s) {
      RAY.t = t; RAY.x = x; RAY.y = y; RAY.z = z; RAY.type = s;
      RAY.cell = (x >= 0 && x < SX && z >= 0 && z < SZ && y >= 0 && y < SY) ? x + z * SX + y * LAYER : -1;
      return RAY;
    }
    if (tx < ty && tx < tz) { x += sx; t = tx; tx += tdx; }
    else if (ty < tz) { y += sy; t = ty; ty += tdy; }
    else { z += sz; t = tz; tz += tdz; }
    if (t > maxT) return null;
  }
  return null;
}
// true when nothing solid sits between the two points
function clearLine(ax, ay, az, bx, by, bz) {
  const dx = bx - ax, dy = by - ay, dz = bz - az, d = Math.hypot(dx, dy, dz);
  if (d < 0.01) return true;
  return !voxelRay(ax, ay, az, dx / d, dy / d, dz / d, d);
}

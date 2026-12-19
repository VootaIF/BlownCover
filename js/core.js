// core.js — engine setup, pixel textures, synthesized sound, particles, tracers, blast effects.
// The five scripts share one global scope and load in order: core, world, play, net, main.

const $ = id => document.getElementById(id);
if (!window.THREE) {
  $('menuNote').textContent = 'The 3D engine did not load. Reload the page to try again.';
  throw new Error('three.js missing');
}
const T = window.THREE;
const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const rnd = (a, b) => (b === undefined ? Math.random() * a : a + Math.random() * (b - a));
function angDiff(a, b) { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; }
function mulberry(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let NOW = 0;        // game clock in seconds
let frameNo = 0;
let shakeAmt = 0;   // camera shake, decays every frame
let lowRes = 0;     // extra pixel-size steps, raised automatically on slow devices

// ---------- renderer, scenes, cameras ----------
const view = $('view');
let renderer;
try {
  renderer = new T.WebGLRenderer({ canvas: view, antialias: false, powerPreference: 'high-performance' });
} catch (err) {
  $('menuNote').textContent = 'This browser could not start WebGL, which the game needs.';
  throw err;
}
renderer.autoClear = false;
const scene = new T.Scene();
scene.background = new T.Color(0x1b2430);
scene.fog = new T.Fog(0x1b2430, 40, 170);
const cam = new T.PerspectiveCamera(75, 1, 0.1, 400);
cam.rotation.order = 'YXZ';
const hemi = new T.HemisphereLight(0xdfe6f0, 0x4a4338, 0.9);
scene.add(hemi);
const sun = new T.DirectionalLight(0xfff1d6, 0.7);
sun.position.set(0.5, 1, 0.35);
scene.add(sun);

// The held weapon draws in its own scene on top of the world, so it never clips into walls.
const vmScene = new T.Scene();
const vmCam = new T.PerspectiveCamera(55, 1, 0.05, 20);
vmScene.add(new T.HemisphereLight(0xffffff, 0x555555, 1.0));
const vmSun = new T.DirectionalLight(0xffffff, 0.6);
vmSun.position.set(-0.4, 1, 0.6);
vmScene.add(vmSun);

const boxGeo = new T.BoxGeometry(1, 1, 1);
const ZERO_M = new T.Matrix4().makeScale(0, 0, 0);
const tmpObj = new T.Object3D();
const tmpCol = new T.Color();

function fitView() {
  const w = Math.max(1, innerWidth), h = Math.max(1, innerHeight);
  const ps = Math.max(1, Math.round(Math.min(w, h) / 500)) + lowRes;   // chunky pixels: about 480 lines tall
  const rw = Math.ceil(w / ps), rh = Math.ceil(h / ps);
  renderer.setPixelRatio(1);
  renderer.setSize(rw, rh, false);
  cam.aspect = w / h;
  cam.fov = w < h ? 92 : 75;
  cam.updateProjectionMatrix();
  vmCam.aspect = w / h;
  vmCam.updateProjectionMatrix();
  pMat.uniforms.uScale.value = rh / (2 * Math.tan(cam.fov * Math.PI / 360));
}

// ---------- pixel-art textures ----------
function hex(n) { return '#' + ('000000' + n.toString(16)).slice(-6); }
function shade(n, f) {
  const r = clamp(Math.round(((n >> 16) & 255) * f), 0, 255), g = clamp(Math.round(((n >> 8) & 255) * f), 0, 255), b = clamp(Math.round((n & 255) * f), 0, 255);
  return 'rgb(' + r + ',' + g + ',' + b + ')';
}
function pixTex(size, seed, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  draw(g, size, mulberry(seed));
  const t = new T.CanvasTexture(c);
  t.magFilter = T.NearestFilter;
  t.wrapS = t.wrapT = T.RepeatWrapping;
  return t;
}
function speckle(g, s, r, base, lo, hi) {
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) { g.fillStyle = shade(base, lo + r() * (hi - lo)); g.fillRect(x, y, 1, 1); }
}
const TEX = {
  steel: pixTex(16, 11, (g, s, r) => {
    speckle(g, s, r, 0x59616b, 0.9, 1.05);
    g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(0, 15, 16, 1); g.fillRect(15, 0, 1, 16);
    g.fillStyle = 'rgba(255,255,255,.18)'; g.fillRect(0, 0, 16, 1); g.fillRect(0, 0, 1, 16);
    g.fillStyle = '#2f353c'; [[2, 2], [13, 2], [2, 13], [13, 13]].forEach(p => g.fillRect(p[0], p[1], 1, 1));
  }),
  concrete: pixTex(16, 12, (g, s, r) => {
    speckle(g, s, r, 0x9a9a94, 0.88, 1.06);
    g.fillStyle = 'rgba(0,0,0,.22)'; g.fillRect(0, 15, 16, 1); g.fillRect(15, 0, 1, 16);
    g.fillStyle = 'rgba(0,0,0,.18)'; for (let i = 0; i < 5; i++) g.fillRect((r() * 14) | 0, (r() * 14) | 0, 2, 1);
  }),
  brick: pixTex(16, 13, (g, s, r) => {
    g.fillStyle = '#5b5049'; g.fillRect(0, 0, 16, 16);
    for (let row = 0; row < 4; row++) for (let k = -1; k < 2; k++) {
      g.fillStyle = shade(0xa5523c, 0.82 + r() * 0.3);
      g.fillRect(k * 8 + (row % 2 ? 4 : 0), row * 4, 7, 3);
    }
  }),
  wood: pixTex(16, 14, (g, s, r) => {
    for (let y = 0; y < 16; y++) { g.fillStyle = shade(0xb98a4e, 0.86 + r() * 0.18); g.fillRect(0, y, 16, 1); }
    g.fillStyle = 'rgba(60,35,10,.45)'; for (let y = 3; y < 16; y += 4) g.fillRect(0, y, 16, 1);
    g.fillStyle = '#6b4a22'; g.fillRect(0, 0, 16, 1); g.fillRect(0, 15, 16, 1); g.fillRect(0, 0, 1, 16); g.fillRect(15, 0, 1, 16);
    g.fillStyle = '#3a2812'; [[2, 2], [13, 2], [2, 13], [13, 13]].forEach(p => g.fillRect(p[0], p[1], 1, 1));
  }),
  glass: pixTex(16, 15, (g) => {
    g.clearRect(0, 0, 16, 16);
    g.fillStyle = 'rgba(170,225,240,.55)'; g.fillRect(0, 0, 16, 16);
    g.fillStyle = 'rgba(255,255,255,.75)'; for (let i = 0; i < 6; i++) { g.fillRect(3 + i, 9 - i, 1, 1); g.fillRect(8 + i, 12 - i, 1, 1); }
    g.fillStyle = 'rgba(40,60,70,.9)'; g.fillRect(0, 0, 16, 1); g.fillRect(0, 15, 16, 1); g.fillRect(0, 0, 1, 16); g.fillRect(15, 0, 1, 16);
  }),
  barrel: pixTex(16, 16, (g, s, r) => {
    for (let x = 0; x < 16; x++) { g.fillStyle = shade(0xc0392b, 0.62 + 0.45 * Math.sin((x + 0.5) / 16 * Math.PI)); g.fillRect(x, 0, 1, 16); }
    g.fillStyle = '#e8c33a'; g.fillRect(0, 6, 16, 4);
    g.fillStyle = '#1b1b1b'; for (let x = 0; x < 16; x += 4) { g.fillRect(x, 6, 2, 1); g.fillRect(x + 1, 7, 2, 1); g.fillRect(x + 2, 8, 2, 1); g.fillRect(x + 3, 9, 1, 1); }
    g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(0, 0, 16, 1); g.fillRect(0, 15, 16, 1);
  }),
  container: pixTex(16, 17, (g, s, r) => {
    for (let x = 0; x < 16; x++) { g.fillStyle = shade(0x2f7d6b, (x % 4 < 2 ? 1.05 : 0.8) + r() * 0.05); g.fillRect(x, 0, 1, 16); }
    g.fillStyle = 'rgba(0,0,0,.3)'; g.fillRect(0, 15, 16, 1);
    g.fillStyle = 'rgba(150,80,40,.35)'; for (let i = 0; i < 4; i++) g.fillRect((r() * 14) | 0, (r() * 14) | 0, 2, 2);
  }),
  books: pixTex(16, 18, (g, s, r) => {
    g.fillStyle = '#3a2a18'; g.fillRect(0, 0, 16, 16);
    const cols = [0x8c2f39, 0x2a5d8f, 0x3c7d4b, 0xc9a13b, 0x6b3f86, 0xb5653a, 0xd8d2c0];
    for (let x = 0; x < 16;) { const w = 1 + ((r() * 3) | 0), top = 1 + ((r() * 3) | 0); g.fillStyle = shade(cols[(r() * cols.length) | 0], 0.9 + r() * 0.2); g.fillRect(x, top, w, 14 - top); x += w + (r() < 0.3 ? 1 : 0); }
    g.fillStyle = '#6b4a22'; g.fillRect(0, 15, 16, 1); g.fillRect(0, 0, 16, 1);
  }),
  floorConcrete: pixTex(32, 21, (g, s, r) => {
    speckle(g, s, r, 0x6f726f, 0.9, 1.06);
    g.fillStyle = 'rgba(0,0,0,.28)'; g.fillRect(0, 0, 32, 1); g.fillRect(0, 0, 1, 32);
  }),
  floorWood: pixTex(32, 22, (g, s, r) => {
    for (let y = 0; y < 32; y += 4) for (let x = 0; x < 32; x += 16) { g.fillStyle = shade(0x7a5632, 0.85 + r() * 0.25); g.fillRect((x + (y % 8 ? 8 : 0)) % 32, y, 16, 4); if ((x + (y % 8 ? 8 : 0)) % 32 + 16 > 32) g.fillRect(0, y, 8, 4); }
    g.fillStyle = 'rgba(0,0,0,.3)'; for (let y = 3; y < 32; y += 4) g.fillRect(0, y, 32, 1);
  }),
  floorAsphalt: pixTex(32, 23, (g, s, r) => {
    speckle(g, s, r, 0x3b4046, 0.85, 1.12);
    g.fillStyle = 'rgba(232,195,58,.5)'; g.fillRect(0, 15, 12, 2);
  })
};
TEX.steelWall = TEX.steel.clone(); TEX.steelWall.needsUpdate = true;

// ---------- sound (all synthesized, nothing to download) ----------
let AC = null, noiseBuf = null, masterGain = null;
function audioOn() {
  if (AC) { if (AC.state === 'suspended') AC.resume().catch(() => {}); return; }
  try {
    AC = new (window.AudioContext || window.webkitAudioContext)();
    masterGain = AC.createGain(); masterGain.gain.value = 0.45; masterGain.connect(AC.destination);
    const n = AC.sampleRate;
    noiseBuf = AC.createBuffer(1, n, n);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  } catch (err) { AC = null; }
}
function noiseHit(t, out, dur, freq, q, type, vol) {
  const s = AC.createBufferSource(); s.buffer = noiseBuf; s.playbackRate.value = rnd(0.85, 1.2);
  const f = AC.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
  const g = AC.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  s.connect(f); f.connect(g); g.connect(out); s.start(t, Math.random() * 0.4); s.stop(t + dur + 0.03);
}
function tone(t, out, f0, f1, dur, type, vol) {
  const o = AC.createOscillator(); o.type = type;
  o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
  const g = AC.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g); g.connect(out); o.start(t); o.stop(t + dur + 0.03);
}
const SOUNDS = {
  pistol(t, o) { noiseHit(t, o, 0.09, 2600, 1, 'bandpass', 0.5); tone(t, o, 520, 140, 0.07, 'square', 0.1); },
  smg(t, o) { noiseHit(t, o, 0.1, 1500, 0.8, 'bandpass', 0.8); tone(t, o, 260, 70, 0.08, 'sawtooth', 0.22); },
  shotgun(t, o) { noiseHit(t, o, 0.28, 800, 0.5, 'lowpass', 1.2); tone(t, o, 160, 40, 0.2, 'sawtooth', 0.4); },
  launch(t, o) { noiseHit(t, o, 0.5, 600, 0.7, 'bandpass', 0.7); tone(t, o, 220, 60, 0.4, 'sawtooth', 0.2); },
  toss(t, o) { noiseHit(t, o, 0.12, 900, 0.6, 'bandpass', 0.25); },
  boom(t, o) { noiseHit(t, o, 1.1, 420, 0.4, 'lowpass', 1.8); tone(t, o, 110, 24, 0.8, 'sine', 1.2); },
  crumble(t, o) { noiseHit(t, o, 0.25, 1400, 0.6, 'bandpass', 0.5); noiseHit(t + 0.05, o, 0.3, 500, 0.5, 'lowpass', 0.5); },
  rumble(t, o) { noiseHit(t, o, 1.4, 180, 0.5, 'lowpass', 1.6); },
  glass(t, o) { noiseHit(t, o, 0.2, 5200, 3, 'bandpass', 0.6); tone(t, o, 3200, 1800, 0.12, 'triangle', 0.1); },
  hit(t, o) { tone(t, o, 1250, 900, 0.06, 'square', 0.16); },
  hurt(t, o) { tone(t, o, 190, 90, 0.18, 'sawtooth', 0.35); },
  pickup(t, o) { tone(t, o, 660, 990, 0.12, 'triangle', 0.3); tone(t + 0.1, o, 990, 1320, 0.12, 'triangle', 0.3); },
  reload(t, o) { noiseHit(t, o, 0.05, 3000, 2, 'bandpass', 0.3); noiseHit(t + 0.18, o, 0.06, 2200, 2, 'bandpass', 0.35); },
  dry(t, o) { noiseHit(t, o, 0.03, 4000, 3, 'bandpass', 0.25); },
  kill(t, o) { tone(t, o, 880, 880, 0.09, 'square', 0.18); tone(t + 0.1, o, 1320, 1320, 0.16, 'square', 0.18); },
  win(t, o) { [523, 659, 784, 1047].forEach((f, i) => tone(t + i * 0.14, o, f, f, 0.3, 'triangle', 0.3)); },
  bounce(t, o) { tone(t, o, 420, 260, 0.05, 'triangle', 0.2); }
};
// Play a sound. With a position it gets quieter with distance and pans left or right.
function sfx(kind, x, y, z, vol) {
  if (!AC || AC.state !== 'running') return;
  let g = vol === undefined ? 1 : vol, pan = 0;
  if (x !== undefined && x !== null) {
    const dx = x - cam.position.x, dy = y - cam.position.y, dz = z - cam.position.z;
    const d = Math.hypot(dx, dy, dz);
    g *= 1 / (1 + d * d * 0.0035);
    if (g < 0.015) return;
    const yaw = cam.rotation.y;
    if (d > 0.5) pan = clamp((dx * Math.cos(yaw) - dz * Math.sin(yaw)) / d, -1, 1) * 0.8;
  }
  const out = AC.createGain(); out.gain.value = g;
  if (AC.createStereoPanner) { const p = AC.createStereoPanner(); p.pan.value = pan; out.connect(p); p.connect(masterGain); }
  else out.connect(masterGain);
  const make = SOUNDS[kind];
  if (make) make(AC.currentTime, out);
}

// ---------- particles: dust, smoke, sparks, fire ----------
const PMAX = 1100;
const pPos = new Float32Array(PMAX * 3), pCol = new Float32Array(PMAX * 3), pSize = new Float32Array(PMAX), pAlpha = new Float32Array(PMAX);
const pVel = new Float32Array(PMAX * 3), pLife = new Float32Array(PMAX), pMax = new Float32Array(PMAX), pGrav = new Float32Array(PMAX), pGrow = new Float32Array(PMAX), pA0 = new Float32Array(PMAX);
let pNext = 0;
const pGeo = new T.BufferGeometry();
pGeo.setAttribute('position', new T.BufferAttribute(pPos, 3));
pGeo.setAttribute('aColor', new T.BufferAttribute(pCol, 3));
pGeo.setAttribute('aSize', new T.BufferAttribute(pSize, 1));
pGeo.setAttribute('aAlpha', new T.BufferAttribute(pAlpha, 1));
const pMat = new T.ShaderMaterial({
  uniforms: { uScale: { value: 300 } },
  // points shrink with distance, never fill the screen, and fade out right in front of the eye
  vertexShader: 'attribute vec3 aColor; attribute float aSize; attribute float aAlpha; uniform float uScale; varying vec3 vC; varying float vA;' +
    'void main(){ vC=aColor; vec4 mv=modelViewMatrix*vec4(position,1.0); float d=max(0.1,-mv.z); vA=aAlpha*smoothstep(1.0,4.0,d); gl_PointSize=min(aSize*uScale/d, uScale*0.22); gl_Position=projectionMatrix*mv; }',
  fragmentShader: 'varying vec3 vC; varying float vA; void main(){ if(vA<0.01) discard; gl_FragColor=vec4(vC,vA); }',
  transparent: true, depthWrite: false
});
const pPoints = new T.Points(pGeo, pMat);
pPoints.frustumCulled = false;
pPoints.renderOrder = 3;
scene.add(pPoints);

// o: speed, up (extra upward speed), size, life, grav, grow, alpha, vary (colour jitter), dir [x,y,z] with push
function puff(x, y, z, n, col, o) {
  o = o || {};
  const sp = o.speed === undefined ? 3 : o.speed, up = o.up || 0, size = o.size || 0.5, life = o.life || 0.6;
  const grav = o.grav === undefined ? 6 : o.grav, grow = o.grow || 0, a0 = o.alpha === undefined ? 0.9 : o.alpha, vary = o.vary === undefined ? 0.2 : o.vary;
  const cr = ((col >> 16) & 255) / 255, cg = ((col >> 8) & 255) / 255, cb = (col & 255) / 255;
  for (let k = 0; k < n; k++) {
    const i = pNext; pNext = (pNext + 1) % PMAX; const j = i * 3;
    pPos[j] = x + rnd(-0.2, 0.2); pPos[j + 1] = y + rnd(-0.2, 0.2); pPos[j + 2] = z + rnd(-0.2, 0.2);
    const a = Math.random() * TAU, e = Math.acos(rnd(-1, 1)), s = sp * rnd(0.3, 1);
    pVel[j] = Math.sin(e) * Math.cos(a) * s; pVel[j + 1] = Math.cos(e) * s + up; pVel[j + 2] = Math.sin(e) * Math.sin(a) * s;
    if (o.dir) { pVel[j] += o.dir[0] * o.push; pVel[j + 1] += o.dir[1] * o.push; pVel[j + 2] += o.dir[2] * o.push; }
    const v = 1 - vary + Math.random() * vary * 2;
    pCol[j] = cr * v; pCol[j + 1] = cg * v; pCol[j + 2] = cb * v;
    pSize[i] = size * rnd(0.6, 1.2); pLife[i] = pMax[i] = life * rnd(0.6, 1.2); pGrav[i] = grav; pGrow[i] = grow; pA0[i] = a0; pAlpha[i] = a0;
  }
}
function updateParticles(dt) {
  for (let i = 0; i < PMAX; i++) {
    if (pLife[i] <= 0) continue;
    const j = i * 3;
    pLife[i] -= dt;
    if (pLife[i] <= 0) { pAlpha[i] = 0; continue; }
    pVel[j + 1] -= pGrav[i] * dt;
    const drag = 1 - 1.6 * dt;
    pVel[j] *= drag; pVel[j + 2] *= drag;
    pPos[j] += pVel[j] * dt; pPos[j + 1] += pVel[j + 1] * dt; pPos[j + 2] += pVel[j + 2] * dt;
    if (pPos[j + 1] < 0.05) { pPos[j + 1] = 0.05; pVel[j + 1] = 0; }
    pSize[i] += pGrow[i] * dt;
    pAlpha[i] = pA0[i] * (pLife[i] / pMax[i]);
  }
  pGeo.attributes.position.needsUpdate = true;
  pGeo.attributes.aColor.needsUpdate = true;
  pGeo.attributes.aSize.needsUpdate = true;
  pGeo.attributes.aAlpha.needsUpdate = true;
}

// ---------- bullet tracers ----------
const TRMAX = 64, TR_LIFE = 0.09;
const trPos = new Float32Array(TRMAX * 6), trCol = new Float32Array(TRMAX * 6), trLife = new Float32Array(TRMAX);
let trNext = 0;
const trGeo = new T.BufferGeometry();
trGeo.setAttribute('position', new T.BufferAttribute(trPos, 3));
trGeo.setAttribute('color', new T.BufferAttribute(trCol, 3));
const trLines = new T.LineSegments(trGeo, new T.LineBasicMaterial({ vertexColors: true, transparent: true, blending: T.AdditiveBlending, depthWrite: false }));
trLines.frustumCulled = false;
scene.add(trLines);
function tracer(x0, y0, z0, x1, y1, z1) {
  const i = trNext; trNext = (trNext + 1) % TRMAX; const j = i * 6;
  trPos[j] = x0; trPos[j + 1] = y0; trPos[j + 2] = z0; trPos[j + 3] = x1; trPos[j + 4] = y1; trPos[j + 5] = z1;
  trLife[i] = TR_LIFE;
  trGeo.attributes.position.needsUpdate = true;
}
function updateTracers(dt) {
  for (let i = 0; i < TRMAX; i++) {
    const j = i * 6;
    if (trLife[i] > 0) trLife[i] -= dt;
    const f = Math.max(0, trLife[i] / TR_LIFE);
    trCol[j] = 0.25 * f; trCol[j + 1] = 0.2 * f; trCol[j + 2] = 0.1 * f;
    trCol[j + 3] = f; trCol[j + 4] = 0.85 * f; trCol[j + 5] = 0.5 * f;
  }
  trGeo.attributes.color.needsUpdate = true;
}

// ---------- explosion flash ----------
const boomPool = [];
for (let i = 0; i < 8; i++) {
  const m = new T.Mesh(new T.IcosahedronGeometry(1, 1), new T.MeshBasicMaterial({ color: 0xffb347, transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false, fog: false }));
  m.visible = false; m.userData = { t: 0, r: 1 };
  scene.add(m); boomPool.push(m);
}
const boomLights = [];
for (let i = 0; i < 2; i++) { const l = new T.PointLight(0xffa040, 0, 45); scene.add(l); boomLights.push(l); }
let boomNext = 0;
function boomFx(x, y, z, r) {
  const m = boomPool[boomNext % boomPool.length], l = boomLights[boomNext % boomLights.length]; boomNext++;
  m.position.set(x, y, z); m.userData.t = 0.38; m.userData.r = r; m.visible = true;
  l.position.set(x, y + 1, z); l.intensity = 3.2;
  puff(x, y, z, 22, 0xffa531, { speed: r * 2.6, size: 1.3, life: 0.45, grav: -3, alpha: 1, vary: 0.25 });
  puff(x, y, z, 14, 0xfff0a0, { speed: r * 4.5, size: 0.35, life: 0.6, grav: 14, alpha: 1, vary: 0.1 });
  puff(x, y + 0.5, z, 18, 0x4a4a4a, { speed: r * 1.1, up: 2.5, size: 1.6, life: 1.9, grav: -1.2, grow: 1.6, alpha: 0.6, vary: 0.2 });
  sfx('boom', x, y, z);
  const d = Math.hypot(x - cam.position.x, y - cam.position.y, z - cam.position.z);
  shakeAmt = Math.min(1.4, shakeAmt + 2.2 / (1 + d * 0.12));
}
function updateBoomFx(dt) {
  for (const m of boomPool) {
    if (!m.visible) continue;
    m.userData.t -= dt;
    const f = clamp(m.userData.t / 0.38, 0, 1);
    m.scale.setScalar(m.userData.r * (1.05 - f * 0.75));
    m.material.opacity = f * 0.85;
    if (f <= 0) m.visible = false;
  }
  for (const l of boomLights) if (l.intensity > 0) l.intensity = Math.max(0, l.intensity - dt * 9);
}

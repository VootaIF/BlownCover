// main.js — HUD, input, rounds, camera, the frame loop and start-up.

let paused = true, noLock = false, hadLock = false, locked = false, showScore = false, mouseDown = false, deathCam = 0;
let touchMode = false;      // thumb controls; switched on for phones and tablets, or at the first touch
let lookSens = 1;
const menuEl = $('menu'), hudEl = $('hud'), nickEl = $('nick'), playBtn = $('play'), feedEl = $('feed');
const radarCtx = $('radar').getContext('2d');

// ---------- feed, banner, scoreboard ----------
function feedRow(parts, mine) {
  const row = document.createElement('div');
  if (mine) row.className = 'mine';
  for (const p of parts) { const el = document.createElement(p[0]); el.textContent = p[1]; row.appendChild(el); }
  feedEl.appendChild(row);
  while (feedEl.children.length > 5) feedEl.removeChild(feedEl.firstChild);
  setTimeout(() => row.remove(), 5500);
}
function feedNote(text) { feedRow([['span', text]], false); }
const KILL_VERBS = { pistol: 'shot', smg: 'sprayed', shotgun: 'blasted', blast: 'blew up', crush: 'crushed' };
function feedKill(killer, victim, cause, mine) {
  if (killer) feedRow([['span', killer], ['em', KILL_VERBS[cause] || 'got'], ['span', victim]], mine);
  else feedRow([['span', victim], ['em', cause === 'crush' ? 'was crushed' : 'blew up']], mine);
}
let bannerUntil = 0;
function showBanner(main, sub, secs) {
  $('bannerMain').textContent = main; $('bannerSub').textContent = sub || '';
  $('banner').style.opacity = 1; bannerUntil = NOW + secs;
}
function scoreEntries() {
  const list = [{ name: me.name, color: me.color, k: me.k, d: me.d, me: true, lobby: !me.inGame }];
  for (const r of remotes.values()) list.push({ name: r.name, color: r.color, k: r.rk === G.rk ? r.k : 0, d: r.rk === G.rk ? r.d : 0, lobby: !r.inGame });
  if (botsOn) for (const b of bots) list.push({ name: b.name, color: b.color, k: b.k, d: b.d, lobby: false });
  list.sort((a, b) => (a.lobby - b.lobby) || (b.k - a.k) || (a.d - b.d));
  return list;
}
let scoreDrawnAt = -1;
function drawScore() {
  if (NOW - scoreDrawnAt < 0.25) return;
  scoreDrawnAt = NOW;
  $('scoreTitle').textContent = curMap.name + ' · round ' + Math.floor(G.rk / 10);
  $('scoreGoal').textContent = 'First to ' + KILL_LIMIT;
  const box = $('scoreRows');
  box.textContent = '';
  const head = document.createElement('div'); head.className = 'row head';
  for (const t of ['', 'Agent', 'K', 'D']) { const s = document.createElement('span'); s.textContent = t; if (t === 'K' || t === 'D') s.style.textAlign = 'right'; head.appendChild(s); }
  box.appendChild(head);
  for (const e of scoreEntries()) {
    const row = document.createElement('div'); row.className = 'row' + (e.me ? ' me' : '') + (e.lobby ? ' lobby' : '');
    const sw = document.createElement('i'); sw.style.background = hex(AGENT_COLORS[e.color % 8]);
    const nm = document.createElement('span'); nm.textContent = e.name + (e.me ? ' (you)' : '') + (e.lobby ? ' · in menu' : '');
    const k = document.createElement('b'); k.textContent = e.k;
    const d = document.createElement('u'); d.textContent = e.d;
    row.append(sw, nm, k, d); box.appendChild(row);
  }
}

// ---------- status lines ----------
let netUiKey = '';
function refreshNetUi() {
  const others = remotes.size, live = !!net.room && net.connected, p2p = net.p2p;
  const key = live + '|' + others + '|' + net.dead + '|' + (p2p ? p2p.status : '');
  if (key === netUiKey) return;
  netUiKey = key;
  const st = $('roomStatus'), pill = $('netPill');
  const folk = others + ' other ' + (others === 1 ? 'agent' : 'agents');
  let text, short;
  if (p2p) {
    if (live && others) { text = 'Room ' + p2p.code + ' · ' + folk + ' here'; short = 'Room ' + p2p.code + ' · ' + (others + 1); }
    else if (live) { text = 'Room ' + p2p.code + ' is open · send the invite link, bots fill in meanwhile'; short = 'Room ' + p2p.code; }
    else if (p2p.status === 'offline') { text = 'Offline · the matchmaking server is not answering, playing bots (still retrying)'; short = 'Offline'; }
    else { text = 'Connecting to room ' + p2p.code + '… you can start against bots now'; short = 'Connecting'; }
  }
  else if (live && others) { text = 'Live · ' + folk + (others === 1 ? ' is' : ' are') + ' on this page'; short = 'Live · ' + (others + 1) + ' here'; }
  else if (live) { text = 'Live · nobody else here yet, bots will fill in'; short = 'Live · waiting'; }
  else if (net.dead) { text = 'Solo · no live link in this view, playing bots'; short = 'Solo'; }
  else { text = 'Connecting… you can start against bots now'; short = 'Connecting'; }
  st.textContent = text; st.className = live ? 'live' : '';
  pill.textContent = short; pill.className = live ? 'live' : '';
}

// ---------- rooms (only when the game runs on its own site) ----------
// The room code lives in the address, e.g. .../#K7QPM, so the address itself is the invitation.
function currentRoomCode() {
  let c = cleanRoomCode(location.hash.slice(1));
  if (c.length < 3) { c = randomRoomCode(); try { history.replaceState(null, '', '#' + c); } catch (err) { location.hash = c; } }
  return c;
}
function showRoomBox() {
  $('roomBox').hidden = false;
  $('roomCode').value = net.p2p.code;
  $('inviteHelp').textContent = 'Send friends the invite link. Everyone in the same room is in one match, and bots fill in while you are alone.';
  const join = () => { const c = cleanRoomCode($('roomCode').value); if (c.length >= 3 && c !== net.p2p.code) location.hash = c; else $('roomCode').value = net.p2p.code; };
  $('joinBtn').addEventListener('click', join);
  $('roomCode').addEventListener('keydown', e => { if (e.code === 'Enter') join(); e.stopPropagation(); });
  $('inviteBtn').addEventListener('click', () => {
    const url = location.href, btn = $('inviteBtn');
    const done = () => { btn.textContent = 'Link copied'; setTimeout(() => { btn.textContent = 'Copy invite link'; }, 1800); };
    const show = () => { const out = $('inviteOut'); out.hidden = false; out.value = url; out.focus(); out.select(); };   // no clipboard: show it to copy by hand
    try {
      if (touchMode && navigator.share) navigator.share({ title: 'Blown Cover', text: 'Join my match', url }).catch(() => {});
      else if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done, show);
      else show();
    } catch (err) { show(); }
  });
  addEventListener('hashchange', () => { if (cleanRoomCode(location.hash.slice(1)) !== net.p2p.code) location.reload(); });
}

// ---------- rounds ----------
function markMapButtons() { document.querySelectorAll('#mapBtns .mapBtn').forEach((b, i) => b.classList.toggle('cur', i === curMapId)); }
function adoptRound(rk) {
  G.rk = rk; G.state = 'play';
  loadMap((rk % 10) % MAPS.length);
  me.k = 0; me.d = 0;
  for (const b of bots) { b.k = 0; b.d = 0; b.alive = false; b.respawnAt = NOW + 1 + Math.random() * 2; b.model.visible = false; }
  clearProjectiles(); booms.length = 0; net.impacts.length = 0;
  for (const r of remotes.values()) r.lastB = '';
  if (me.inGame) spawnMe();
  showBanner(curMap.name, 'Round ' + Math.floor(rk / 10) + ' · first to ' + KILL_LIMIT, 3.5);
  markMapButtons(); scoreDrawnAt = -1; net.urgent = true;
}
function newRound(mapId) {
  let hi = G.rk;
  for (const r of remotes.values()) if (r.rk > hi) hi = r.rk;
  adoptRound((Math.floor(hi / 10) + 1) * 10 + mapId);
}
function roundLogic() {
  setBots(me.inGame && remotesInGame() === 0);
  if (G.state === 'play') {
    const top = scoreEntries().find(e => !e.lobby);
    if (top && top.k >= KILL_LIMIT) {
      G.state = 'inter'; G.interEnd = NOW + 8; G.winner = top.name;
      showBanner(top.name + ' wins', 'Next up: ' + MAPS[(curMapId + 1) % MAPS.length].name, 8);
      sfx('win');
    }
  } else if (NOW >= G.interEnd) newRound((curMapId + 1) % MAPS.length);
}

// ---------- camera ----------
function updateCamera(dt) {
  shakeAmt = Math.max(0, shakeAmt - dt * 2.4);
  const sx = (Math.random() - 0.5) * shakeAmt * 0.06, sy = (Math.random() - 0.5) * shakeAmt * 0.06;
  if (me.inGame) {
    if (me.alive) {
      deathCam = 0;
      cam.position.set(me.x, me.y + EYE - me.stepLag, me.z);
      cam.rotation.set(clamp(me.pitch + me.kick * 0.012 + sy, -1.55, 1.55), me.yaw + sx, 0);
    } else {
      deathCam = Math.min(1, deathCam + dt * 1.4);
      cam.position.set(me.x, me.y + 1.2 + deathCam * 5.5, me.z);
      cam.rotation.set(lerp(me.pitch, -1.15, deathCam), me.yaw + deathCam * 0.5, 0);
    }
  } else {
    const a = NOW * 0.07;
    cam.position.set(SX / 2 + Math.cos(a) * 60, 32, SZ / 2 + Math.sin(a) * 60);
    cam.lookAt(SX / 2, 3, SZ / 2);
  }
}

// ---------- HUD ----------
const hudCache = { hp: -1, clip: -1, res: -1, w: -1, dead: null };
function buildSlots() {
  const s = $('slots'); s.textContent = '';
  WEAPONS.forEach((w, i) => {
    const el = document.createElement('span'); el.textContent = (i + 1) + ' ' + w.tag;
    el.addEventListener('pointerdown', e => { if (touchMode) { switchWeapon(i); e.preventDefault(); e.stopPropagation(); } });
    s.appendChild(el);
  });
}
function buildMapButtons() {
  const box = $('mapBtns');
  MAPS.forEach((m, i) => {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'mapBtn'; b.textContent = m.name;
    b.addEventListener('click', () => { audioOn(); newRound(i); });
    box.appendChild(b);
  });
  markMapButtons();
}
function updateHud(dt) {
  const hp = Math.max(0, Math.round(me.hp));
  if (hp !== hudCache.hp) {
    hudCache.hp = hp; $('hpNum').textContent = hp;
    const f = $('hpFill'); f.style.width = hp + '%'; f.style.background = hp > 50 ? 'var(--ok)' : hp > 25 ? 'var(--brass)' : 'var(--alert)';
  }
  const a = me.ammo[me.weapon], w = WEAPONS[me.weapon];
  if (a.clip !== hudCache.clip || a.res !== hudCache.res || me.weapon !== hudCache.w) {
    hudCache.clip = a.clip; hudCache.res = a.res; hudCache.w = me.weapon;
    $('clip').textContent = a.clip; $('reserve').textContent = a.res === Infinity ? '∞' : a.res; $('wname').textContent = w.name;
    const sl = $('slots').children;
    for (let i = 0; i < sl.length; i++) { sl[i].classList.toggle('on', i === me.weapon); sl[i].classList.toggle('dry', me.ammo[i].clip + me.ammo[i].res <= 0); }
  }
  me.hitFlash = Math.max(0, me.hitFlash - dt); me.killFlash = Math.max(0, (me.killFlash || 0) - dt);
  const hm = $('hitmark'); hm.style.opacity = Math.min(1, me.hitFlash * 6); hm.className = me.killFlash > 0 ? 'kill' : '';
  me.hurtFlash = Math.max(0, me.hurtFlash - dt * 1.6);
  $('dmg').style.opacity = me.inGame ? Math.min(0.9, me.hurtFlash + (me.alive && hp < 30 ? 0.22 + Math.sin(NOW * 6) * 0.08 : 0)) : 0;
  $('cross').style.display = me.alive && me.inGame ? '' : 'none';
  $('cross').className = assist.target ? 'lock' : '';
  const dead = me.inGame && !me.alive;
  const deadEl = $('dead');
  if (dead) {
    const left = Math.max(0, me.respawnAt - NOW);
    const txt = me.killedBy + '|' + Math.ceil(left) + '|' + G.state;
    if (txt !== hudCache.dead) { hudCache.dead = txt; deadEl.hidden = false; $('deadWho').textContent = me.killedBy; $('deadIn').textContent = G.state === 'play' ? 'Back in ' + Math.ceil(left) : 'Round over'; }
  } else if (hudCache.dead !== null) { hudCache.dead = null; deadEl.hidden = true; }
  if (bannerUntil && NOW > bannerUntil) { bannerUntil = 0; $('banner').style.opacity = 0; }
  const wantScore = showScore || G.state === 'inter';
  $('score').hidden = !wantScore;
  if (wantScore) drawScore();
  if ((frameNo & 1) === 0 && me.inGame) drawRadar();
}
function drawRadar() {
  const g = radarCtx, c = 56, R = 62;
  g.clearRect(0, 0, 112, 112);
  g.strokeStyle = 'rgba(233,228,214,.16)'; g.lineWidth = 1;
  g.beginPath(); g.arc(c, c, 27, 0, TAU); g.moveTo(c, 4); g.lineTo(c, 108); g.moveTo(4, c); g.lineTo(108, c); g.stroke();
  const fx = -Math.sin(me.yaw), fz = -Math.cos(me.yaw), rx = Math.cos(me.yaw), rz = -Math.sin(me.yaw);
  const plot = (x, z, col, sz) => {
    const dx = x - me.x, dz = z - me.z;
    let u = dx * rx + dz * rz, v = dx * fx + dz * fz;
    const d = Math.hypot(u, v);
    if (d > R) { u *= R / d; v *= R / d; }
    g.fillStyle = col; g.fillRect(Math.round(c + u / R * 50 - sz / 2), Math.round(c - v / R * 50 - sz / 2), sz, sz);
  };
  for (const p of pads) if (NOW >= p.readyAt) plot(p.x, p.z, p.kind === 'hp' ? 'rgba(91,211,140,.7)' : 'rgba(232,195,58,.7)', 3);
  for (const r of remotes.values()) if (r.inGame && r.alive) plot(r.rx, r.rz, hex(AGENT_COLORS[r.color % 8]), 5);
  if (botsOn) for (const b of bots) if (b.alive) plot(b.x, b.z, hex(AGENT_COLORS[b.color % 8]), 5);
  g.fillStyle = '#e9e4d6'; g.beginPath(); g.moveTo(c, c - 6); g.lineTo(c + 4, c + 4); g.lineTo(c - 4, c + 4); g.closePath(); g.fill();
}

// ---------- input ----------
function look(dx, dy, byTouch) {
  if (paused || !me.inGame) return;
  const k = lookSens * (byTouch ? assist.slow : 1);   // thumbs get a little friction over a target
  me.yaw -= dx * k; me.pitch = clamp(me.pitch - dy * k, -1.5, 1.5);
  if (me.yaw > Math.PI) me.yaw -= TAU; else if (me.yaw < -Math.PI) me.yaw += TAU;
}
function lockFailed() { if (hadLock) { if (!paused) setPaused(true); } else if (!noLock) { noLock = true; feedNote('Mouse capture is blocked here: drag to aim'); } }
function grabPointer() {
  if (touchMode || locked || !view.requestPointerLock) return;
  try { const pr = view.requestPointerLock(); if (pr && pr.catch) pr.catch(lockFailed); } catch (err) { lockFailed(); }
}
function setPaused(p) {
  paused = p;
  menuEl.hidden = !p;
  hudEl.hidden = p || !me.inGame;   // no HUD showing through the menu
  inp.f = inp.b = inp.l = inp.r = 0; inp.jump = false; inp.fire = false; mouseDown = false;
  if (p) { if (document.pointerLockElement) document.exitPointerLock(); if (me.inGame) playBtn.textContent = 'Back to the field'; }
  else { nickEl.blur(); view.focus(); grabPointer(); }
}
function enterGame() {
  audioOn();
  const nm = cleanName(nickEl.value);
  if (nm) me.name = nm;
  nickEl.value = me.name;
  try { localStorage.setItem('bc.name', me.name); } catch (err) { /* private mode: the name just is not remembered */ }
  hudEl.hidden = false;
  if (!me.inGame) {
    me.inGame = true; spawnMe();
    showBanner(curMap.name, 'First to ' + KILL_LIMIT + ' · everything breaks', 3.5);
  }
  setPaused(false);
}
playBtn.addEventListener('click', enterGame);
$('pauseBtn').addEventListener('click', () => setPaused(true));
document.addEventListener('pointerlockchange', () => {
  locked = document.pointerLockElement === view;
  if (locked) hadLock = true;
  else if (me.inGame && !paused && hadLock && !noLock) setPaused(true);
});
document.addEventListener('pointerlockerror', lockFailed);
const KEYMAP = { KeyW: 'f', ArrowUp: 'f', KeyS: 'b', ArrowDown: 'b', KeyA: 'l', ArrowLeft: 'l', KeyD: 'r', ArrowRight: 'r' };
addEventListener('keydown', e => {
  if (e.target === nickEl) { if (e.code === 'Enter') enterGame(); return; }
  const c = e.code;
  if (c === 'Tab') { e.preventDefault(); showScore = true; return; }
  if (c === 'Escape') { if (me.inGame) { if (paused) enterGame(); else setPaused(true); } return; }
  if (paused || !me.inGame) return;
  if (KEYMAP[c]) { inp[KEYMAP[c]] = 1; e.preventDefault(); }
  else if (c === 'Space') { inp.jump = true; e.preventDefault(); }
  else if (c === 'KeyR') startReload();
  else if (c === 'KeyQ') switchWeapon(me.lastWeapon);
  else if (c.indexOf('Digit') === 0) switchWeapon(+c.slice(5) - 1);
});
addEventListener('keyup', e => {
  const c = e.code;
  if (c === 'Tab') { showScore = false; return; }
  if (KEYMAP[c]) inp[KEYMAP[c]] = 0;
  else if (c === 'Space') inp.jump = false;
});
addEventListener('blur', () => { inp.f = inp.b = inp.l = inp.r = 0; inp.jump = false; inp.fire = false; mouseDown = false; showScore = false; });
// Without mouse capture, dragging aims: left button also fires, right button only looks.
view.addEventListener('mousedown', e => {
  if (paused || !me.inGame || touchMode) return;
  audioOn();
  if (!locked && !noLock) grabPointer();
  mouseDown = true;
  if (e.button === 0) inp.fire = true;
  e.preventDefault();
});
addEventListener('mouseup', e => { if (e.button === 0) inp.fire = false; if (!e.buttons) mouseDown = false; });
addEventListener('mousemove', e => { if (locked || mouseDown) look((e.movementX || 0) * 0.0023, (e.movementY || 0) * 0.0023); });
addEventListener('wheel', e => { if (paused || !me.inGame) return; switchWeapon((me.weapon + (e.deltaY > 0 ? 1 : WEAPONS.length - 1)) % WEAPONS.length); }, { passive: true });
addEventListener('contextmenu', e => { if (!paused) e.preventDefault(); });
addEventListener('resize', fitView);

function bindTouch() {
  const mv = $('tcMove'), lk = $('tcLook'), stick = $('stick'), nub = $('stickNub'), fireBtn = $('tFire'), jumpBtn = $('tJump');
  let mvId = -1, mx0 = 0, my0 = 0, lkId = -1, lx = 0, ly = 0;
  const cap = (el, e) => { try { el.setPointerCapture(e.pointerId); } catch (err) { /* capture is a nicety */ } };
  mv.addEventListener('pointerdown', e => {
    if (mvId !== -1) return;
    mvId = e.pointerId; mx0 = e.clientX; my0 = e.clientY;
    stick.style.display = 'block'; stick.style.left = mx0 + 'px'; stick.style.top = my0 + 'px';
    cap(mv, e); audioOn(); e.preventDefault();
  });
  mv.addEventListener('pointermove', e => {
    if (e.pointerId !== mvId) return;
    let dx = (e.clientX - mx0) / 44, dy = (e.clientY - my0) / 44;
    const l = Math.hypot(dx, dy);
    if (l > 1) { dx /= l; dy /= l; }
    inp.mx = dx; inp.mz = -dy;
    nub.style.transform = 'translate(' + dx * 34 + 'px,' + dy * 34 + 'px)';
  });
  const mvEnd = e => { if (e.pointerId !== mvId) return; mvId = -1; inp.mx = inp.mz = 0; stick.style.display = 'none'; nub.style.transform = ''; };
  mv.addEventListener('pointerup', mvEnd); mv.addEventListener('pointercancel', mvEnd);
  const lookStart = e => { if (lkId !== -1) return; lkId = e.pointerId; lx = e.clientX; ly = e.clientY; cap(e.currentTarget, e); e.preventDefault(); };
  const lookMove = e => { if (e.pointerId !== lkId) return; look((e.clientX - lx) * 0.0058, (e.clientY - ly) * 0.0058, true); lx = e.clientX; ly = e.clientY; };
  const lookEnd = e => { if (e.pointerId === lkId) lkId = -1; };
  for (const el of [lk, fireBtn]) { el.addEventListener('pointerdown', lookStart); el.addEventListener('pointermove', lookMove); el.addEventListener('pointerup', lookEnd); el.addEventListener('pointercancel', lookEnd); }
  fireBtn.addEventListener('pointerdown', () => { inp.fire = true; audioOn(); });
  const fireEnd = () => { inp.fire = false; };
  fireBtn.addEventListener('pointerup', fireEnd); fireBtn.addEventListener('pointercancel', fireEnd);
  jumpBtn.addEventListener('pointerdown', e => { inp.jump = true; e.preventDefault(); });
  const jumpEnd = () => { inp.jump = false; };
  jumpBtn.addEventListener('pointerup', jumpEnd); jumpBtn.addEventListener('pointercancel', jumpEnd);
  $('tLoad').addEventListener('pointerdown', e => { startReload(); e.preventDefault(); });
  $('tTab').addEventListener('pointerdown', e => { showScore = !showScore; e.preventDefault(); });
}
function enableTouch() {
  if (touchMode) return;
  touchMode = true;
  document.body.classList.add('touch');
  $('tc').hidden = false; $('tc').appendChild($('slots'));   // the weapon row becomes tappable
  me.autoHop = true;
  if (document.pointerLockElement) document.exitPointerLock();
  bindTouch();
  hudCache.w = -1;
}
addEventListener('pointerdown', e => { if (e.pointerType === 'touch') enableTouch(); }, true);
// keep the browser's own gestures (scroll bounce, pinch, double-tap zoom) out of the match
document.addEventListener('touchmove', e => { if (!paused) e.preventDefault(); }, { passive: false });
document.addEventListener('gesturestart', e => e.preventDefault());
document.addEventListener('dblclick', e => e.preventDefault());

// ---------- options ----------
function saveOptions() { try { localStorage.setItem('bc.sens', String(lookSens)); localStorage.setItem('bc.auto', assist.autoFire ? '1' : '0'); } catch (err) { /* not remembered, still applied */ } }
$('sens').addEventListener('input', e => { lookSens = clamp(+e.target.value || 1, 0.5, 2); saveOptions(); });
$('autoFire').addEventListener('change', e => { assist.autoFire = !!e.target.checked; saveOptions(); });
if (document.fullscreenEnabled && document.documentElement.requestFullscreen) {
  const fs = $('fsBtn');
  fs.hidden = false;
  fs.addEventListener('click', () => {
    try {
      const pr = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
      if (pr && pr.catch) pr.catch(() => {});
    } catch (err) { /* refused: the game still plays in the page */ }
  });
}

// ---------- frame loop ----------
function stepGame(dt) {
  chunkBudget = touchMode ? 150 : 240;
  netReceive();
  updateRemotes(dt);
  updateAssist(dt);
  if (me.inGame) updateMe(dt);
  updateBots(dt);
  updateProjectiles(dt);
  processBooms();
  if (NOW >= collapseAt) runCollapse();
  updateDebris(dt); updateParticles(dt); updateTracers(dt); updateBoomFx(dt);
  updatePads(dt);
  roundLogic();
  updateCamera(dt); updateViewModel(dt); updateHud(dt);
  netSend();
}
// If the browser takes the graphics context away (tab in the background, driver reset), wait for it to come back.
let glLost = false;
view.addEventListener('webglcontextlost', e => { e.preventDefault(); glLost = true; });
view.addEventListener('webglcontextrestored', () => { glLost = false; fitView(); });
function drawFrame() {
  if (glLost) return;
  renderer.clear();
  renderer.render(scene, cam);
  renderer.clearDepth();
  renderer.render(vmScene, vmCam);
}
function tick(dt, skipDraw) { NOW += dt; frameNo++; stepGame(dt); if (!skipDraw) drawFrame(); }
let lastStamp = 0;
function loop(ts) {
  requestAnimationFrame(loop);
  const dt = lastStamp ? Math.min(0.05, (ts - lastStamp) / 1000) : 0.016;
  lastStamp = ts;
  if (dt > 0) tick(dt);
  // slow device? make the pixels a step chunkier (at most twice) until the frame rate recovers
  slowEma = lerp(slowEma, dt, 0.04);
  if (slowEma > 0.034 && lowRes < 2 && frameNo - lowResAt > 150) { lowRes++; lowResAt = frameNo; slowEma = 0.02; fitView(); }
}
let slowEma = 0.016, lowResAt = 0;

// ---------- start ----------
let booted = false;
function boot(saved) {
  if (booted) return;
  booted = true;
  let stored = '';
  try { stored = localStorage.getItem('bc.name') || ''; } catch (err) { /* storage unavailable */ }
  me.name = cleanName((saved && saved.name) || stored) || 'Agent ' + (10 + Math.floor(Math.random() * 90));
  nickEl.value = me.name;
  let sens = saved && saved.sens, auto = saved && saved.auto;
  try { if (sens === undefined) sens = localStorage.getItem('bc.sens'); if (auto === undefined) auto = localStorage.getItem('bc.auto'); } catch (err) { /* defaults */ }
  lookSens = clamp(+sens || 1, 0.5, 2); $('sens').value = lookSens;
  assist.autoFire = !(auto === '0' || auto === false); $('autoFire').checked = assist.autoFire;
  makeBots();
  loadMap(0);
  fitView(); buildSlots(); buildMapButtons(); refreshNetUi();
  if (window.matchMedia('(pointer:coarse)').matches) enableTouch();
  initNet();
  if (!window.__BC_NOLOOP) requestAnimationFrame(loop);
}
// A republish reloads the page for everyone: keep the codename across it.
if (window.claude && window.claude.hot && window.claude.hot.snapshot) window.claude.hot.snapshot(() => ({ name: me.name, sens: lookSens, auto: assist.autoFire }));
if (window.claude && window.claude.hot && window.claude.hot.ready) { window.claude.hot.ready(boot); setTimeout(() => boot({}), 1500); }
else boot((window.claude && window.claude.hot && window.claude.hot.data) || {});

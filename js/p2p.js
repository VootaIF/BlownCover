// p2p.js — multiplayer when the game runs on its own website, outside Claude.
// Browsers talk to each other directly over WebRTC (PeerJS finds the other players). The first
// player into a room hosts it and passes everyone's updates along; if the host leaves, one of the
// others takes over. It offers the same small interface net.js uses for the Claude room:
// presence(), peers(), onPeers(), onConnection().

const P2P_PREFIX = 'blowncover-v1-';
const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // no look-alikes (0/O, 1/I)

function cleanRoomCode(v) {
  return String(v == null ? '' : v).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}
function randomRoomCode() {
  let s = '';
  for (let i = 0; i < 5; i++) s += ROOM_ALPHABET[(Math.random() * ROOM_ALPHABET.length) | 0];
  return s;
}

function makeP2PRoom(code, onStatus) {
  const label = Array.from({ length: 16 }, () => ROOM_ALPHABET[(Math.random() * ROOM_ALPHABET.length) | 0]).join('').toLowerCase();
  const opts = Object.assign({ debug: 0 }, window.__BC_PEER_OPTS || {});
  const others = new Map();    // label -> { ver, pres }
  const conns = new Set();     // host only: one connection per guest
  const connCbs = [];
  let mine = Object.freeze({}), ver = 0, snap = Object.freeze([]);
  let peer = null, hostConn = null, isHost = false, live = false, closed = false, retryTimer = 0, joinTimer = 0, tries = 0;
  const room = { code, status: 'connecting', host: false };

  const entry = (id, pres, self) => Object.freeze({ peer: id, by: null, isMe: self, sameTab: self, kind: 'viewer', guest: false, presence: pres, updatedAt: Date.now() });
  function rebuild() {
    const list = [entry(label, mine, true)];
    others.forEach((o, id) => list.push(entry(id, o.pres, false)));
    snap = Object.freeze(list);
  }
  function setLive(v, status) {
    room.status = status; room.host = isHost;
    if (v !== live) { live = v; for (const f of connCbs) { try { f(v); } catch (err) { /* a listener's problem, not ours */ } } }
    if (onStatus) onStatus();
  }
  function accept(id, v, pres) {
    if (typeof id !== 'string' || id === label || id.length > 40 || !pres || typeof pres !== 'object' || Array.isArray(pres)) return false;
    const o = others.get(id);
    if (o && !(v > o.ver)) return false;   // updates can arrive out of order: keep only the newest
    others.set(id, { ver: +v || 0, pres: Object.freeze(pres) });
    rebuild();
    return true;
  }
  function drop(id) { if (others.delete(id)) rebuild(); }
  function sendTo(c, msg) { try { if (c && c.open) c.send(msg); } catch (err) { /* that link is going away; its close handler cleans up */ } }
  function retry(delay) {
    if (closed) return;
    clearTimeout(retryTimer); clearTimeout(joinTimer);
    if (peer) { try { peer.destroy(); } catch (err) { /* already gone */ } peer = null; }
    hostConn = null; isHost = false; conns.clear(); others.clear(); rebuild();
    tries++;
    setLive(false, tries > 6 ? 'offline' : 'connecting');
    retryTimer = setTimeout(tryHost, delay);
  }

  // Step 1: try to be the host by claiming the room's well-known id.
  function tryHost() {
    if (closed) return;
    let p;
    try { p = new window.Peer(P2P_PREFIX + code, opts); } catch (err) { setLive(false, 'offline'); return; }
    peer = p;
    p.on('open', () => { if (peer !== p) return; isHost = true; tries = 0; setLive(true, 'live'); });
    p.on('connection', c => { if (peer === p) hostAccept(c); });
    p.on('disconnected', () => { if (peer === p && !closed && isHost) { try { p.reconnect(); } catch (err) { /* retried by the error handler */ } } });
    p.on('error', err => {
      if (peer !== p) return;
      if (err && err.type === 'unavailable-id' && !isHost) { try { p.destroy(); } catch (e2) { /* fine */ } peer = null; joinAsGuest(); }
      else if (!isHost) retry(1500 + Math.random() * 2000);
      // a host keeps its open links through signalling hiccups; nothing to do
    });
  }
  function hostAccept(c) {
    if (conns.size >= 15) { try { c.close(); } catch (err) { /* full room */ } return; }
    conns.add(c);
    let who = '';
    c.on('open', () => {
      sendTo(c, { t: 'p', id: label, v: ver, p: mine });
      others.forEach((o, id) => sendTo(c, { t: 'p', id, v: o.ver, p: o.pres }));
    });
    c.on('data', m => {
      if (!m || typeof m !== 'object' || m.t !== 'p') return;
      if (!who) { if (typeof m.id !== 'string' || others.has(m.id) || m.id === label) return; who = m.id; }
      if (m.id !== who) return;   // a guest speaks only for itself
      if (accept(who, m.v, m.p)) conns.forEach(k => { if (k !== c) sendTo(k, { t: 'p', id: who, v: m.v, p: m.p }); });
    });
    const gone = () => {
      if (!conns.delete(c)) return;
      if (who) { drop(who); conns.forEach(k => sendTo(k, { t: 'bye', id: who })); }
    };
    c.on('close', gone); c.on('error', gone);
  }

  // Step 2: the room already has a host, so connect to it.
  function joinAsGuest() {
    if (closed) return;
    let p;
    try { p = new window.Peer(opts); } catch (err) { setLive(false, 'offline'); return; }
    peer = p; isHost = false;
    const lost = () => { if (peer === p) retry(300 + Math.random() * 1500); };   // host left: someone takes over
    p.on('open', () => {
      if (peer !== p) return;
      const c = p.connect(P2P_PREFIX + code, { serialization: 'json' });
      hostConn = c;
      joinTimer = setTimeout(() => { if (peer === p && !live) lost(); }, 9000);
      c.on('open', () => { if (peer !== p) return; clearTimeout(joinTimer); tries = 0; setLive(true, 'live'); sendTo(c, { t: 'p', id: label, v: ver, p: mine }); });
      c.on('data', m => {
        if (peer !== p || !m || typeof m !== 'object') return;
        if (m.t === 'p') accept(m.id, m.v, m.p); else if (m.t === 'bye' && typeof m.id === 'string') drop(m.id);
      });
      c.on('close', lost); c.on('error', lost);
    });
    p.on('error', () => lost());
  }

  room.presence = patch => {
    const next = Object.assign({}, mine);
    for (const k in patch) { if (patch[k] === null) delete next[k]; else next[k] = patch[k]; }
    mine = Object.freeze(next); ver++;
    rebuild();
    const msg = { t: 'p', id: label, v: ver, p: mine };
    if (isHost) conns.forEach(c => sendTo(c, msg)); else sendTo(hostConn, msg);
    return Promise.resolve();
  };
  room.peers = () => snap;
  room.onPeers = () => () => {};
  room.connected = () => live;
  room.onConnection = fn => { connCbs.push(fn); setTimeout(() => fn(live), 0); return () => { const i = connCbs.indexOf(fn); if (i >= 0) connCbs.splice(i, 1); }; };
  room.leave = () => { closed = true; clearTimeout(retryTimer); clearTimeout(joinTimer); if (peer) { try { peer.destroy(); } catch (err) { /* gone */ } } };
  addEventListener('pagehide', room.leave);   // tell the others right away instead of timing out
  rebuild();
  tryHost();
  return room;
}

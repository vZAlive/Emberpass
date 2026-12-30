import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const PORT = Number(process.env.PORT || 8787);
const MAX_ROOM = Math.min(Number(process.env.MAX_ROOM_SIZE || 16), 16);
const ORIGINS = (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
const GRACE_MS = 30000;
const DIST = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.glb': 'model/gltf-binary', '.webp': 'image/webp', '.json': 'application/json' };
const WEATHERS = ['clear', 'cloudy', 'lightrain', 'heavyrain', 'storm', 'fog', 'snow', 'windy'];
const MAPS = ['alpine', 'himalaya'];
const EMOTES = ['wave', 'thumbs', 'laugh', 'sit', 'rev', 'flash', 'horn', 'warm'];
const DAY_SECONDS = 1200; // one full day in auto mode

const rooms = new Map();

const server = http.createServer(async (req, res) => {
  if (req.url === '/health') { res.end(JSON.stringify({ ok: true, rooms: rooms.size })); return; }
  try {
    const url = decodeURIComponent((req.url || '/').split('?')[0]);
    const file = path.join(DIST, url === '/' ? 'index.html' : url);
    if (!file.startsWith(DIST + path.sep)) throw new Error('outside');
    const body = await readFile(file);
    const cache = /^\/(models|tex|trees)\//.test(url) ? { 'cache-control': 'public, max-age=86400' } : {};
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', ...cache });
    res.end(body);
  } catch { res.writeHead(404); res.end('Not found. Run "npm run build" first.'); }
});

const wss = new WebSocketServer({
  server, maxPayload: 2048,
  verifyClient: ({ origin }) => !ORIGINS.length || ORIGINS.includes(origin),
});

const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e]/g, '').trim().slice(0, n);
const num = (v, lo, hi, d = 0) => Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
const send = (ws, msg) => { if (ws && ws.readyState === 1 && ws.bufferedAmount < 256e3) ws.send(JSON.stringify(msg)); };
const broadcast = (room, msg, except) => { for (const p of room.players.values()) if (p.id !== except) send(p.ws, msg); };

function newCode() {
  const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let c;
  do { c = Array.from({ length: 6 }, () => A[crypto.randomInt(A.length)]).join(''); } while (rooms.has(c));
  return c;
}
function envNow(room) {
  const e = room.env;
  if (e.auto) {
    const now = Date.now();
    e.time = (e.time + (now - e.at) / 1000 * 24 / DAY_SECONDS) % 24;
    e.at = now;
    if (now > e.nextWeather) {
      const pool = ['clear', 'clear', 'cloudy', 'cloudy', 'lightrain', 'heavyrain', 'fog', 'windy', 'storm'];
      e.weather = pool[crypto.randomInt(pool.length)];
      e.nextWeather = now + 90000 + crypto.randomInt(120000);
    }
  }
  return { time: e.time, weather: e.weather, auto: e.auto };
}
function profile(m) {
  return {
    name: clean(m.name, 16) || 'Rider',
    bike: num(m.bike, 0, 5) | 0,
    helmet: num(m.helmet, 0, 2) | 0,
    helmetColor: num(m.helmetColor, 0, 0xffffff) | 0,
    gloves: num(m.gloves, 0, 0xffffff) | 0,
    pants: num(m.pants, 0, 0xffffff) | 0,
    boots: num(m.boots, 0, 0xffffff) | 0,
    backpack: !!m.backpack,
    paint: num(m.paint, 0, 0xffffff) | 0,
    rim: num(m.rim, 0, 0xffffff) | 0,
    suit: num(m.suit, 0, 0xffffff) | 0,
    decal: !!m.decal,
    acc: !!m.acc,
  };
}
const publicPlayer = p => ({ id: p.id, ...p.profile, state: p.state, away: !p.ws });
const roomInfo = r => ({ host: r.host, locked: r.locked, max: r.max, code: r.code, map: r.map });

function enter(ws, room, player, resumed) {
  player.ws = ws;
  ws.room = room; ws.player = player;
  send(ws, {
    t: 'joined', id: player.id, token: player.token, resumed, seed: room.seed,
    room: roomInfo(room), env: envNow(room), mark: room.mark,
    players: [...room.players.values()].filter(p => p !== player).map(publicPlayer),
  });
  broadcast(room, { t: 'enter', player: publicPlayer(player), resumed }, player.id);
}
function makePlayer(room, m) {
  const player = { id: room.nextId++, token: crypto.randomBytes(16).toString('hex'), profile: profile(m), state: null, at: 0, chat: [], strikes: 0, lastEmote: 0 };
  room.players.set(player.id, player);
  return player;
}
function remove(room, player) {
  clearTimeout(player.timer);
  if (!room.players.delete(player.id)) return;
  broadcast(room, { t: 'exit', id: player.id });
  if (!room.players.size) { rooms.delete(room.code); return; }
  if (room.host === player.id) {
    room.host = ([...room.players.values()].find(p => p.ws) || room.players.values().next().value).id;
    broadcast(room, { t: 'room', room: roomInfo(room) });
  }
}

const handlers = {
  create(ws, m) {
    if (rooms.size >= 500) return send(ws, { t: 'error', msg: 'Server is full. Try again later.' });
    const room = {
      code: newCode(), map: MAPS.includes(m.map) ? m.map : 'alpine', players: new Map(), nextId: 1, locked: false, mark: null,
      max: num(m.max, 2, MAX_ROOM, 8) | 0, seed: crypto.randomInt(1e9),
      env: { time: num(m.time, 0, 24, 17.3), weather: 'clear', auto: true, at: Date.now(), nextWeather: Date.now() + 150000 },
    };
    rooms.set(room.code, room);
    const p = makePlayer(room, m);
    room.host = p.id;
    enter(ws, room, p, false);
  },
  join(ws, m) {
    const room = rooms.get(clean(m.code, 6).toUpperCase());
    if (!room) return send(ws, { t: 'error', msg: 'No room with that code.' });
    const old = m.token && [...room.players.values()].find(p => p.token === m.token);
    if (old) {
      clearTimeout(old.timer);
      if (old.ws && old.ws !== ws) { old.ws.room = null; old.ws.close(); }
      old.at = 0; // position check restarts after a gap
      return enter(ws, room, old, true);
    }
    if (room.locked) return send(ws, { t: 'error', msg: 'That room is locked by its host.' });
    if (room.players.size >= room.max) return send(ws, { t: 'error', msg: 'That room is full.' });
    enter(ws, room, makePlayer(room, m), false);
  },
  s(ws, m, room, p) {
    if (!Array.isArray(m.s) || (m.s.length !== 9 && m.s.length !== 14) || !m.s.every(Number.isFinite)) return;
    const [x, y, z, yaw, lean, pitch, steer, speed, flags] = m.s;
    const s = [num(x, -800, 800), num(y, -50, 400), num(z, -800, 800), num(yaw, -1e4, 1e4), num(lean, -1.4, 1.4), num(pitch, -1.6, 1.6), num(steer, -1, 1), num(speed, -30, 100), flags | 0];
    // On foot (flag 16): walker x, z, heading, jump height and activity. It may not stray far from the parked bike.
    if ((s[8] & 16) && m.s.length === 14) s.push(num(m.s[9], s[0] - 220, s[0] + 220, s[0]), num(m.s[10], s[2] - 220, s[2] + 220, s[2]), num(m.s[11], -1e4, 1e4), num(m.s[12], 0, 3), num(m.s[13], 0, 15) | 0);
    const now = Date.now();
    // Reject impossible jumps. A reset (flag 8) is allowed at most every 3 s.
    if (p.state && p.at) {
      const dt = Math.max(0.05, (now - p.at) / 1000);
      const d = Math.hypot(s[0] - p.state[0], s[2] - p.state[2]);
      const reset = (s[8] & 8) && now - (p.lastReset || 0) > 3000;
      if (reset) p.lastReset = now;
      else if (d > 100 * dt + 6) {
        if (++p.strikes < 20) return send(ws, { t: 'correct', s: p.state });
      }
    }
    p.strikes = 0; p.state = s; p.at = now; p.dirty = true;
  },
  chat(ws, m, room, p) {
    const text = clean(m.text, 200);
    if (!text) return;
    const now = Date.now();
    p.chat = p.chat.filter(t => now - t < 8000);
    if (p.chat.length >= 5) return send(ws, { t: 'error', msg: 'Slow down a little before sending more.' });
    p.chat.push(now);
    broadcast(room, { t: 'chat', id: p.id, name: p.profile.name, text, at: now });
  },
  emote(ws, m, room, p) {
    if (!EMOTES.includes(m.e) || Date.now() - p.lastEmote < 400) return;
    p.lastEmote = Date.now();
    broadcast(room, { t: 'emote', id: p.id, e: m.e }, p.id);
  },
  profile(ws, m, room, p) {
    p.profile = profile(m);
    broadcast(room, { t: 'enter', player: publicPlayer(p), update: true }, p.id);
  },
  mark(ws, m, room, p) {
    room.mark = m.clear ? null : { x: num(m.x, -800, 800), z: num(m.z, -800, 800), by: p.profile.name };
    broadcast(room, { t: 'mark', mark: room.mark });
  },
  env(ws, m, room, p) {
    if (room.host !== p.id) return;
    envNow(room);
    if (Number.isFinite(m.time)) room.env.time = num(m.time, 0, 24);
    if (WEATHERS.includes(m.weather)) { room.env.weather = m.weather; room.env.nextWeather = Date.now() + 150000; }
    if (typeof m.auto === 'boolean') room.env.auto = m.auto;
    room.env.at = Date.now();
    broadcast(room, { t: 'env', env: envNow(room) });
  },
  lock(ws, m, room, p) {
    if (room.host !== p.id) return;
    room.locked = !!m.locked;
    broadcast(room, { t: 'room', room: roomInfo(room) });
  },
  kick(ws, m, room, p) {
    const target = room.players.get(m.id);
    if (room.host !== p.id || !target || target === p) return;
    send(target.ws, { t: 'kicked' });
    if (target.ws) { target.ws.room = null; target.ws.close(); }
    remove(room, target);
  },
  ping(ws, m) { send(ws, { t: 'pong', at: m.at, now: Date.now() }); },
  leave(ws, m, room, p) { ws.room = null; remove(room, p); },
};

wss.on('connection', ws => {
  ws.alive = true; ws.budget = 80;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('error', () => {});
  ws.on('message', data => {
    if (--ws.budget < 0) return;
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (!m || typeof m.t !== 'string' || !Object.hasOwn(handlers, m.t)) return;
    const entry = m.t === 'create' || m.t === 'join';
    if (entry && ws.room) { const r = ws.room; ws.room = null; remove(r, ws.player); }
    if (!entry && m.t !== 'ping' && !ws.room) return;
    handlers[m.t](ws, m, ws.room, ws.player);
  });
  ws.on('close', () => {
    const { room, player } = ws;
    if (!room || player.ws !== ws) return;
    player.ws = null; // keep the seat for a reconnect
    broadcast(room, { t: 'away', id: player.id });
    player.timer = setTimeout(() => remove(room, player), GRACE_MS);
  });
});

setInterval(() => { // movement snapshots, only for players who moved
  for (const room of rooms.values()) {
    const moved = [...room.players.values()].filter(p => p.dirty);
    if (!moved.length) continue;
    const list = moved.map(p => [p.id, ...p.state.map(v => Math.round(v * 100) / 100)]);
    broadcast(room, { t: 'snap', at: Date.now(), p: list });
    for (const p of moved) p.dirty = false;
  }
}, 1000 / 15);
setInterval(() => { for (const r of rooms.values()) broadcast(r, { t: 'env', env: envNow(r) }); }, 5000);
setInterval(() => { for (const ws of wss.clients) ws.budget = 80; }, 1000);
setInterval(() => {
  for (const ws of wss.clients) { if (!ws.alive) { ws.terminate(); continue; } ws.alive = false; ws.ping(); }
}, 15000);

server.listen(PORT, () => console.log(`Emberpass server on http://localhost:${PORT}`));

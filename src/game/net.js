// WebSocket client: clock sync, reconnect with the same seat, and snapshot interpolation.
const DELAY = 160;
export function serverUrl() {
  const q = new URLSearchParams(location.search).get('server');
  return q || import.meta.env.VITE_SERVER_URL || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.port === '5173' ? location.hostname + ':8787' : location.host}`;
}

export function createNet(on) {
  let ws, joined = null, closing = false, tries = 0, pinger;
  const api = {
    players: new Map(), id: 0, offset: 0, ping: 0, online: false,
    now: () => Date.now() + api.offset,
    send(m) { if (ws?.readyState === 1) ws.send(JSON.stringify(m)); },
    connect(entry) {
      closing = false;
      if (ws) { ws.onclose = null; ws.close(); }
      try { ws = new WebSocket(serverUrl()); } catch { return on.error('Cannot reach the multiplayer server.'); }
      ws.onopen = () => {
        api.send(entry); api.send({ t: 'ping', at: Date.now() });
        clearInterval(pinger); pinger = setInterval(() => api.send({ t: 'ping', at: Date.now() }), 3000);
      };
      ws.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch { return; } receive(m); };
      ws.onclose = () => {
        clearInterval(pinger); api.online = false;
        if (closing) return;
        if (joined && tries++ < 12) { on.status('Connection lost. Reconnecting…'); setTimeout(() => api.connect({ ...joined.entry, t: 'join', code: joined.code, token: joined.token }), Math.min(5000, 600 * tries)); }
        else { joined = null; on.error(tries ? 'Could not reconnect.' : 'Cannot reach the multiplayer server. You can still ride solo.'); tries = 0; on.gone(); }
      };
      api.entry = entry;
    },
    leave() { closing = true; api.send({ t: 'leave' }); ws?.close(); joined = null; api.online = false; api.players.clear(); },
    // Where a remote player was DELAY ms ago, blended between the two nearest snapshots.
    sample(p) {
      const buf = p.buf, t = api.now() - DELAY;
      if (!buf.length) return null;
      while (buf.length > 2 && buf[1].at < t) buf.shift();
      const a = buf[0], b = buf[1] || a;
      const u = b.at === a.at ? 1 : Math.max(0, Math.min(1.25, (t - a.at) / (b.at - a.at))); // small extrapolation covers late packets
      const v = b.s.map((x, i) => (a.s[i] ?? x) + (x - (a.s[i] ?? x)) * u);
      return { x: v[0], y: v[1], z: v[2], yaw: v[3], lean: v[4], pitch: v[5], steer: v[6], speed: v[7], flags: b.s[8], foot: b.s[8] & 16 && v.length === 14 ? { x: v[9], z: v[10], yaw: b.s[11], hop: v[12], act: b.s[13] } : null };
    },
  };
  const addPlayer = p => {
    const old = api.players.get(p.id);
    const entry = { ...old, ...p, buf: old?.buf || [] };
    if (p.state && !entry.buf.length) entry.buf.push({ at: api.now(), s: p.state });
    api.players.set(p.id, entry);
    return entry;
  };
  function receive(m) {
    if (m.t === 'joined') {
      tries = 0; api.online = true; api.id = m.id;
      joined = { code: m.room.code, token: m.token, entry: api.entry };
      api.players.clear(); m.players.forEach(addPlayer);
      on.joined(m);
    } else if (m.t === 'enter') { addPlayer(m.player); on.enter(m.player, m.update || m.resumed); }
    else if (m.t === 'exit') { const p = api.players.get(m.id); api.players.delete(m.id); on.exit(m.id, p); }
    else if (m.t === 'away') { const p = api.players.get(m.id); if (p) { p.away = true; on.players(); } }
    else if (m.t === 'snap') for (const [id, ...s] of m.p) {
      const p = api.players.get(id);
      if (p) { p.away = false; p.buf.push({ at: m.at, s }); if (p.buf.length > 20) p.buf.shift(); }
    }
    else if (m.t === 'pong') {
      const rtt = Date.now() - m.at; api.ping = rtt;
      api.offset = m.now + rtt / 2 - Date.now();
    }
    else if (m.t === 'error' && !api.online) { closing = true; ws.close(); joined = null; on.error(m.msg); on.gone(); }
    else if (m.t === 'kicked') { closing = true; joined = null; on.error('The host removed you from the room.'); on.gone(); }
    else on[m.t]?.(m);
  }
  return api;
}

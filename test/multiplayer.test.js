// Real server, real sockets: create, join, sync, chat, host rules, validation, leave, reconnect.
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import WebSocket from 'ws';

const PORT = 8799;
const server = spawn('node', ['server/index.js'], { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise(r => server.stdout.once('data', r));
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function client() {
  const ws = new WebSocket(`ws://localhost:${PORT}`);
  const inbox = [];
  ws.on('message', d => inbox.push(JSON.parse(d)));
  await new Promise(r => ws.once('open', r));
  return {
    ws, inbox,
    send: m => ws.send(JSON.stringify(m)),
    async next(type, ok = () => true) {
      for (let i = 0; i < 200; i++) {
        const k = inbox.findIndex(m => m.t === type && ok(m));
        if (k >= 0) return inbox.splice(k, 1)[0];
        await sleep(10);
      }
      throw new Error('timeout waiting for ' + type);
    },
  };
}
let passed = 0;
const check = (name, cond) => { assert.ok(cond, name); passed++; console.log('  ok', name); };

try {
  const a = await client(), b = await client();
  a.send({ t: 'create', name: 'Asha', bike: 2 });
  const ja = await a.next('joined');
  check('room code generated', /^[A-Z2-9]{6}$/.test(ja.room.code));
  b.send({ t: 'join', code: 'ZZZZZZ' });
  check('bad code refused', (await b.next('error')).msg.includes('No room'));
  b.send({ t: 'join', code: ja.room.code.toLowerCase(), name: 'Ravi', bike: 1 });
  const jb = await b.next('joined');
  check('second client joins and sees host', jb.players[0].name === 'Asha');
  check('host told about newcomer', (await a.next('enter')).player.name === 'Ravi');

  a.send({ t: 's', s: [10, 5, 10, 0, 0.2, 0, 0.1, 12, 0] });
  const snap = await b.next('snap');
  check('movement and lean synced', snap.p[0][1] === 10 && snap.p[0][5] === 0.2);
  a.send({ t: 's', s: [600, 5, 600, 0, 0, 0, 0, 12, 0] });
  check('teleport rejected with correction', (await a.next('correct')).s[0] === 10);

  b.send({ t: 'chat', text: '  <b>hello</b>  ' });
  const chat = await a.next('chat');
  check('chat delivered with name and time', chat.text === '<b>hello</b>' && chat.name === 'Ravi' && chat.at > 0);
  for (let i = 0; i < 8; i++) b.send({ t: 'chat', text: 'spam' + i });
  check('spam throttled', (await b.next('error')).msg.includes('Slow down'));
  check('sender gets exactly one echo', a.inbox.concat(b.inbox).filter(m => m.t === 'chat' && m.text === '<b>hello</b>').length === 1);
  b.send({ t: 'emote', e: 'wave' });
  check('emote relayed', (await a.next('emote')).e === 'wave');

  a.send({ t: 's', s: [10, 5, 10, 0, 0, 0, 0, 0, 16, 12, 11, 1, 0, 5] });
  const walk = await b.next('snap', m => m.p[0].length === 15);
  check('walking rider synced', walk.p[0][10] === 12 && walk.p[0][11] === 11);
  a.send({ t: 's', s: [10, 5, 10, 0, 0, 0, 0, 0, 16, 700, 700, 1, 0, 0] });
  check('walker kept near the bike', (await b.next('snap', m => m.p[0].length === 15)).p[0][10] === 230);
  const h = await client();
  h.send({ t: 'create', map: 'himalaya' });
  check('room remembers its map', (await h.next('joined')).room.map === 'himalaya');
  h.ws.close();

  b.send({ t: 'env', weather: 'snow' });
  await sleep(100);
  check('guest cannot change weather', !b.inbox.some(m => m.t === 'env' && m.env.weather === 'snow'));
  a.send({ t: 'env', weather: 'heavyrain', time: 6, auto: false });
  const env = await b.next('env', m => m.env.weather === 'heavyrain');
  check('host weather and time shared', env.env.time === 6 && env.env.auto === false);

  b.ws.terminate();
  await a.next('away');
  const b2 = await client();
  b2.send({ t: 'join', code: ja.room.code, token: jb.token });
  const rj = await b2.next('joined');
  check('reconnect keeps same seat', rj.resumed && rj.id === jb.id);
  b2.send({ t: 'leave' });
  check('leave announced', (await a.next('exit')).id === jb.id);

  const extra = [];
  for (let i = 0; i < 15; i++) { const c = await client(); c.send({ t: 'join', code: ja.room.code, name: 'L' + i }); extra.push(c); }
  await sleep(300);
  check('default capacity of 8 enforced', extra.filter(c => c.inbox.some(m => m.t === 'joined')).length === 7);
  extra.forEach(c => c.ws.close());
  console.log(`multiplayer: ${passed} checks passed`);
} finally { server.kill(); }
process.exit(0);

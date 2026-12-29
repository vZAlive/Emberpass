// An automated rider laps each road with the real terrain, to prove the handling is controllable.
import assert from 'node:assert/strict';
import { BIKES } from '../src/bike/specs.js';
import { createState, step } from '../src/bike/physics.js';

const map = process.argv[2];
if (!map) {
  const { execFileSync } = await import('node:child_process');
  for (const m of ['alpine', 'himalaya']) process.stdout.write(execFileSync(process.execPath, [new URL(import.meta.url).pathname, m]));
} else {
  globalThis.location = { search: `?map=${map}`, href: 'http://x/' };
  const T = await import('../src/world/terrain.js');
  for (const spec of [BIKES[0], BIKES[2]]) {
    const start = T.road[0], next = T.road[1];
    const s = createState(start.x, start.z, Math.atan2(next.x - start.x, next.z - start.z), start.y);
    const world = { wet: 0, snow: 0, windX: 0, colliders: () => [], ground: T.ground };
    const n = T.road.length, dt = 1 / 120;
    let i = 0, t = 0, worst = 0, done = 0, fastest = 0;
    const curve = k => { const a = T.road[k % n], b = T.road[(k + 3) % n], c = T.road[(k + 6) % n]; const h1 = Math.atan2(b.x - a.x, b.z - a.z), h2 = Math.atan2(c.x - b.x, c.z - b.z); return Math.abs(Math.atan2(Math.sin(h2 - h1), Math.cos(h2 - h1))) / Math.max(1, Math.hypot(c.x - b.x, c.z - b.z)); };
    while (done < n && t < 900) {
      while (Math.hypot(T.road[(i + 1) % n].x - s.x, T.road[(i + 1) % n].z - s.z) < Math.hypot(T.road[i].x - s.x, T.road[i].z - s.z)) { i = (i + 1) % n; done++; }
      const ahead = T.road[(i + 2 + Math.round(Math.abs(s.speed) / 7)) % n];
      const err = Math.atan2(Math.sin(Math.atan2(ahead.x - s.x, ahead.z - s.z) - s.yaw), Math.cos(Math.atan2(ahead.x - s.x, ahead.z - s.z) - s.yaw));
      let safe = 24;
      for (let k = 0; k < 14; k++) safe = Math.min(safe, Math.sqrt((map === "himalaya" ? 1.7 : 3) / Math.max(curve(i + k), 1e-4) + k * 20));
      const steer = Math.max(-1, Math.min(1, -err * (Math.abs(s.speed) < 8 ? 3.2 : 2.2)));
      step(s, { steer, throttle: s.speed < safe ? 0.7 : 0, front: s.speed > safe + 1 ? 0.45 : 0, rear: s.speed > safe + 1 ? 0.35 : 0 }, spec, world, dt);
      t += dt; const dNow = T.nearRoad(s.x, s.z).d; if (process.env.TRACE && Math.round(t * 120) % 6000 === 0) console.log(t.toFixed(0), "i", i, done, s.x.toFixed(0), s.z.toFixed(0), "v", (s.speed * 3.6).toFixed(1), "safe", (safe * 3.6).toFixed(0), "err", err.toFixed(2), "lean", s.lean.toFixed(2), "d", dNow.toFixed(1), s.air, s.comp.map(v => v.toFixed(2)).join(), s.front.toFixed(0), s.rear.toFixed(0), s.gear); if (process.env.TRACE && dNow > 7.5 && worst <= 7.5) console.log("OFF at", t.toFixed(1), i, s.x.toFixed(0), s.z.toFixed(0), (s.speed * 3.6).toFixed(0), (safe * 3.6).toFixed(0), s.air, s.lean.toFixed(2), s.pitch.toFixed(2)); worst = Math.max(worst, dNow); fastest = Math.max(fastest, s.speed);
    }
    console.log(`${map.padEnd(9)} ${spec.name.padEnd(13)} lap ${t.toFixed(0)} s, top ${(fastest * 3.6).toFixed(0)} km/h, furthest from centre line ${worst.toFixed(1)} m`);
    assert.ok(done >= n, 'completes a lap');
    assert.ok(worst < T.ROAD_HALF + 2.5, 'stays on the road');
  }
}

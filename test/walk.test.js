import assert from 'node:assert/strict';
import { createWalker, WALK_SPEED, RUN_SPEED } from '../src/walk/walker.js';

const DT = 1 / 60;
function walk(ground, seconds, move, opts = {}) {
  const w = createWalker(0, 0, 0, ground);
  let slide = 0, planted = 0, stretch = 0, maxStep = 0, prev = w.feet.map(f => ({ ...f }));
  for (let t = 0; t < seconds; t += DT) {
    const before = w.speed;
    w.update(DT, typeof move === 'function' ? move(t) : move, { ground, ...opts });
    maxStep = Math.max(maxStep, Math.abs(w.speed - before));
    const p = w.pose();
    w.feet.forEach((f, i) => {
      if (f.swing === null && prev[i].swing === null) { const d = p.hip.distanceTo(p.feet[i]) - 0.88; slide = Math.max(slide, Math.hypot(f.x - prev[i].x, f.z - prev[i].z)); planted++; stretch = Math.max(stretch, p.hip.distanceTo(p.feet[i]) - 0.88); }
    });
    prev = w.feet.map(f => ({ ...f }));
  }
  return { w, slide, planted, stretch, maxStep };
}
const flat = () => 0, slope = (x, z) => z * 0.25, rough = (x, z) => Math.sin(x * 2.1) * 0.08 + Math.sin(z * 3.3) * 0.1;
for (const [name, ground] of [['flat', flat], ['slope', slope], ['uneven', rough]]) {
  for (const [gait, run] of [['walk', false], ['run', true]]) {
    const r = walk(ground, 6, { x: 0, z: 1 }, { run });
    console.log(`${name.padEnd(7)} ${gait.padEnd(5)} speed ${r.w.speed.toFixed(2)} m/s, planted-foot drift ${(r.slide * 1000).toFixed(2)} mm, leg over-reach ${(Math.max(0, r.stretch) * 100).toFixed(1)} cm`);
    assert.ok(r.planted > 100 && r.slide < 1e-9, 'planted feet never slide');
    assert.ok(r.stretch < 0.06, 'legs reach their feet');
    assert.ok(r.maxStep < 0.12, 'speed changes smoothly');
  }
}
assert.ok(walk(flat, 3, { x: 0, z: 1 }).w.speed > WALK_SPEED * 0.95);
assert.ok(walk(flat, 3, { x: 0, z: 1 }, { run: true }).w.speed > RUN_SPEED * 0.95);
assert.ok(walk(slope, 3, { x: 0, z: 1 }).w.speed < WALK_SPEED * 0.9, 'slower uphill');
const stop = walk(flat, 4, t => ({ x: 0, z: t < 2 ? 1 : 0 }));
assert.ok(stop.w.speed === 0 && stop.w.feet.every(f => Math.abs(f.z - stop.w.z) < 0.15), 'stops and brings its feet together');
const turn = walk(flat, 2, { x: 1, z: 0 });
assert.ok(Math.abs(turn.w.yaw - Math.PI / 2) < 0.01, 'turns to face travel');
const wall = createWalker(0, 0, 0, flat);
for (let i = 0; i < 300; i++) wall.update(DT, { x: 0, z: 1 }, { ground: flat, colliders: () => [-0.6, -0.2, 0.2, 0.6].map(x => ({ x, z: 3, r: 0.25 })) });
assert.ok(wall.z < 2.6, 'stopped by walls');
const cliff = walk((x, z) => z > 2 ? 2 : 0, 4, { x: 0, z: 1 });
assert.ok(cliff.w.z < 2.1, 'cannot walk up a ledge');
const jump = createWalker(0, 0, 0, flat); jump.update(DT, { x: 0, z: 0 }, { ground: flat, jump: true });
let high = 0; for (let i = 0; i < 90; i++) { jump.update(DT, { x: 0, z: 0 }, { ground: flat }); high = Math.max(high, jump.hop); }
assert.ok(high > 0.5 && jump.hop === 0, 'jumps and lands');
console.log('walking: all checks passed');

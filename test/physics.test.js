import assert from 'node:assert/strict';
import { BIKES } from '../src/bike/specs.js';
import { createState, step } from '../src/bike/physics.js';

const DT = 1 / 120;
const flat = (surface = 'asphalt', extra = {}) => ({ wet: 0, snow: 0, windX: 0, colliders: () => [], ground: () => ({ y: 0, surface }), ...extra });
const idle = { steer: 0, throttle: 0, front: 0, rear: 0 };
function run(s, spec, world, input, seconds) {
  for (let t = 0; t < seconds; t += DT) step(s, { ...idle, ...input }, spec, world, DT);
  return s;
}
const fresh = spec => run(createState(), spec, flat(), {}, 2);
const timeTo = (spec, world, v) => { const s = fresh(spec); let t = 0; while (s.speed < v && t < 30) { step(s, { ...idle, throttle: 1 }, spec, world, DT); t += DT; } return t; };
function stopDistance(spec, world) {
  const s = fresh(spec); s.vz = 27.8;
  const z = s.z; let t = 0;
  while (s.speed > 0.5 || t < 0.1) { step(s, { ...idle, front: 0.9, rear: 0.4 }, spec, world, DT); t += DT; assert.ok(t < 30); }
  return s.z - z;
}

console.log('bike            0-100 km/h  100-0 dry  100-0 wet  top km/h  dirt 0-60');
const rows = BIKES.map(spec => {
  const rest = fresh(spec);
  assert.ok(Number.isFinite(rest.y) && Math.abs(rest.vy) < 0.05, 'suspension settles');
  assert.ok(rest.comp[0] > 0.1 && rest.comp[1] > 0.1, 'both wheels grounded');
  const top = run(fresh(spec), spec, flat(), { throttle: 1 }, 45).speed * 3.6;
  const r = { name: spec.name, accel: timeTo(spec, flat(), 27.8), dry: stopDistance(spec, flat()), wet: stopDistance(spec, flat('asphalt', { wet: 1 })), top, dirt: timeTo(spec, flat('dirt'), 16.7) };
  console.log(r.name.padEnd(16), r.accel.toFixed(1).padStart(6) + ' s', r.dry.toFixed(0).padStart(8) + ' m', r.wet.toFixed(0).padStart(8) + ' m', r.top.toFixed(0).padStart(8), r.dirt.toFixed(1).padStart(9) + ' s');
  assert.ok(r.wet > r.dry * 1.1, 'wet roads lengthen braking');
  assert.ok(top > spec.top * 3.6 * 0.7, 'reaches a sensible top speed');
  return r;
});
const spec = BIKES[0];
const right = run(Object.assign(fresh(spec), { vz: 20 }), spec, flat(), { steer: 1, throttle: 0.4 }, 1.5);
assert.ok(right.lean > 0.3 && right.yaw < -0.3 && right.vx < 0, 'leans into and turns right');
assert.ok(right.slip < 0.5, 'holds grip on dry asphalt');
const drift = run(Object.assign(fresh(spec), { vz: 20 }), spec, flat(), { steer: 1, throttle: 0.8, drift: true }, 1.2);
assert.ok(drift.slip > right.slip + 0.2, 'drift slides more');
const hill = flat('asphalt', { ground: (x, z) => ({ y: z * 0.12, surface: 'asphalt' }) });
assert.ok(timeTo(spec, hill, 20) > timeTo(spec, flat(), 20), 'uphill is slower');
const jump = fresh(spec); jump.y += 3; step(jump, idle, spec, flat(), DT); assert.ok(jump.air, 'airborne detected');
run(jump, spec, flat(), {}, 3); assert.ok(!jump.air && Math.abs(jump.vy) < 0.1 && Math.abs(jump.pitch) < 0.05, 'lands and recovers');
const wall = flat('asphalt', { colliders: () => [{ x: 0, z: 12, r: 1 }] });
const hit = run(Object.assign(fresh(spec), { vz: 15 }), spec, wall, { throttle: 1 }, 2);
assert.ok(hit.z < 11, 'does not pass through obstacles');
const best = key => rows.reduce((a, b) => (key === 'top' ? b[key] > a[key] : b[key] < a[key]) ? b : a).name;
assert.ok(new Set([best('accel'), best('dirt'), best('top'), 'Hare 250']).size > 1, 'no single bike wins everything');
assert.notEqual(best('dirt'), best('top'));
console.log('physics: all checks passed');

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

// ---- steering behaviour at different speeds ----
const at = kmh => Object.assign(fresh(spec), { vz: kmh / 3.6 });
const hold = (kmh, surface = 'asphalt', steer = 1, extra = {}) => {
  const s = at(kmh), world = flat(surface, extra), v = kmh / 3.6;
  const drag = () => Math.min(1, 0.02 + v * v * 0.6 * spec.drag / (spec.power * 1000 / Math.max(v, 4)));
  let first = 0, halfLean = 0, t = 0, maxRate = 0, prev = 0;
  while (t < 4) {
    step(s, { ...idle, steer, throttle: s.speed < v ? Math.min(1, drag() + (v - s.speed) * 0.3) : 0 }, spec, world, DT); t += DT;
    if (t < 0.15) first = Math.min(first, s.bar);
    maxRate = Math.max(maxRate, Math.abs(s.yaw - prev) < 3 ? Math.abs(s.yaw - prev) / DT : 0); prev = s.yaw;
  }
  const radius = Math.hypot(s.vx, s.vz) / Math.max(1e-6, Math.abs(s.latAccel) / Math.hypot(s.vx, s.vz));
  return { kmh, surface, lean: s.lean * 180 / Math.PI, radius, counter: first * 180 / Math.PI, bar: s.bar * 180 / Math.PI, speed: s.speed * 3.6, slip: s.slip };
};
console.log('\nfull lock held     lean°   radius   bar°   first 0.15 s bar°');
const sweep = [10, 30, 60, 100, 160].map(k => hold(k));
for (const r of sweep) console.log(`${String(r.kmh).padStart(4)} km/h asphalt ${r.lean.toFixed(1).padStart(6)} ${r.radius.toFixed(1).padStart(7)} m ${r.bar.toFixed(1).padStart(6)} ${r.counter.toFixed(2).padStart(8)}`);
assert.ok(sweep[0].radius < 5 && sweep[0].bar > 20, 'tight low-speed turns with the bars turned');
assert.ok(sweep[3].radius > 60 && sweep[3].bar < 5, 'wide arcs at speed with barely any bar angle');
assert.ok(sweep[3].radius > sweep[0].radius * 15, '10 and 100 km/h turn very differently');
assert.ok(sweep[0].lean < sweep[2].lean, 'leans less when slow');
assert.ok(sweep[3].counter < -0.2 && sweep[0].counter > -0.2, 'countersteers at speed, not at walking pace');
const radii = ['asphalt', 'dirt', 'gravel', 'mud', 'snow'].map(x => { const r = hold(60, x); console.log(`  60 km/h ${x.padEnd(8)} lean ${r.lean.toFixed(1)}°  radius ${r.radius.toFixed(0)} m`); return r.radius; });
assert.ok(radii[0] < radii[2] && radii[2] < radii[3] && radii[3] < radii[4], 'looser ground means wider turns');
assert.ok(hold(60, 'asphalt', 1, { wet: 1 }).radius > radii[0] * 1.1, 'wet asphalt turns wider');
// smoothness: no instant lean, and it stands back up when released
const soft = at(100); run(soft, spec, flat(), { steer: 1, throttle: 0.5 }, 0.1);
assert.ok(Math.abs(soft.lean) < 0.12, 'no sudden lean');
run(soft, spec, flat(), { steer: 1, throttle: 0.5 }, 2); run(soft, spec, flat(), { throttle: 0.5 }, 2);
assert.ok(Math.abs(soft.lean) < 0.03 && Math.abs(soft.bar) < 0.01, 'returns upright and straight');
const straight = at(120); run(straight, spec, flat(), { throttle: 0.6 }, 5);
assert.ok(Math.abs(straight.x) < 0.01 && Math.abs(straight.yaw) < 0.001, 'holds a straight line hands-off');
const trail = at(80); run(trail, spec, flat(), { steer: 1, throttle: 0.4 }, 2); const before = Math.abs(trail.lean); run(trail, spec, flat(), { steer: 1, front: 0.9 }, 0.8);
assert.ok(Math.abs(trail.lean) < before - 0.15, 'braking in a corner stands the bike up');
console.log('steering: all checks passed');

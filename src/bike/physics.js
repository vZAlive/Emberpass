// Single-track vehicle model. No three.js, so it runs in Node tests.
const G = 9.81, clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const SURFACES = {
  asphalt: { mu: 1.05, wet: 0.66, roll: 0.012, off: false },
  dirt: { mu: 0.72, wet: 0.62, roll: 0.035, off: true },
  gravel: { mu: 0.6, wet: 0.85, roll: 0.05, off: true },
  grass: { mu: 0.55, wet: 0.65, roll: 0.06, off: true },
  snow: { mu: 0.3, wet: 0.9, roll: 0.07, off: true },
  water: { mu: 0.35, wet: 1, roll: 0.45, off: true },
};
export function grip(spec, surface, wet, snow) {
  let s = SURFACES[surface];
  if (snow > 0.5 && surface !== 'water') s = SURFACES.snow;
  const tyre = s.off ? 0.55 + spec.offroad * 0.5 : spec.grip;
  return { mu: s.mu * tyre * (1 - wet * (1 - s.wet)), roll: s.roll * (s.off ? 1.6 - spec.offroad : 1) };
}

export function createState(x = 0, z = 0, yaw = 0, y = 0) {
  return { x, y: y + 0.6, z, yaw, vx: 0, vz: 0, vy: 0, pitch: 0, pitchV: 0, lean: 0, steer: 0, speed: 0, slip: 0, air: false,
    front: 0, rear: 0, comp: [0, 0], gear: 1, rpm: 1200, spin: 0, surface: 'asphalt', accel: 0, crash: 0, drift: false, wheelie: 0 };
}

// input: steer -1..1 (positive = right), throttle, front, rear 0..1, drift, clutch, shift -1/0/1
export function step(s, inp, spec, world, dt) {
  const fx = Math.sin(s.yaw), fz = Math.cos(s.yaw);
  let vf = s.vx * fx + s.vz * fz;            // forward speed
  let vl = s.vx * fz - s.vz * fx;            // speed toward the bike's left
  const L = spec.base, half = L / 2;

  // Wheel ground detection and suspension: two spring-dampers drive heave and pitch.
  const k = spec.mass / 2 * G / (spec.travel * 0.45) * spec.stiff, damp = 1.25 * Math.sqrt(k * spec.mass / 2);
  let lift = 0, moment = 0;
  const load = [0, 0], gy = [0, 0];
  let surface = null;
  for (let w = 0; w < 2; w++) {
    const off = w === 0 ? half : -half;
    const g = world.ground(s.x + fx * off, s.z + fz * off);
    gy[w] = g.y; if (w === 1 || !surface) surface = g.surface;
    const hub = s.y + Math.sin(s.pitch) * off;       // +pitch = nose up
    const rest = g.y + spec.travel * 1.05;
    const c = clamp(rest - hub, 0, spec.travel * 1.6);
    if (c > 0) {
      const vHub = s.vy + s.pitchV * off;
      const rate = -vHub + vf * clamp((g.y - (w ? gy[0] : g.y)) / L, -1, 1) * 0;
      let force = Math.max(0, k * c + damp * rate);
      if (c >= spec.travel) force += k * 8 * (c - spec.travel);   // bump stop
      load[w] = force;
    }
    s.comp[w] = c / spec.travel;
  }
  s.surface = surface;
  s.air = load[0] + load[1] < 1;
  lift = load[0] + load[1];
  moment = (load[0] - load[1]) * half;

  const { mu, roll } = grip(spec, surface, world.wet, world.snow);

  // Engine: automatic or manual six-speed
  const ratio = g => spec.top * (0.24 + 0.152 * (g - 1));
  if (inp.shift && inp.manual) s.gear = clamp(s.gear + inp.shift, 1, 6);
  if (!inp.manual) {
    if (s.gear < 6 && vf > ratio(s.gear) * 0.92) s.gear++;
    else if (s.gear > 1 && vf < ratio(s.gear - 1) * 0.62) s.gear--;
  }
  const rev = clamp(Math.abs(vf) / ratio(s.gear), 0, 1.05);
  const target = 1200 + 9800 * (inp.clutch ? inp.throttle : Math.max(rev, inp.throttle * 0.25));
  s.rpm += (target - s.rpm) * Math.min(1, dt * 9);
  const power = spec.power * 1000;
  let drive = 0;
  if (inp.throttle > 0 && !inp.clutch && world.fuel !== 0) {
    const launch = spec.mass * G * 0.68 * (spec.torque || 1);
    drive = inp.throttle * Math.min(launch, power / Math.max(Math.abs(vf), 4));
    if (inp.manual) drive *= rev >= 1.0 ? 0 : clamp(0.35 + rev * 1.3, 0, 1);
    drive *= clamp((spec.top - vf) / (spec.top * 0.06), 0, 1);
  }

  // Braking, limited per wheel by the load it actually carries (weight transfer).
  const fMax = mu * load[0] * 1.05, rMax = mu * load[1];
  const moving = Math.abs(vf) > 0.15 ? Math.sign(vf) : 0;
  let fb = inp.front * spec.mass * G * 0.82 * spec.brake, rb = inp.rear * spec.mass * G * 0.45 * spec.brake;
  const rearLocked = rb > rMax && moving !== 0;
  fb = Math.min(fb, fMax); rb = Math.min(rb, rMax * (rearLocked ? 0.78 : 1));
  const engineBrake = !inp.clutch && inp.throttle < 0.05 && !s.air ? spec.mass * (0.5 + rev * 1.1) : 0;
  const spinLimit = rMax * 1.02;
  const wheelspin = drive > spinLimit;
  if (wheelspin) drive = spinLimit * 0.85;

  const incline = Math.atan2(gy[0] - gy[1], L);
  let along = drive - (fb + rb + engineBrake + roll * lift) * moving - 0.5 * 1.2 * spec.drag * vf * Math.abs(vf);
  along -= s.air ? 0 : spec.mass * G * Math.sin(incline);
  let next = vf + along / spec.mass * dt;
  if (moving !== 0 && Math.sign(next) !== moving && drive === 0) next = 0;
  // Hold still when stopped; gentle reverse paddling when braking at a standstill.
  if (Math.abs(next) < 0.3 && drive === 0) next = 0;
  if (inp.rear > 0.5 && inp.throttle === 0 && vf <= 0.1 && !s.air) next = Math.max(-2, vf - 2.5 * dt);
  s.accel = (next - vf) / dt; vf = next;

  // Steering: at speed you lean to turn; at walking pace the bars steer.
  const v = Math.abs(vf);
  const available = Math.atan(mu * 0.98);
  const limit = Math.min(spec.maxLean, inp.drift ? spec.maxLean : available + 0.08);
  const stability = clamp((v - 1.5) / 6, 0, 1);
  const wantLean = inp.steer * limit * stability * (s.air ? 0.3 : 1);
  const rate = 3.6 * spec.turn * clamp(1.25 - v / 110, 0.55, 1.2);
  s.lean += clamp(wantLean - s.lean, -rate * dt, rate * dt);
  s.steer += (inp.steer * clamp(1 - v / 20, 0.12, 1) - s.steer) * Math.min(1, dt * 10);
  const lowYaw = vf * Math.tan(s.steer * 0.62) / L;
  const leanYaw = v > 0.5 ? G * Math.tan(s.lean) / Math.max(v, 3) * Math.sign(vf) : 0;
  let yawRate = -(lowYaw * (1 - stability) + leanYaw * stability);   // right turn lowers yaw
  if (inp.drift && v > 6) yawRate -= inp.steer * 0.9;
  if (s.air) yawRate *= 0.1;

  // Tyres cancel sideways velocity up to their grip limit; beyond it the bike slides.
  s.yaw += yawRate * dt;
  const nx = Math.sin(s.yaw), nz = Math.cos(s.yaw);
  let wx = fx * vf + fz * vl, wz = fz * vf - fx * vl;
  wx += (world.windX || 0) * (spec.mass > 380 ? 0.2 : 1) * dt;
  let nf = wx * nx + wz * nz, nl = wx * nz - wz * nx;
  if (!s.air) {
    let cap = mu * G * (rearLocked ? 0.45 : 1) * (inp.drift ? 0.42 : 1.12) * (wheelspin ? 0.75 : 1);
    const need = Math.abs(nl) / dt;
    const applied = Math.min(need, cap);
    nl -= Math.sign(nl) * applied * dt;
    if (!inp.drift && !rearLocked && applied < cap) nf = Math.sign(nf) * Math.hypot(nf, applied * dt * 0.2);
  }
  s.slip = clamp(Math.abs(nl) / 4 + (rearLocked && v > 4 ? 0.7 : 0) + (wheelspin && v < 15 ? 0.5 : 0), 0, 1);
  s.drift = v > 6 && Math.abs(nl) > 2;
  s.vx = nx * nf + nz * nl; s.vz = nz * nf - nx * nl;
  s.speed = nf;

  // Heave and pitch
  s.vy += (lift / spec.mass - G) * dt;
  s.y += s.vy * dt;
  const inertia = spec.mass * L * L * 0.16;
  const transfer = clamp(s.accel, -12, 12) * spec.mass * 0.11;   // squat and dive
  let pitchA = (moment + (s.air ? 0 : transfer)) / inertia;
  if (s.air) pitchA += (inp.throttle - inp.front - inp.rear) * 1.6 - s.pitchV * 0.6;
  // Wheelie: rider pulls back with throttle and the lean-back control.
  if (inp.wheelie && inp.throttle > 0.5 && v > 3 && v < 25 && !s.air) pitchA += s.pitch < 0.55 ? 9 : -4;
  s.pitchV += pitchA * dt; s.pitchV *= 1 - Math.min(1, dt * (s.air ? 0.2 : 2.2));
  s.pitch = clamp(s.pitch + s.pitchV * dt, -0.8, 0.9);
  s.wheelie = s.pitch - incline > 0.18 && s.comp[0] === 0 && s.comp[1] > 0 ? s.wheelie + dt : 0;

  // Never sink through the ground
  const floor = (gy[0] + gy[1]) / 2 - 0.02;
  if (s.y < floor) { s.y = floor; if (s.vy < 0) s.vy = 0; }

  s.x = clamp(s.x + s.vx * dt, -740, 740);
  s.z = clamp(s.z + s.vz * dt, -740, 740);

  // Solid obstacles: push out and bleed off the velocity into them.
  s.crash = Math.max(0, s.crash - dt);
  for (const c of world.colliders(s.x, s.z)) {
    for (const off of [half, -half]) {
      const px = s.x + Math.sin(s.yaw) * off, pz = s.z + Math.cos(s.yaw) * off;
      const dx = px - c.x, dz = pz - c.z, d = Math.hypot(dx, dz), min = c.r + 0.35;
      if (d >= min || d < 1e-4) continue;
      const ux = dx / d, uz = dz / d, into = s.vx * ux + s.vz * uz;
      s.x += ux * (min - d); s.z += uz * (min - d);
      if (into < 0) {
        s.vx -= ux * into * 1.25; s.vz -= uz * into * 1.25;
        if (into < -8) { s.vx *= 0.35; s.vz *= 0.35; s.crash = 1.2; }
      }
    }
  }
  s.spin += vf / spec.wheel * dt;
  s.front = load[0]; s.rear = load[1];
  return s;
}

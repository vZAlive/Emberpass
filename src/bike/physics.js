// Single-track vehicle model. No three.js, so it runs in Node tests.
const G = 9.81, clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
export const STEER_LOCK = 0.6;   // handlebar stop, radians
const COM_HEIGHT = 0.62;
export const SURFACES = {   // mu grip, wet multiplier, rolling drag, rough = how much it unsettles the bars
  asphalt: { mu: 1.05, wet: 0.66, roll: 0.012, rough: 0, off: false },
  dirt: { mu: 0.72, wet: 0.62, roll: 0.035, rough: 0.55, off: true },
  gravel: { mu: 0.6, wet: 0.85, roll: 0.05, rough: 1, off: true },
  grass: { mu: 0.55, wet: 0.65, roll: 0.06, rough: 0.6, off: true },
  mud: { mu: 0.4, wet: 0.85, roll: 0.14, rough: 1.2, off: true },
  snow: { mu: 0.3, wet: 0.9, roll: 0.07, rough: 0.5, off: true },
  water: { mu: 0.35, wet: 1, roll: 0.45, rough: 0.8, off: true },
};
// Dirt turns to mud once it has rained enough.
export const surfaceUnder = (surface, wet) => surface === 'dirt' && wet > 0.45 ? 'mud' : surface;
export function grip(spec, surface, wet, snow) {
  let s = SURFACES[surface];
  if (snow > 0.5 && surface !== 'water') s = SURFACES.snow;
  const tyre = s.off ? 0.55 + spec.offroad * 0.5 : spec.grip;
  return { mu: s.mu * tyre * (1 - wet * (1 - s.wet)), roll: s.roll * (s.off ? 1.6 - spec.offroad : 1), rough: s.rough * (1.15 - spec.offroad * 0.75) };
}

export function createState(x = 0, z = 0, yaw = 0, y = 0) {
  return { x, y: y + 0.6, z, yaw, vx: 0, vz: 0, vy: 0, pitch: 0, pitchV: 0, lean: 0, steer: 0, speed: 0, slip: 0, air: false,
    front: 0, rear: 0, comp: [0, 0], leanV: 0, bar: 0, cmd: 0, course: yaw, beta: 0, latAccel: 0, impact: 0, gear: 1, rpm: 1200, spin: 0, surface: 'asphalt', accel: 0, crash: 0, drift: false, wheelie: 0 };
}

// input: steer -1..1 (positive = right), throttle, front, rear 0..1, drift, clutch, shift -1/0/1
export function step(s, inp, spec, world, dt) {
  // Speed is measured along the direction of travel (course); the body may point slightly off it in a slide.
  const groundSpeed = Math.hypot(s.vx, s.vz);
  let vf = s.vx * Math.sin(s.yaw) + s.vz * Math.cos(s.yaw);
  if (groundSpeed > 0.6) {
    vf = groundSpeed * (vf < 0 ? -1 : 1);
    s.course = Math.atan2(s.vx * Math.sign(vf), s.vz * Math.sign(vf));   // picks up deflections from collisions
  } else s.course = s.yaw;
  const fx = Math.sin(s.yaw), fz = Math.cos(s.yaw);
  const wasAir = s.air, sinkSpeed = -s.vy;
  const L = spec.base, half = L / 2;

  // Wheel ground detection and suspension: two spring-dampers drive heave and pitch.
  const k = spec.mass / 2 * G / (spec.travel * 0.45) * spec.stiff, damp = 1.25 * Math.sqrt(k * spec.mass / 2);
  let lift = 0, moment = 0;
  const load = [0, 0], gy = [0, 0];
  let surface = null;
  const under = [half, -half].map(off => world.ground(s.x + fx * off, s.z + fz * off));
  // How fast the road itself rises or falls beneath a moving bike; the dampers work relative to that.
  const groundRise = vf * clamp((under[0].y - under[1].y) / L, -0.6, 0.6);
  for (let w = 0; w < 2; w++) {
    const off = w === 0 ? half : -half, g = under[w];
    gy[w] = g.y; if (w === 1 || !surface) surface = g.surface;
    const hub = s.y + Math.sin(s.pitch) * off;       // +pitch = nose up
    const rest = g.y + spec.travel * 1.05;
    const px = s.x + fx * off, pz = s.z + fz * off;
    const bump = (SURFACES[g.surface]?.rough || 0) * 0.014 * Math.sin(px * 4.7 + pz * 2.9) * Math.sin(px * 1.9 - pz * 5.3);
    const c = clamp(rest + bump - hub, 0, spec.travel * 1.6);
    if (c > 0) {
      const vHub = s.vy + s.pitchV * off;
      const rate = groundRise - vHub;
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

  surface = s.surface = surfaceUnder(surface, world.wet);
  const { mu, roll, rough } = grip(spec, surface, world.wet, world.snow);
  s.impact = wasAir && !s.air ? Math.max(0, sinkSpeed) : 0;   // how hard the last landing was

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
  // Climbing shifts weight onto the back wheel, descending onto the front.
  const climb = s.air ? 0 : spec.mass * G * Math.sin(Math.atan2(gy[0] - gy[1], L)) * 0.45;
  const fMax = mu * Math.max(0, load[0] - climb) * 1.05, rMax = mu * Math.max(0, load[1] + climb);
  const moving = Math.abs(vf) > 0.15 ? Math.sign(vf) : 0;
  let fb = inp.front * spec.mass * G * 0.82 * spec.brake, rb = inp.rear * spec.mass * G * 0.45 * spec.brake;
  const rearLocked = rb > rMax && moving !== 0;
  fb = Math.min(fb, fMax); rb = Math.min(rb, rMax * (rearLocked ? 0.78 : 1));
  const engineBrake = !inp.clutch && inp.throttle < 0.05 && !s.air ? spec.mass * (0.5 + rev * 1.1) : 0;
  const spinLimit = rMax * 1.02;
  const wheelspin = drive > spinLimit;
  if (wheelspin) drive = spinLimit * 0.93;

  const incline = Math.atan2(gy[0] - gy[1], L);
  let along = drive - (fb + rb + engineBrake + roll * lift) * moving - 0.5 * 1.2 * spec.drag * vf * Math.abs(vf);
  along -= s.air ? 0 : spec.mass * G * Math.sin(incline);
  let next = vf + along / spec.mass * dt;
  if (moving !== 0 && Math.sign(next) !== moving && drive === 0) next = 0;
  // Hold still when stopped; gentle reverse paddling when braking at a standstill.
  if (Math.abs(next) < 0.3 && drive === 0) next = 0;
  if (inp.rear > 0.5 && inp.throttle === 0 && vf <= 0.1 && !s.air) next = Math.max(-2, vf - 2.5 * dt);
  if (s.impact > 4) next *= 1 - Math.min(0.3, (s.impact - 4) * 0.04);
  s.accel = (next - vf) / dt; vf = next;

  // ---- Steering ----
  // A motorcycle turns by leaning. Rolling it needs a sideways tyre force, and that same force bends
  // the path: a = g.tan(lean) - h.lean'' / cos(lean). So to roll right the front wheel first steers
  // slightly left (countersteer), and only once leaned over does it steer into the corner.
  const v = Math.abs(vf);
  const want = clamp(inp.steer, -1, 1);
  s.cmd += clamp(want - s.cmd, -5.5 * dt, 5.5 * dt);   // takes the edge off on/off keys

  // Grip left for cornering after braking and driving have used their share (friction circle).
  const used = s.air ? 0 : Math.min(Math.abs(s.accel) * 0.75, mu * G * 0.96);
  const avail = Math.sqrt((mu * G) ** 2 - used ** 2);
  const leanGrip = Math.min(spec.maxLean, Math.atan(mu * (inp.drift ? 1.1 : 0.95)));
  const leanRadius = Math.atan(v * v * Math.tan(STEER_LOCK) / (L * G));   // limited by turning circle when slow
  const leanMax = Math.min(leanGrip, leanRadius);
  let leanTarget = s.cmd * leanMax;
  leanTarget *= 1 - 0.3 * inp.front * smooth(3, 12, v);                  // front brake stands the bike up

  // Direct bar steering at walking pace hands over to balancing by lean as speed builds.
  const balance = smooth(1.8, 6.5, v);
  const lowBar = s.cmd * STEER_LOCK * (1 - 0.3 * smooth(0, 6, v));
  const lowAccel = v * v * Math.tan(lowBar) / L;

  // Roll response: a sporty bike flicks over quicker, speed (gyroscopic effect) and loose ground slow it.
  const omega = 4.8 * spec.turn * clamp(1.12 - v / 160, 0.65, 1.1) * (1 - Math.min(0.3, rough * 0.18));
  const rollMax = 1.9 * spec.turn * clamp(1.15 - v / 150, 0.6, 1);
  let rollAccel = omega * omega * (leanTarget - s.lean) - 2 * 0.92 * omega * s.leanV;
  rollAccel = clamp(rollAccel, -11 * spec.turn, 11 * spec.turn);
  if (s.air) rollAccel = -s.leanV * 0.8 + s.cmd * 0.6;
  s.leanV = clamp(s.leanV + rollAccel * dt, -rollMax, rollMax);
  s.lean = clamp(s.lean + s.leanV * dt, -1.2, 1.2);
  if (!s.air) {
    const low = Math.atan(lowAccel / G);
    s.lean += (low - s.lean) * (1 - balance) * Math.min(1, dt * 7);
    s.leanV *= 1 - (1 - balance) * Math.min(1, dt * 8);
  }

  let lat = G * Math.tan(s.lean) - COM_HEIGHT * (Math.abs(s.leanV) < rollMax ? rollAccel : 0) / Math.cos(s.lean);
  lat = lowAccel + (lat - lowAccel) * balance;
  let excess = 0;
  if (!s.air && Math.abs(lat) > avail) {          // tyres cannot deliver it: the bike runs wide
    excess = Math.abs(lat) - avail; lat = Math.sign(lat) * avail;
    s.lean += (Math.sign(s.lean) * Math.min(Math.abs(s.lean), Math.atan(avail / G) + 0.08) - s.lean) * Math.min(1, dt * 2.5);
  }
  if (s.air) lat = 0;
  s.latAccel = lat;

  // Handlebar angle that produces this path (bicycle model: a = v^2 . tan(angle) / wheelbase)
  const barDynamic = clamp(Math.atan(lat * L / Math.max(v * v, 4)), -STEER_LOCK, STEER_LOCK);
  const barWant = lowBar + (barDynamic - lowBar) * balance;
  s.bar += clamp(barWant - s.bar, -4.5 * dt, 4.5 * dt);
  s.steer = clamp(s.bar / 0.55, -1, 1);

  // Rear-wheel slides: handbrake drift, locked rear, or spinning up while leaned.
  const slideSide = Math.abs(s.cmd) > 0.1 ? Math.sign(s.cmd) : Math.sign(s.lean);
  let beta = 0;
  if (!s.air && v > 6) beta = slideSide * (inp.drift ? 0.42 : rearLocked ? 0.28 : wheelspin && Math.abs(s.lean) > 0.25 ? 0.2 : 0);
  s.beta += (beta - s.beta) * Math.min(1, dt * (beta ? 4 : 6));

  // Loose ground nudges the wheels about.
  const shake = Math.sin(s.x * 2.3 + s.z * 1.7) * Math.sin(s.x * 0.9 - s.z * 3.1);
  const wander = s.air ? 0 : shake * rough * Math.min(v, 22) * 0.006 * (world.wet > 0.4 ? 1.3 : 1);
  s.bar += wander * 0.12;

  // Turning right lowers yaw. Path curvature is lateral acceleration over speed.
  let yawRate = v > 0.25 ? -lat / Math.max(v, 1.2) * (v < 1.2 ? v / 1.2 : 1) * Math.sign(vf) : 0;
  if (!s.air) yawRate -= (inp.drift && v > 6 ? s.cmd * 0.55 : 0) + wander;
  s.course = wrap(s.course + yawRate * dt);
  // The body follows the course, offset by any slide; in the air it keeps the heading it left with.
  if (!s.air) s.yaw = v > 0.6 ? wrap(s.course - s.beta) : wrap(s.yaw + yawRate * dt);
  if (inp.drift && v > 6 && !s.air) vf -= Math.sign(vf) * Math.abs(s.beta) * 5 * dt;

  s.vx = Math.sin(s.course) * vf; s.vz = Math.cos(s.course) * vf;
  s.vx += (world.windX || 0) * (spec.mass > 380 ? 0.2 : 1) * dt;
  s.speed = vf;
  s.slip = clamp(excess / 3 + Math.abs(s.beta) * 2 + (rearLocked && v > 4 ? 0.5 : 0) + (wheelspin && v < 15 ? 0.5 : 0), 0, 1);
  s.drift = v > 6 && (Math.abs(s.beta) > 0.14 || excess > 1.5);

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

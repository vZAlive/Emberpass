// On-foot locomotion and animation. No scene access, so it runs in Node tests.
// Feet are planted at world positions and stay put until they lift, so they cannot slide.
import * as THREE from 'three';

export const WALK_SPEED = 1.55, RUN_SPEED = 4.3;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const LEG = 0.855, ANKLE = 0.08, HIP = 0.915, SIDE = 0.105;

export function createWalker(x, z, yaw, ground) {
  const floor = ground(x, z);
  const w = {
    x, z, y: floor, yaw, vx: 0, vz: 0, vy: 0, hop: 0, speed: 0, turn: 0, accel: 0, phase: 0, time: 0,
    feet: [-1, 1].map(s => { const px = x + Math.cos(yaw) * s * SIDE, pz = z - Math.sin(yaw) * s * SIDE; return { side: s, x: px, z: pz, y: ground(px, pz), from: V(), to: V(), swing: null, pitch: 0 }; }),
  };

  // move: world-space wish direction with length 0..1
  w.update = (dt, move, { run = false, jump = false, colliders = () => [], ground }) => {
    const mag = Math.min(1, Math.hypot(move.x, move.z));
    let wish = mag * (run ? RUN_SPEED : WALK_SPEED);
    let facing = w.yaw;
    if (mag > 0.05) {
      const heading = Math.atan2(move.x, move.z), diff = wrap(heading - w.yaw);
      facing = w.yaw + clamp(diff, -dt * (w.speed > 2.5 ? 6 : 9), dt * (w.speed > 2.5 ? 6 : 9));
      wish *= Math.max(0.15, Math.cos(Math.min(Math.abs(diff), 1.5)));   // turn first, then stride out
      // slower uphill, a touch quicker down
      const grade = (ground(w.x + Math.sin(heading) * 0.6, w.z + Math.cos(heading) * 0.6) - w.y) / 0.6;
      wish *= clamp(1 - grade * 0.7, 0.45, 1.12);
    }
    w.turn = lerp(w.turn, wrap(facing - w.yaw) / Math.max(dt, 1e-3), Math.min(1, dt * 8));
    w.yaw = wrap(facing);
    // Momentum: ramps up when starting, settles a little faster when stopping.
    const tx = Math.sin(w.yaw) * wish, tz = Math.cos(w.yaw) * wish;
    const rate = (w.hop > 0 ? 1.5 : mag > 0.05 ? (w.speed < wish ? 5.5 : 4.5) : 9) * dt;
    const dvx = tx - w.vx, dvz = tz - w.vz, dv = Math.hypot(dvx, dvz), k = dv > rate ? rate / dv : 1;
    w.vx += dvx * k; w.vz += dvz * k;

    let nx = w.x + w.vx * dt, nz = w.z + w.vz * dt;
    for (const c of colliders(nx, nz)) {
      const d = Math.hypot(nx - c.x, nz - c.z), min = c.r + 0.24;
      if (d < min && d > 1e-4) { nx = c.x + (nx - c.x) / d * min; nz = c.z + (nz - c.z) / d * min; }
    }
    const next = ground(nx, nz);
    // Small ledges are stepped up; walls of rock and deep water are not.
    if (next - w.y < 0.5 + w.hop && next > -0.6) { w.x = nx; w.z = nz; } else { w.vx *= 0.3; w.vz *= 0.3; }

    if (jump && w.hop === 0) { w.vy = 3.6; w.hop = 0.001; }
    if (w.hop > 0) { w.vy -= 9.81 * dt; w.hop += w.vy * dt; if (w.hop <= 0) { w.hop = 0; w.vy = 0; } }
    settle(dt, ground);
  };

  // Drive the same animation from positions received over the network.
  w.follow = (dt, px, pz, yawNow, hop, ground) => {
    const k = Math.min(1, dt * 10);
    const far = Math.hypot(px - w.x, pz - w.z) > 4;
    const vx = far ? 0 : (px - w.x) * k / Math.max(dt, 1e-3), vz = far ? 0 : (pz - w.z) * k / Math.max(dt, 1e-3);
    w.x = far ? px : w.x + (px - w.x) * k; w.z = far ? pz : w.z + (pz - w.z) * k;
    w.vx = lerp(w.vx, vx, Math.min(1, dt * 8)); w.vz = lerp(w.vz, vz, Math.min(1, dt * 8));
    if (Math.hypot(w.vx, w.vz) < 0.08) w.vx = w.vz = 0;
    const d = wrap(yawNow - w.yaw);
    w.turn = lerp(w.turn, d * k / Math.max(dt, 1e-3), Math.min(1, dt * 8));
    w.yaw = wrap(w.yaw + (far ? d : d * k));
    w.hop = hop;
    settle(dt, ground);
  };

  function settle(dt, ground) {
    const speed = Math.hypot(w.vx, w.vz);
    w.accel = lerp(w.accel, (speed - w.speed) / Math.max(dt, 1e-3), Math.min(1, dt * 6));
    w.speed = speed; w.time += dt;
    const floor = ground(w.x, w.z);
    w.y = Math.abs(floor - w.y) > 1 ? floor : lerp(w.y, floor, Math.min(1, dt * 14));
    gait(dt, ground);
  }

  const run = () => smooth(2.2, 3.4, w.speed);
  function gait(dt, ground) {
    const r = run(), moving = w.speed > 0.2 && w.hop === 0;
    // one full cycle (two steps) covers this many metres
    w.since = moving ? (w.since || 0) + dt : 0;                      // first steps are short ones
    const cycle = lerp(Math.min(1.36, 0.62 + w.speed * 0.5), 2.25, r) * (0.62 + 0.38 * smooth(0, 0.9, w.since)), duty = lerp(0.62, 0.38, r);
    if (moving && !w.moving) w.phase = duty - 0.06;          // setting off: the first foot lifts at once
    w.moving = moving;
    if (moving) w.phase = (w.phase + w.speed * dt / cycle) % 1;
    const fx = w.speed > 0.05 ? w.vx / w.speed : Math.sin(w.yaw), fz = w.speed > 0.05 ? w.vz / w.speed : Math.cos(w.yaw);
    const rx = Math.cos(w.yaw), rz = -Math.sin(w.yaw);
    w.feet.forEach((f, i) => {
      const nx = w.x + rx * f.side * SIDE, nz = w.z + rz * f.side * SIDE;     // neutral spot under the hip
      if (w.hop > 0) { f.x = nx + fx * 0.08 * -f.side; f.z = nz + fz * 0.08 * -f.side; f.y = ground(f.x, f.z) + w.hop * 0.9; f.swing = null; f.pitch = 0.35; return; }
      const p = (w.phase + i * 0.5) % 1;
      if (moving && p >= duty) {                      // swinging through
        const t = (p - duty) / (1 - duty);
        if (f.swing !== 'gait') { f.from.set(f.x, f.y, f.z); f.swing = 'gait'; }
        const left = (1 - t) * (1 - duty) * cycle;    // metres the body still travels before touchdown
        const lead = left + duty * cycle * 0.5;
        const lx = nx + fx * lead, lz = nz + fz * lead, e = t * t * (3 - 2 * t);
        f.x = lerp(f.from.x, lx, e); f.z = lerp(f.from.z, lz, e);
        f.y = lerp(f.from.y, ground(lx, lz), e) + Math.sin(Math.PI * t) * (0.09 + 0.2 * r);
        f.pitch = lerp(0.55, -0.25, smooth(0, 1, t));
      } else if (moving) {                            // planted: does not move at all
        if (f.swing) { f.y = ground(f.x, f.z); f.swing = null; }
        f.pitch = lerp(f.pitch, smooth(duty * 0.65, duty, p) * 0.45, Math.min(1, dt * 20));
      } else {                                        // standing: shuffle a foot back under the body if needed
        f.pitch = lerp(f.pitch, 0, Math.min(1, dt * 10));
        const other = w.feet[1 - i];
        if (f.swing && typeof f.swing !== 'number') f.swing = null, f.y = ground(f.x, f.z);
        if (f.swing === null && typeof other.swing !== 'number' && Math.hypot(f.x - nx, f.z - nz) > 0.13) { f.from.set(f.x, f.y, f.z); f.swing = 0; }
        if (typeof f.swing === 'number') {
          f.swing = Math.min(1, f.swing + dt * 4.5);
          const e = f.swing * f.swing * (3 - 2 * f.swing);
          f.x = lerp(f.from.x, nx, e); f.z = lerp(f.from.z, nz, e);
          f.y = lerp(f.from.y, ground(nx, nz), e) + Math.sin(Math.PI * f.swing) * 0.07;
          if (f.swing >= 1) f.swing = null;
        }
      }
      if (Math.hypot(f.x - w.x, f.z - w.z) > 1.1) { f.x = nx; f.z = nz; f.y = ground(nx, nz); f.swing = null; }
    });
  }

  // Body pose in the walker's own frame (origin at w.x, w.y, w.z, facing w.yaw).
  w.pose = () => {
    const r = run(), m = smooth(0.1, 0.9, w.speed), cos = Math.cos(w.yaw), sin = Math.sin(w.yaw);
    const local = f => { const dx = f.x - w.x, dz = f.z - w.z; return V(dx * cos - dz * sin, f.y - w.y + ANKLE, dx * sin + dz * cos); };
    const feet = w.feet.map(local), breathe = Math.sin(w.time * 1.7) * 0.005;
    const c = Math.cos(w.phase * Math.PI * 4);
    let hipY = HIP + w.hop + lerp(-c * 0.022, c * 0.045, r) * m - r * 0.03;
    // bend at the pelvis rather than stretch a leg that cannot reach its planted foot
    w.feet.forEach((f, i) => {
      if (f.swing || w.hop > 0) return;
      const flat = Math.hypot(feet[i].x - f.side * 0.095, feet[i].z);
      hipY = Math.min(hipY, feet[i].y + Math.sqrt(Math.max(0.2, LEG * LEG - flat * flat)) + 0.01);
    });
    hipY = Math.max(hipY, 0.6);
    const sway = Math.sin(w.phase * Math.PI * 2) * 0.022 * m * (1 - r);
    const hip = V(sway, hipY, 0);
    const forward = 0.015 + w.speed * 0.014 + r * 0.09 + clamp(w.accel * 0.018, -0.09, 0.09);
    const lean = clamp(-w.turn * w.speed * 0.012, -0.12, 0.12);
    const chest = V(sway * 0.4 + lean, hipY + 0.5 - forward * forward, forward + breathe);
    const swing = Math.cos(w.phase * Math.PI * 2) * m;   // right arm goes forward with the left leg
    const hands = [-1, 1].map((s, i) => {
      const a = (i ? 1 : -1) * swing;
      return V(s * lerp(0.255, 0.23, r) + lean, hipY - 0.07 + r * 0.33 + Math.abs(a) * 0.05 + breathe, 0.03 + a * lerp(0.23, 0.34, r) + r * 0.1);
    });
    if (w.hop > 0) for (const h of hands) h.y += 0.2;
    return { hip, chest, feet, hands, knees: V(0, 0, 1), footPitch: w.feet.map(f => f.pitch), headYaw: clamp(w.turn * 0.12, -0.6, 0.6) + (m ? 0 : Math.sin(w.time * 0.4) * 0.45 * smooth(3, 5, w.time % 14)), headPitch: 0.02 };
  };
  return w;
}

// ---------- postures and gestures ----------
export const POSTURE = { stand: 0, chair: 1, ground: 2, lie: 3 };
// seat: height of the seat above the floor.
export function seatedPose(posture, t, seat = 0.46) {
  const b = Math.sin(t * 1.7) * 0.006, look = Math.sin(t * 0.3) * 0.55;
  if (posture === POSTURE.ground) return { hip: V(0, 0.17, 0), chest: V(0, 0.66, -0.05 + b), feet: [V(-0.17, 0.08, 0.68), V(0.17, 0.08, 0.55)], hands: [V(-0.24, 0.3, 0.3), V(0.24, 0.3, 0.3)], knees: V(0, 1, 0.3), footPitch: [-0.1, -0.1], headYaw: look, headPitch: -0.04 };
  if (posture === POSTURE.lie) return { hip: V(0, 0.19, 0), chest: V(0, 0.27 + b, -0.49), feet: [V(-0.14, 0.14, 0.82), V(0.14, 0.14, 0.82)], hands: [V(-0.3, 0.17, -0.02), V(0.1, 0.34, -0.2)], knees: V(0, 1, 0), footPitch: [-0.6, -0.6], headYaw: Math.sin(t * 0.13) * 0.3, headPitch: -1.1 };
  const y = seat + 0.09;
  return { hip: V(0, y, -0.03), chest: V(0, y + 0.49, -0.09 + b), feet: [V(-0.16, 0.08, 0.42), V(0.17, 0.08, 0.36)], hands: [V(-0.17, y + 0.08, 0.27), V(0.17, y + 0.08, 0.27)], knees: V(0, 0.3, 1), footPitch: [0, 0], headYaw: look, headPitch: 0.02 };
}
// Arm and head overlays on top of any pose.
export function gesture(p, name, t) {
  if (name === 'wave') p.hands[0] = V(p.chest.x - 0.42 + Math.sin(t * 9) * 0.12, p.chest.y + 0.3, p.chest.z + 0.03);
  if (name === 'thumbs') p.hands[0] = V(p.chest.x - 0.3, p.chest.y - 0.15, p.chest.z + 0.33);
  if (name === 'laugh') { p.headPitch = -0.3 + Math.sin(t * 14) * 0.1; p.chest.y += Math.sin(t * 14) * 0.012; }
  if (name === 'drink' || name === 'eat') {
    // lift to the mouth for part of every few seconds
    const u = smooth(0.1, 0.3, (t % 4) / 4) * (1 - smooth(0.55, 0.75, (t % 4) / 4));
    const rest = V(p.chest.x - 0.2, p.chest.y - 0.28, p.chest.z + 0.3), mouth = V(p.chest.x - 0.04, p.chest.y + 0.13, p.chest.z + 0.2);
    p.hands[0] = rest.lerp(mouth, u);
    p.headPitch = (p.headPitch || 0) - (name === 'drink' ? u * 0.3 : -u * 0.15);
  }
  if (name === 'warm') { p.hands = [V(p.chest.x - 0.14, p.chest.y - 0.2, p.chest.z + 0.46), V(p.chest.x + 0.14, p.chest.y - 0.2, p.chest.z + 0.46)]; p.hands[0].y += Math.sin(t * 6) * 0.012; }
  return p;
}
export function mixPose(a, b, t) {
  if (t >= 1) return b;
  const k = t * t * (3 - 2 * t), mix = (x, y) => x.clone().lerp(y, k), n = (x, y) => lerp(x || 0, y || 0, k);
  const bow = Math.sin(Math.PI * k) * Math.min(0.22, Math.abs(a.hip.y - b.hip.y) * 0.45);   // lean forward to sit or rise
  const out = { hip: mix(a.hip, b.hip), chest: mix(a.chest, b.chest), feet: a.feet.map((f, i) => mix(f, b.feet[i])), hands: a.hands.map((h, i) => mix(h, b.hands[i])),
    knees: a.knees && b.knees ? mix(a.knees, b.knees).normalize() : b.knees, footPitch: [0, 1].map(i => n(a.footPitch?.[i], b.footPitch?.[i])), headYaw: n(a.headYaw, b.headYaw), headPitch: n(a.headPitch, b.headPitch) };
  out.chest.z += bow; out.chest.y -= bow * 0.35;
  return out;
}
// Remembers the last pose shown and cross-fades whenever the activity changes.
export function createBlender() {
  let key, from, shown, t = 1, length = 1;
  return (nextKey, pose, dt, seconds = 0.35) => {
    if (nextKey !== key) { if (shown) { from = shown; t = 0; length = seconds; } key = nextKey; }
    t = Math.min(1, t + dt / length);
    shown = t < 1 ? mixPose(from, pose, t) : pose;
    return shown;
  };
}

// Jointed rider: two-bone inverse kinematics towards hand and foot targets.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { lit, release } from '../world/materials.js';
import { V, at, ball, box, cylX, limbGeo, loft, canvasTexture } from './parts.js';

const UP = V(0, 1, 0), THIGH = 0.43, SHIN = 0.43, UPPER = 0.29, FORE = 0.28;
let weave;
function fabric() {
  return weave ||= (() => {
    const t = canvasTexture(128, 128, g => {
      for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) { const v = 110 + ((x + y) % 3) * 22 + Math.random() * 60; g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(x, y, 1, 1); }
    });
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(5, 5); t.colorSpace = THREE.NoColorSpace;
    return t;
  })();
}

function ik(a, target, l1, l2, hint) {
  const d = target.clone().sub(a), len = Math.min(d.length(), l1 + l2 - 0.001);
  d.normalize();
  const end = a.clone().addScaledVector(d, len);
  const x = (l1 * l1 - l2 * l2 + len * len) / (2 * len), r = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  const side = hint.clone().addScaledVector(d, -hint.dot(d)).normalize();
  return [a.clone().addScaledVector(d, x).addScaledVector(side, r), end];
}

function glove() {
  const parts = [at(box(0.098, 0.04, 0.085), 0, 0.036, -0.028, 0.35)];
  for (let i = 0; i < 4; i++) {
    const f = new THREE.TorusGeometry(0.033, 0.0115, 8, 16, Math.PI * 1.25).rotateY(-Math.PI / 2).rotateX(0.25);
    parts.push(f.translate(-0.034 + i * 0.023, 0, 0), at(ball(0.014, 8, 6), -0.034 + i * 0.023, 0.034, 0.002));
  }
  parts.push(at(new THREE.CapsuleGeometry(0.014, 0.05, 4, 8), -0.05, -0.022, -0.03, 1.2, 0, 0.5));
  parts.push(at(new THREE.CylinderGeometry(0.043, 0.048, 0.06, 14), 0, 0.045, -0.095, 1.95));
  return mergeGeometries(parts.map(g => g.index ? g.toNonIndexed() : g));
}
function boot() {
  const parts = [
    at(box(0.115, 0.085, 0.25, 0.035), 0, -0.02, 0.055), at(box(0.125, 0.028, 0.265, 0.01), 0, -0.068, 0.058),
    at(new THREE.CylinderGeometry(0.063, 0.068, 0.2, 14), 0, 0.08, -0.01),
    at(box(0.075, 0.12, 0.028), 0, 0.09, 0.055), at(box(0.135, 0.02, 0.05), 0, 0.12, -0.01), at(box(0.135, 0.02, 0.05), 0, 0.055, -0.005),
  ];
  return mergeGeometries(parts.map(g => g.index ? g.toNonIndexed() : g));
}

export function createRider(look) {
  const bump = fabric();
  const M = (color, roughness, metalness = 0, extra = {}) => lit({ color, roughness, metalness, ...extra });
  const mats = {
    jacket: M(look.suit, 0.82, 0, { bumpMap: bump, bumpScale: 0.7 }), pants: M(look.pants, 0.86, 0, { bumpMap: bump, bumpScale: 0.6 }),
    glove: M(look.gloves, 0.55), boot: M(look.boots, 0.5, 0.05), armour: M(0x15171b, 0.45, 0.2),
    helmet: lit({ color: look.helmetColor, roughness: 0.18, metalness: 0.35, clearcoat: 1, clearcoatRoughness: 0.05 }, null, THREE.MeshPhysicalMaterial),
    visor: M(0x1a2634, 0.04, 1), reflect: M(0xe8ecf2, 0.25, 0.6, { emissive: 0x333a44 }), skin: M(0xb07a5a, 0.7),
  };
  const root = new THREE.Group(), upper = new THREE.Group(); // upper = what a first-person camera hides
  root.add(upper);
  const mesh = (geo, mat, parent = root) => { const m = new THREE.Mesh(geo, mats[mat]); m.castShadow = true; m.receiveShadow = true; parent.add(m); return m; };

  const thighG = limbGeo([0.094, 0.098, 0.09, 0.078, 0.066]), shinG = limbGeo([0.068, 0.072, 0.062, 0.052, 0.05]);
  const upperG = limbGeo([0.068, 0.07, 0.06, 0.052, 0.047]), foreG = limbGeo([0.05, 0.055, 0.047, 0.04, 0.038]);
  const legs = [0, 1].map(() => ({ thigh: mesh(thighG, 'pants'), shin: mesh(shinG, 'pants'), knee: mesh(at(ball(0.07), 0, 0, 0), 'armour'), boot: mesh(boot(), 'boot') }));
  const gloveG = glove();
  const arms = [0, 1].map(i => ({ up: mesh(upperG, 'jacket'), fore: mesh(foreG, 'jacket'), elbow: mesh(ball(0.053), 'jacket'), shoulder: mesh(ball(0.082).scale(1, 0.85, 1), 'armour', upper), hand: mesh(gloveG, 'glove') }));
  if (look.decal) for (const a of arms) a.stripe = mesh(at(new THREE.CylinderGeometry(0.0565, 0.0565, 0.028, 14, 1, true), 0, 0, 0), 'reflect');

  const hips = mesh(loft([[-0.09, 0.02, 0.02], [-0.06, 0.13, 0.095], [0.02, 0.155, 0.11], [0.1, 0.135, 0.095]]), 'pants');
  const belt = mesh(loft([[0.07, 0.145, 0.103], [0.11, 0.142, 0.101]]), 'armour');
  const torso = new THREE.Group(); upper.add(torso);
  mesh(loft([[0, 0.135, 0.098], [0.12, 0.138, 0.102], [0.27, 0.17, 0.122, 0.012], [0.38, 0.195, 0.115, 0.005], [0.46, 0.165, 0.092], [0.5, 0.07, 0.062], [0.53, 0.055, 0.055]]), 'jacket', torso);
  mesh(at(box(0.012, 0.42, 0.012), 0, 0.26, 0.122, -0.04), 'armour', torso);                  // zip
  mesh(at(box(0.24, 0.3, 0.035, 0.015), 0, 0.29, -0.105), 'armour', torso);                   // back protector
  if (look.decal) for (const [y, w] of [[0.33, 0.2], [0.29, 0.12]]) mesh(at(box(w, 0.014, 0.008), 0, y, -0.127), 'reflect', torso);
  if (look.backpack) {
    mesh(at(box(0.27, 0.34, 0.14, 0.05), 0, 0.27, -0.19), 'armour', torso); mesh(at(box(0.2, 0.14, 0.05, 0.02), 0, 0.19, -0.27), 'jacket', torso);
    for (const x of [-0.1, 0.1]) mesh(at(box(0.035, 0.3, 0.02), x, 0.33, 0.112, -0.05), 'armour', torso);
  }
  const neck = mesh(limbGeo([0.055, 0.05, 0.05]), 'armour', upper);

  const head = new THREE.Group(); upper.add(head);
  if (look.bare) bareHead(head); else helmetOn(head);
  function bareHead(head) {   // for people who are not riding: face, ears, hair and a warm cap
    mesh(at(ball(0.108, 24, 18).scale(0.95, 1.14, 1), 0, -0.012, 0.012), 'skin', head);
    mesh(at(ball(0.024, 10, 8).scale(1, 0.85, 0.9), 0, -0.022, 0.115), 'skin', head);
    for (const x of [-0.038, 0.038]) mesh(at(ball(0.011, 8, 6), x, 0.012, 0.11), 'armour', head);
    for (const x of [-0.106, 0.106]) mesh(at(ball(0.026, 8, 6).scale(0.5, 1, 0.8), x, -0.01, 0), 'skin', head);
    mesh(at(box(0.062, 0.012, 0.012, 0.005), 0, -0.062, 0.104), 'armour', head);
    mesh(at(new THREE.SphereGeometry(0.117, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.42), 0, 0.028, -0.004), 'helmet', head);
  }
  function helmetOn(head) {
    const open = look.helmet === 2;
    mesh(new THREE.SphereGeometry(0.142, 32, 22, 0, Math.PI * 2, 0, open ? Math.PI * 0.62 : Math.PI * 0.82).scale(1, 1.02, 1.1), 'helmet', head);
    mesh(at(new THREE.TorusGeometry(0.09, 0.016, 8, 28), 0, -0.108, 0, Math.PI / 2), 'armour', head);
    if (open) {
      mesh(at(ball(0.11).scale(1, 1.1, 0.9), 0, -0.02, 0.045), 'skin', head);
      mesh(at(box(0.19, 0.05, 0.04, 0.02), 0, 0.005, 0.14), 'visor', head);                       // goggles
    } else {
      mesh(new THREE.SphereGeometry(0.1455, 32, 12, Math.PI / 2 - 1.05, 2.1, 1.13, 0.6).scale(1, 1.02, 1.11), 'visor', head);
      mesh(at(new THREE.TorusGeometry(0.11, 0.035, 10, 24, Math.PI * 0.85).rotateZ(Math.PI * 1.075), 0, -0.035, 0.055, Math.PI / 2 - 0.15).scale(1, 0.75, 1.05), 'helmet', head);
      for (let i = -1; i <= 1; i++) mesh(at(box(0.022, 0.008, 0.01), i * 0.032, -0.075, 0.16), 'armour', head);
    }
    if (look.helmet === 1) mesh(at(box(0.21, 0.016, 0.13, 0.006), 0, 0.085, 0.165, -0.22), 'helmet', head); // adventure peak
    for (const x of [-0.138, 0.138]) mesh(at(cylX(0.028, 0.02), x, -0.012, 0.012), 'armour', head);
    mesh(at(box(0.026, 0.012, 0.19), 0, 0.145, -0.01), 'reflect', head);
  }

  const bone = (m, a, b) => { const d = b.clone().sub(a); m.position.copy(a); m.scale.y = d.length(); m.quaternion.setFromUnitVectors(UP, d.normalize()); };

  // p: hip, chest, look yaw/pitch, hands[right,left], feet[right,left]. Index 0 is the rider's right (-x).
  function pose(p) {
    const spine = p.chest.clone().sub(p.hip).normalize();
    torso.position.copy(p.hip).addScaledVector(spine, 0.04); torso.quaternion.setFromUnitVectors(UP, spine);
    hips.position.copy(p.hip); hips.quaternion.setFromUnitVectors(UP, spine.clone().lerp(UP, 0.5).normalize()); belt.position.copy(hips.position); belt.quaternion.copy(hips.quaternion);
    const top = p.hip.clone().addScaledVector(spine, 0.54);
    head.position.copy(top).add(V(0, 0.15, 0.035)); head.rotation.set(p.headPitch || 0, p.headYaw || 0, p.headRoll || 0, 'YXZ');
    bone(neck, top.clone().addScaledVector(spine, -0.04), head.position.clone().add(V(0, -0.08, 0)));
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1, a = arms[i], l = legs[i];
      const sh = p.hip.clone().addScaledVector(spine, 0.43).add(V(s * 0.19, 0, 0));
      const [elbow, hand] = ik(sh, p.hands[i], UPPER, FORE, V(s * 0.8, -0.6, -0.35));
      bone(a.up, sh, elbow); bone(a.fore, elbow, hand); a.elbow.position.copy(elbow); a.shoulder.position.copy(sh);
      a.hand.position.copy(hand);
      if (p.grip) a.hand.rotation.set(i === 0 ? p.throttle || 0 : 0, s * 0.12, 0);
      else a.hand.quaternion.setFromUnitVectors(V(0, -0.4, 0.92).normalize(), hand.clone().sub(elbow).normalize());
      if (a.stripe) { a.stripe.position.copy(elbow).lerp(hand, 0.55); a.stripe.quaternion.copy(a.fore.quaternion); }
      const hipJ = p.hip.clone().add(V(s * 0.095, -0.01, 0));
      const [knee, foot] = ik(hipJ, p.feet[i], THIGH, SHIN, p.knees || V(s * 0.22, 0.25, 1));
      bone(l.thigh, hipJ, knee); bone(l.shin, knee, foot); l.knee.position.copy(knee);
      l.boot.position.copy(foot); l.boot.rotation.set(p.footPitch?.[i] || 0, s * 0.08, 0);
    }
  }
  // A cup or a bite held in the right hand.
  let held = null, holding = 0;
  function hold(item) {
    if (item === holding) return;
    holding = item; if (held) { held.geometry.dispose(); held.removeFromParent(); held = null; }
    if (!item) return;
    const geo = item === 1 ? new THREE.CylinderGeometry(0.042, 0.033, 0.095, 14) : box(0.1, 0.05, 0.08, 0.02);
    held = new THREE.Mesh(geo, mats[item === 1 ? 'reflect' : 'glove']); held.position.set(0.02, 0.03, 0.01); held.castShadow = true;
    arms[0].hand.add(held);
  }
  return {
    root, upper, pose, hold,
    dispose() {
      const seen = new Set();
      root.traverse(o => o.geometry && seen.add(o.geometry)); seen.forEach(g => g.dispose());
      Object.values(mats).forEach(release); root.removeFromParent();
    },
  };
}

// ---------- poses. All targets are in the frame of whatever the rider is attached to. ----------
export function ridePose(g, s, t, emote) {
  const speed = Math.abs(s.speed || 0), accel = THREE.MathUtils.clamp(s.accel || 0, -10, 10), lean = s.lean || 0;
  const stopped = speed < 0.8 && !s.air;
  const stand = s.stand || 0;                    // 0 seated .. 1 up on the pegs
  const breathe = Math.sin(t * 1.7) * 0.006;
  const hip = V(-lean * 0.11, g.seatY + 0.1 + stand * 0.24 + (stopped ? breathe * 0.4 : 0), g.hipZ - THREE.MathUtils.clamp(accel * 0.004, -0.03, 0.04) + stand * 0.1);
  let bend = g.bend + stand * 0.18 + accel * 0.008 - (stopped ? g.bend * 0.45 : 0) + Math.min(speed / 200, 0.12) * g.tuck;
  if (s.air) bend += 0.15;
  const chest = hip.clone().add(V(-lean * 0.07, Math.cos(bend) * 0.5, Math.sin(bend) * 0.5 + breathe));
  const hands = [0, 1].map(i => V((i ? 1 : -1) * (g.gripX), g.gripY, g.gripZ));
  const feet = [0, 1].map(i => V((i ? 1 : -1) * 0.19, g.pegY + 0.075, g.pegZ));
  const footPitch = [0.08, 0.08];
  if (stopped && !stand) { feet[1].set(0.43, 0.09, g.pegZ + 0.08); footPitch[1] = 0; }
  const p = { hip, chest, hands, feet, footPitch, grip: true, throttle: -(s.throttle || 0) * 0.45, headYaw: -(s.steer || 0) * 0.25 - lean * 0.35 + (stopped ? Math.sin(t * 0.37) * 0.45 : 0), headPitch: stopped ? Math.sin(t * 0.23) * 0.08 : 0.04, headRoll: -lean * 0.4 };
  if (emote === 'wave') { p.hands[0] = chest.clone().add(V(-0.45 + Math.sin(t * 9) * 0.12, 0.27, 0.05)); }
  if (emote === 'thumbs') { p.hands[0] = chest.clone().add(V(-0.36, 0.0, 0.34)); }
  if (emote === 'laugh') { p.headPitch = -0.35 + Math.sin(t * 14) * 0.1; p.chest.y += Math.sin(t * 14) * 0.012; }
  return p;
}
export function standPose(t, phase = 0, stride = 0, emote) {
  const swing = Math.sin(phase), bob = Math.abs(Math.cos(phase)) * 0.035 * stride, breathe = Math.sin(t * 1.7) * 0.006;
  const hip = V(0, 0.9 + bob - stride * 0.02, 0);
  const chest = hip.clone().add(V(0, 0.5, 0.03 + stride * 0.04 + breathe));
  const feet = [-1, 1].map((s, i) => { const w = i ? -swing : swing; return V(s * 0.11, 0.08 + Math.max(0, i ? -Math.cos(phase) : Math.cos(phase)) * 0.11 * stride, w * 0.27 * stride); });
  const hands = [-1, 1].map((s, i) => V(s * 0.27, 0.86 + bob, (i ? swing : -swing) * 0.22 * stride + 0.02));
  const p = { hip, chest, feet, hands, knees: V(0, 0, 1), headYaw: stride ? 0 : Math.sin(t * 0.4) * 0.6, headPitch: 0 };
  if (emote === 'wave') p.hands[0] = V(-0.42 + Math.sin(t * 9) * 0.12, 1.68, 0.05);
  if (emote === 'thumbs') p.hands[0] = V(-0.3, 1.25, 0.34);
  if (emote === 'laugh') p.headPitch = -0.35 + Math.sin(t * 14) * 0.1;
  return p;
}
export function sitPose(t) {
  const hip = V(0, 0.16, 0), chest = V(0, 0.64, -0.06 + Math.sin(t * 1.7) * 0.006);
  return { hip, chest, feet: [V(-0.17, 0.08, 0.68), V(0.17, 0.08, 0.56)], hands: [V(-0.26, 0.09, -0.22), V(0.26, 0.09, -0.22)], knees: V(0, 1, 0.3), headYaw: Math.sin(t * 0.3) * 0.7, headPitch: -0.08 };
}
// Blend for getting on and off. u: 0 standing beside the bike .. 1 seated. The right leg swings over the seat.
export function mountPose(g, u, t) {
  const a = standPose(t), b = ridePose(g, { speed: 0 }, t), k = THREE.MathUtils.smoothstep(u, 0, 1);
  a.hip.x += 0.62; a.chest.x += 0.62; [...a.hands, ...a.feet].forEach(v => { v.x += 0.62; });
  const mix = (x, y) => x.clone().lerp(y, k);
  const p = { ...b, hip: mix(a.hip, b.hip), chest: mix(a.chest, b.chest), hands: a.hands.map((h, i) => mix(h, b.hands[i])), feet: a.feet.map((f, i) => mix(f, b.feet[i])), grip: k > 0.6, headYaw: 0 };
  const swing = Math.sin(Math.PI * k);
  p.feet[0].y += swing * 0.85; p.feet[0].z -= swing * 0.45; p.hip.y += swing * 0.14;
  p.knees = null;
  return p;
}

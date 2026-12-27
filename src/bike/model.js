import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { lit, release } from '../world/materials.js';
import { BIKES } from './specs.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z), UP = V(0, 1, 0);
function tube(parent, mat, a, b, r, r2 = r) {
  const d = b.clone().sub(a), m = new THREE.Mesh(new THREE.CylinderGeometry(r2, r, d.length(), 10), mat);
  m.position.copy(a).addScaledVector(d, 0.5); m.quaternion.setFromUnitVectors(UP, d.normalize()); m.castShadow = true; parent.add(m); return m;
}
// Smooth bodywork: a side silhouette extruded across the bike with rounded edges.
function shell(parent, mat, pts, width, bevel = 0.05) {
  const s = new THREE.Shape(); s.moveTo(pts[0][0], pts[0][1]);
  s.splineThru(pts.slice(1).map(p => new THREE.Vector2(p[0], p[1]))); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: width, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 4, curveSegments: 16 });
  g.translate(0, 0, -width / 2).rotateY(-Math.PI / 2);
  const p = g.attributes.position;
  let z0 = Infinity, z1 = -Infinity; for (let i = 0; i < p.count; i++) { z0 = Math.min(z0, p.getZ(i)); z1 = Math.max(z1, p.getZ(i)); }
  for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) * (0.6 + 0.4 * Math.sin(Math.PI * (0.12 + 0.76 * (p.getZ(i) - z0) / (z1 - z0))))); // taper the ends
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, mat); m.castShadow = m.receiveShadow = true; parent.add(m); return m;
}

function wheel(spec, mats, dirt) {
  const g = new THREE.Group(), R = spec.wheel, t = dirt ? 0.062 : 0.075;
  const add = (geo, mat) => { const m = new THREE.Mesh(geo, mat); m.castShadow = true; g.add(m); return m; };
  add(new THREE.TorusGeometry(R - t, t, 14, 40).rotateY(Math.PI / 2), mats.rubber);
  for (const x of [-0.055, 0.055]) add(new THREE.TorusGeometry(R - t * 2, 0.013, 8, 40).rotateY(Math.PI / 2).translate(x, 0, 0), mats.rim);
  add(new THREE.CylinderGeometry(0.055, 0.055, 0.14, 12).rotateZ(Math.PI / 2), mats.metal);
  const spokes = dirt || spec.type === 'Adventure' ? 18 : 6;
  for (let i = 0; i < spokes; i++) {
    const a = i / spokes * Math.PI * 2;
    tube(g, mats.rim, V(0, 0, 0), V(spokes > 8 ? (i % 2 ? 0.04 : -0.04) : 0, Math.sin(a) * (R - t * 2), Math.cos(a) * (R - t * 2)), spokes > 8 ? 0.005 : 0.022, spokes > 8 ? 0.005 : 0.014);
  }
  add(new THREE.RingGeometry(0.09, R * 0.55, 32).rotateY(Math.PI / 2).translate(0.075, 0, 0), mats.disc);
  if (dirt) for (let i = 0; i < 36; i++) { const a = i / 36 * Math.PI * 2, k = add(new THREE.BoxGeometry(0.11, 0.025, 0.035), mats.rubber); k.position.set(0, Math.sin(a) * (R - 0.012), Math.cos(a) * (R - 0.012)); k.rotation.x = -a + Math.PI / 2; }
  return g;
}

export function createBike(look) {
  const spec = BIKES[look.bike], L = spec.base / 2, R = spec.wheel, ty = spec.type;
  const P = (params, type) => lit(params, null, type);
  const mats = {
    paint: P({ color: look.paint, metalness: 0.55, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.06 }, THREE.MeshPhysicalMaterial),
    metal: P({ color: 0xb9bec6, metalness: 1, roughness: 0.28 }), dark: P({ color: 0x17181b, metalness: 0.6, roughness: 0.45 }),
    rubber: P({ color: 0x0c0c0e, roughness: 0.92 }), rim: P({ color: look.rim, metalness: 0.9, roughness: 0.3 }),
    disc: P({ color: 0x8b9096, metalness: 1, roughness: 0.4, side: THREE.DoubleSide }),
    glass: P({ color: 0x9fc0d8, metalness: 0, roughness: 0.03, transparent: true, opacity: 0.28, side: THREE.DoubleSide }),
    suit: P({ color: look.suit, roughness: 0.78 }), skin: P({ color: 0x1c1d22, roughness: 0.6 }),
    stripe: P({ color: 0xf2efe6, roughness: 0.35, metalness: 0.2 }), visor: P({ color: 0x223a55, metalness: 1, roughness: 0.05 }),
    head: new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xfff1d0, emissiveIntensity: 0.3 }),
    tail: new THREE.MeshStandardMaterial({ color: 0x330000, emissive: 0xff1b0a, emissiveIntensity: 0.6 }),
  };
  const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
  const chassis = new THREE.Group(); body.add(chassis);
  const cruiser = ty === 'Cruiser', dirt = ty === 'Dirt', tall = dirt || ty === 'Adventure';
  const lift = tall ? 0.12 : cruiser ? -0.1 : 0;
  const rear = wheel(spec, mats, dirt), front = wheel(spec, mats, dirt);
  rear.position.set(0, R, -L); body.add(rear);
  const steer = new THREE.Group(); steer.position.set(0, R, L); body.add(steer); steer.add(front);

  // Fork, bars and headlight turn with the steering.
  const rake = cruiser ? 0.42 : 0.27, top = V(0, 0.64 + lift, -rake);
  for (const x of [-0.1, 0.1]) { tube(steer, mats.metal, V(x, 0, 0), V(x, top.y * 0.6, top.z * 0.6), 0.028); tube(steer, mats.dark, V(x, top.y * 0.55, top.z * 0.55), V(x, top.y, top.z), 0.04); }
  const barY = top.y + (cruiser ? 0.22 : tall ? 0.14 : 0.03), barW = dirt ? 0.42 : 0.36;
  tube(steer, mats.dark, V(0, top.y, top.z), V(0, barY, top.z - 0.06), 0.03);
  for (const s of [-1, 1]) {
    tube(steer, mats.dark, V(0, barY, top.z - 0.06), V(s * barW, barY, top.z - 0.12), 0.017);
    tube(steer, mats.rubber, V(s * (barW - 0.12), barY, top.z - 0.108), V(s * (barW + 0.01), barY, top.z - 0.122), 0.025);
    tube(steer, mats.dark, V(s * 0.24, barY, top.z - 0.09), V(s * 0.36, barY + 0.12, top.z - 0.06), 0.008);
    const mir = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 8), mats.metal); mir.scale.set(1.4, 0.8, 0.4); mir.position.set(s * 0.37, barY + 0.13, top.z - 0.06); if (!dirt) steer.add(mir);
  }
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.09, 16, 12), mats.head); lamp.scale.set(1, 0.85, 0.7); lamp.position.set(0, top.y - 0.04, top.z + 0.14); steer.add(lamp);
  shell(steer, mats.paint, [[0.02, R + 0.01], [0.2, R - 0.01], [0.36, R - 0.14], [0.3, R - 0.13], [0.14, R - 0.04], [-0.2, R - 0.09]], 0.11, 0.02).position.y += tall ? 0.09 : 0;

  // Frame, engine, swingarm, exhaust
  const head = V(0, R + top.y, L + top.z), pivot = V(0, R + 0.08, -0.14);
  for (const x of [-0.09, 0.09]) {
    tube(chassis, mats.dark, V(x, pivot.y, pivot.z), V(x, R, -L), 0.04, 0.03);
    tube(chassis, mats.dark, V(x * 1.6, pivot.y, pivot.z), head, 0.032);
    tube(chassis, mats.dark, V(x * 1.4, pivot.y + 0.16, pivot.z), V(x, R + 0.45 + lift, -L + 0.2), 0.025);
  }
  tube(chassis, mats.metal, V(0.13, R + 0.45 + lift, -L + 0.3), V(0.13, R + 0.08, -L + 0.28), 0.035); // rear shock
  const block = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.19, 0.3, 20).rotateZ(Math.PI / 2), mats.dark); block.position.set(0, R + 0.03 + lift * 0.6, 0.05); chassis.add(block); block.castShadow = true;
  for (const x of [-0.16, 0.16]) { const c = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.04, 24).rotateZ(Math.PI / 2), mats.metal); c.position.set(x, block.position.y, 0.02); chassis.add(c); }
  const cyl = cruiser || tall ? [[-0.5], [0.5]] : [[0.25]];
  for (const [a] of cyl) for (let i = 0; i < 6; i++) { const fin = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.018, 14), i % 2 ? mats.metal : mats.dark); fin.position.set(0, block.position.y + 0.14 + i * 0.035, 0.08 + a * (0.14 + i * 0.03)); fin.rotation.x = a * 0.6; chassis.add(fin); }
  for (const s of cruiser || ty === 'Touring' ? [-1, 1] : [-1]) {
    const y = block.position.y - 0.08;
    tube(chassis, mats.metal, V(s * 0.1, y + 0.1, 0.24), V(s * 0.17, y - 0.06, -0.1), 0.032);
    tube(chassis, mats.metal, V(s * 0.17, y - 0.06, -0.1), V(s * 0.18, tall ? R + 0.34 : y, -L + 0.3), 0.032);
    tube(chassis, mats.metal, V(s * 0.18, tall ? R + 0.34 : y, -L + 0.3), V(s * 0.19, tall ? R + 0.48 : y + 0.05, -L - 0.2), 0.055, 0.07);
  }

  // Bodywork differs per class. Profiles are [forward, up].
  const seatY = R + 0.45 + lift;
  const S = (mat, pts, w, b) => shell(chassis, mat, pts, w, b);
  const tank = dirt ? [[0.0, seatY + 0.02], [0.14, seatY + 0.2], [0.34, seatY + 0.19], [0.46, seatY + 0.02], [0.25, seatY - 0.14]]
    : [[-0.04, seatY + 0.03], [0.08, seatY + 0.2], [0.27, seatY + 0.27], [0.43, seatY + 0.18], [0.46, seatY + 0.0], [0.2, seatY - 0.12]];
  S(mats.paint, tank, ty === 'Touring' ? 0.3 : 0.22, 0.07);
  S(mats.rubber, [[-0.52, seatY + (cruiser ? 0.08 : 0.04)], [-0.3, seatY + 0.07], [-0.1, seatY + 0.02], [0.02, seatY + 0.07], [-0.1, seatY - 0.04], [-0.45, seatY - 0.02]], 0.18, 0.04);
  S(mats.paint, cruiser ? [[-L - 0.3, R + 0.24], [-L, R + 0.44], [-L + 0.32, R + 0.3], [-L + 0.24, R + 0.24], [-L, R + 0.36]] : [[-L - 0.2, seatY + 0.12], [-L + 0.12, seatY + 0.11], [-0.38, seatY + 0.01], [-0.42, seatY - 0.09], [-L + 0.08, seatY - 0.03]], cruiser ? 0.18 : 0.13, 0.04);
  const tl = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.05, 0.04), mats.tail); tl.position.set(0, cruiser ? R + 0.33 : seatY + 0.07, -L - (cruiser ? 0.33 : 0.25)); chassis.add(tl);
  if (ty === 'Sport' || ty === 'Touring') {
    S(mats.paint, [[0.04, R - 0.1], [0.3, R + 0.18], [L - 0.22, seatY + 0.2], [L - 0.04, seatY + 0.14], [L - 0.14, R + 0.22], [L - 0.34, R - 0.1]], ty === 'Sport' ? 0.24 : 0.32, 0.06);
    const screen = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.24, ty === 'Touring' ? 0.46 : 0.24, 18, 1, true, -1.2, 2.4), mats.glass);
    screen.position.set(0, seatY + (ty === 'Touring' ? 0.48 : 0.32), L - 0.38); screen.rotation.x = -0.6; screen.name = 'screen'; chassis.add(screen);
  } else if (ty === 'Adventure') S(mats.paint, [[L - 0.36, seatY + 0.02], [L - 0.2, seatY + 0.22], [L + 0.08, seatY + 0.08], [L - 0.12, seatY - 0.02]], 0.16, 0.05);
  else if (dirt) S(mats.paint, [[0.18, seatY + 0.05], [0.5, seatY + 0.05], [0.34, R + 0.1], [0.14, R + 0.14]], 0.24, 0.04);
  if (look.decal) for (const s of [-1, 1]) for (const [o, h] of [[0, 0.035], [0.06, 0.016]]) {
    const d = new THREE.Mesh(new THREE.BoxGeometry(0.006, h, 0.3), mats.stripe); d.position.set(s * (ty === 'Touring' ? 0.212 : 0.162), seatY + 0.07 - o, 0.21); d.rotation.x = -0.22; chassis.add(d);
  }
  if (look.acc) {
    if (cruiser || dirt || ty === 'Naked') { const bag = S(mats.dark, [[-L - 0.05, seatY + 0.14], [-L + 0.2, seatY + 0.22], [-L + 0.34, seatY + 0.13]], 0.24, 0.05); bag.name = 'bag'; }
    else for (const s of [-1, 1]) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.32, 0.46), mats.dark); b.position.set(s * 0.33, seatY - 0.08, -L); b.castShadow = true; chassis.add(b); const trim = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.04, 0.47), mats.paint); trim.position.set(s * 0.33, seatY + 0.05, -L); chassis.add(trim); }
  }

  // Rider: jointed limbs, re-posed every frame.
  const rider = new THREE.Group(); body.add(rider);
  const limb = (mat, r) => { const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, 1, 4, 10), mat); m.castShadow = true; m.userData.r = r; rider.add(m); return m; };
  const place = (m, a, b) => { const d = b.clone().sub(a), len = d.length(); m.position.copy(a).addScaledVector(d, 0.5); m.scale.y = (len + m.userData.r) / (1 + m.userData.r * 2); m.quaternion.setFromUnitVectors(UP, d.normalize()); };
  const torso = limb(mats.suit, 0.165), hips = limb(mats.suit, 0.13);
  const arms = [0, 1].map(() => [limb(mats.suit, 0.062), limb(mats.suit, 0.052), limb(mats.skin, 0.05)]);
  const legs = [0, 1].map(() => [limb(mats.suit, 0.082), limb(mats.suit, 0.064), limb(mats.skin, 0.062)]);
  const helmet = new THREE.Group(); rider.add(helmet);
  const shellH = new THREE.Mesh(new THREE.SphereGeometry(0.15, 24, 18), mats.paint); shellH.scale.set(1, 1.02, 1.12); shellH.castShadow = true; helmet.add(shellH);
  const visor = new THREE.Mesh(new THREE.SphereGeometry(0.154, 24, 10, Math.PI / 2 - 1.05, 2.1, 1.15, 0.62), mats.visor); visor.scale.set(1, 1.02, 1.12); helmet.add(visor);
  const lean = ty === 'Sport' ? 0.75 : cruiser || ty === 'Touring' ? 0.12 : 0.34;

  function pose(emote, t) {
    const sit = emote === 'sit';
    const hip = sit ? V(-0.95, 0.2, -0.1) : V(0, seatY + 0.14, -0.26);
    const bend = sit ? -0.12 : lean + (emote === 'laugh' ? Math.sin(t * 14) * 0.05 - 0.15 : 0);
    const chest = hip.clone().add(V(0, Math.cos(bend) * 0.46, Math.sin(bend) * 0.46));
    place(torso, hip, chest); place(hips, hip.clone().add(V(-0.07, 0, 0)), hip.clone().add(V(0.07, 0, 0)));
    helmet.position.copy(chest).add(V(0, 0.25, 0.06)); helmet.rotation.x = emote === 'laugh' ? -0.3 + Math.sin(t * 14) * 0.1 : 0;
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1; // -1 is the rider's right side
      const sh = chest.clone().add(V(s * 0.2, -0.04, 0));
      let hand = V(s * (barW - 0.05), R + barY + 0.02, L + top.z - 0.12), elbow = sh.clone().lerp(hand, 0.52).add(V(s * 0.09, -0.07, -0.03));
      if (sit) { hand = hip.clone().add(V(s * 0.28, -0.1, -0.28)); elbow = sh.clone().lerp(hand, 0.5).add(V(s * 0.08, 0, -0.05)); }
      if (i === 0 && emote === 'wave') { elbow = sh.clone().add(V(-0.25, 0.08, 0)); hand = elbow.clone().add(V(-0.05 + Math.sin(t * 9) * 0.14, 0.3, 0)); }
      if (i === 0 && emote === 'thumbs') { elbow = sh.clone().add(V(-0.16, -0.14, 0.16)); hand = elbow.clone().add(V(0, 0.08, 0.26)); }
      place(arms[i][0], sh, elbow); place(arms[i][1], elbow, hand); place(arms[i][2], hand, hand.clone().add(V(0, i === 0 && emote === 'thumbs' ? 0.11 : 0.01, 0.04)));
      const h = hip.clone().add(V(s * 0.11, 0, 0));
      const peg = V(s * 0.22, R - (tall ? 0.02 : 0.04), cruiser ? 0.44 : -0.02);
      const foot = sit ? hip.clone().add(V(s * 0.2, -0.13, 0.75)) : peg;
      const knee = sit ? h.clone().add(V(s * 0.05, 0.24, 0.4)) : V(s * 0.21, seatY + 0.02, cruiser ? 0.22 : 0.16);
      place(legs[i][0], h, knee); place(legs[i][1], knee, foot); place(legs[i][2], foot, foot.clone().add(V(0, -0.02, 0.13)));
    }
  }
  pose(null, 0);
  return {
    root, body, rear, front, steer, rider, mats, pose, eye: V(0, seatY + 0.82, -0.02),
    dispose() { root.traverse(o => o.geometry?.dispose()); Object.values(mats).forEach(release); root.removeFromParent(); },
  };
}

// Apply a physics or network state to a model.
export function placeBike(b, s, emote, t) {
  const R = BIKES[b.spec ?? 0].wheel;
  // s.y is hub height minus wheel radius, plus the sag of the settled suspension
  b.root.position.set(s.x, s.y - BIKES[b.spec ?? 0].travel * 0.6, s.z); b.root.rotation.y = s.yaw;
  b.body.rotation.set(0, 0, s.lean);
  b.body.rotation.x = -s.pitch; b.body.position.y = Math.max(0, Math.sin(s.pitch)) * 0.65;
  b.steer.rotation.y = -s.steer * 0.55;
  b.front.rotation.x = b.rear.rotation.x = s.spin % (Math.PI * 2);
  b.pose(emote, t);
}

import * as THREE from 'three';
import { lit, release } from '../world/materials.js';
import { BIKES } from './specs.js';
import { V, at, ball, box, cylX, tube, pipe, shell, batch, canvasTexture } from './parts.js';
import { createRider, ridePose, standPose, sitPose, mountPose } from './rider.js';

const clamp = THREE.MathUtils.clamp;

function wheelGroup(spec, mats, rear) {
  const g = new THREE.Group(), R = spec.wheel, knobby = spec.type === 'Dirt' || spec.type === 'Adventure';
  const b = batch(mats), t = knobby ? 0.062 : rear ? 0.082 : 0.062, half = rear ? 0.082 : 0.058;
  const lathe = pts => new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(p[0], p[1])), 56).rotateZ(Math.PI / 2);
  b.add('rubber', lathe([[R - t * 1.55, -half * 0.78], [R - t * 0.9, -half], [R - t * 0.3, -half * 0.86], [R - 0.008, -half * 0.45], [R, 0], [R - 0.008, half * 0.45], [R - t * 0.3, half * 0.86], [R - t * 0.9, half], [R - t * 1.55, half * 0.78]]));
  const blocks = knobby ? 34 : 44;
  for (let i = 0; i < blocks; i++) {
    const a = i / blocks * Math.PI * 2;
    for (const s of [-1, 1]) {
      const k = new THREE.BoxGeometry(half * 0.82, knobby ? 0.022 : 0.006, knobby ? 0.03 : 0.012);
      k.rotateY(s * (knobby ? 0.25 : 0.7));
      k.translate(s * half * 0.47, R - (knobby ? 0.004 : 0.006), 0).rotateX(a + (s > 0 ? Math.PI / blocks : 0));
      b.add('rubber', k, true);
    }
  }
  const rimR = R - t * 1.6;
  b.add('rim', lathe([[rimR - 0.02, -half * 0.7], [rimR + 0.012, -half * 0.78], [rimR, -half * 0.55], [rimR - 0.012, 0], [rimR, half * 0.55], [rimR + 0.012, half * 0.78], [rimR - 0.02, half * 0.7], [rimR - 0.02, -half * 0.7]]));
  b.add('metal', cylX(0.05, 0.17)).add('dark', cylX(0.066, 0.11)).add('metal', cylX(0.018, 0.27, 10), true);
  if (knobby || spec.type === 'Cruiser') {
    for (let i = 0; i < 36; i++) {
      const a = i / 36 * Math.PI * 2, s = i % 2 ? 1 : -1, a2 = a + (i % 4 < 2 ? 0.55 : -0.55);
      b.add('metal', tube(V(s * 0.06, Math.cos(a) * 0.06, Math.sin(a) * 0.06), V(s * 0.012, Math.cos(a2) * (rimR - 0.01), Math.sin(a2) * (rimR - 0.01)), 0.0032, 0.0032, 5));
    }
  } else {
    for (let i = 0; i < 6; i++) for (const o of [-0.11, 0.11]) {
      const a = i / 6 * Math.PI * 2;
      b.add('rim', tube(V(0, Math.cos(a) * 0.05, Math.sin(a) * 0.05), V(0, Math.cos(a + o) * (rimR - 0.012), Math.sin(a + o) * (rimR - 0.012)), 0.014, 0.009, 8));
    }
  }
  const disc = (r, x) => {
    const s = new THREE.Shape(); s.absarc(0, 0, r, 0, Math.PI * 2);
    const hole = (hx, hy, hr) => { const p = new THREE.Path(); p.absarc(hx, hy, hr, 0, Math.PI * 2, true); s.holes.push(p); };
    hole(0, 0, r * 0.55);
    for (let i = 0; i < 18; i++) { const a = i / 18 * Math.PI * 2; hole(Math.cos(a) * r * 0.82, Math.sin(a) * r * 0.82, r * 0.055); }
    b.add('disc', new THREE.ExtrudeGeometry(s, { depth: 0.006, bevelEnabled: false, curveSegments: 40 }).rotateY(Math.PI / 2).translate(x, 0, 0));
    for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; b.add('dark', tube(V(x, 0, 0), V(x, Math.cos(a) * r * 0.62, Math.sin(a) * r * 0.62), 0.012, 0.008, 6), true); }
  };
  const discR = rear ? R * 0.42 : R * 0.6;
  disc(discR, rear ? -0.1 : 0.085);
  if (!rear && (spec.type === 'Sport' || spec.type === 'Naked' || spec.type === 'Touring')) disc(discR, -0.091);
  if (rear) { // toothed sprocket on the drive side (left)
    const s = new THREE.Shape(), n = 40, r = R * 0.36;
    for (let i = 0; i <= n * 2; i++) { const a = i / (n * 2) * Math.PI * 2, q = i % 2 ? r : r - 0.014; s[i ? 'lineTo' : 'moveTo'](Math.cos(a) * q, Math.sin(a) * q); }
    for (let i = 0; i < 5; i++) { const a = i / 5 * Math.PI * 2, p = new THREE.Path(); p.absarc(Math.cos(a) * r * 0.55, Math.sin(a) * r * 0.55, r * 0.2, 0, Math.PI * 2, true); s.holes.push(p); }
    b.add('metal', new THREE.ExtrudeGeometry(s, { depth: 0.008, bevelEnabled: false }).rotateY(Math.PI / 2).translate(0.096, 0, 0));
  }
  b.into(g);
  return g;
}

export function createBike(look) {
  const spec = BIKES[look.bike], L = spec.base / 2, R = spec.wheel, ty = spec.type;
  const cruiser = ty === 'Cruiser', dirt = ty === 'Dirt', adv = ty === 'Adventure', tour = ty === 'Touring', sport = ty === 'Sport', tall = dirt || adv;
  const P = (params, type) => lit(params, null, type);
  const glow = (color, emissive, i) => new THREE.MeshStandardMaterial({ color, emissive, emissiveIntensity: i, roughness: 0.2 });
  const plateTex = canvasTexture(256, 160, g => {
    g.fillStyle = '#f2f1ea'; g.fillRect(0, 0, 256, 160); g.strokeStyle = '#111'; g.lineWidth = 6; g.strokeRect(5, 5, 246, 150);
    g.fillStyle = '#111'; g.textAlign = 'center'; g.font = '700 52px sans-serif'; g.fillText('EP 0' + (look.bike + 1), 128, 70);
    g.font = '700 44px sans-serif'; g.fillText(String(look.name || 'RIDER').toUpperCase().slice(0, 9), 128, 128);
  });
  const mats = {
    paint: P({ color: look.paint, metalness: 0.6, roughness: 0.24, clearcoat: 1, clearcoatRoughness: 0.04 }, THREE.MeshPhysicalMaterial),
    metal: P({ color: 0xc3c8d0, metalness: 1, roughness: 0.22 }), alloy: P({ color: 0x8d9095, metalness: 0.9, roughness: 0.48 }),
    dark: P({ color: 0x141518, metalness: 0.65, roughness: 0.42 }), plastic: P({ color: 0x0f1012, metalness: 0.05, roughness: 0.62 }),
    rubber: P({ color: 0x0b0b0c, roughness: 0.94 }), leather: P({ color: cruiser ? 0x2a1a12 : 0x121214, roughness: 0.68 }),
    rim: P({ color: look.rim, metalness: 0.92, roughness: 0.26 }), disc: P({ color: 0x9aa0a6, metalness: 1, roughness: 0.36, side: THREE.DoubleSide }),
    gold: P({ color: 0xc49a3c, metalness: 1, roughness: 0.3 }), red: P({ color: 0xb3121c, metalness: 0.5, roughness: 0.32 }),
    exhaust: P({ color: 0x9a8f86, metalness: 1, roughness: 0.34 }), stripe: P({ color: 0xf2efe6, roughness: 0.3, metalness: 0.3 }),
    glass: P({ color: 0xaecbe0, roughness: 0.02, transparent: true, opacity: 0.17, side: THREE.DoubleSide, depthWrite: false }),
    plate: P({ map: plateTex, roughness: 0.55 }),
    head: glow(0x333333, 0xfff1d0, 0.35), tail: glow(0x330000, 0xff1b0a, 0.6), indicator: glow(0x5a3000, 0xff9a20, 0.15),
  };
  const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
  const chassis = new THREE.Group(); body.add(chassis);
  const lift = tall ? 0.11 : cruiser ? -0.11 : 0;
  const seatY = R + 0.45 + lift;
  const rake = cruiser ? 0.42 : adv || dirt ? 0.3 : 0.26;
  const top = V(0, 0.63 + lift, -rake);                                  // triple clamp, relative to front hub
  const axis = top.clone().normalize();                                  // fork axis
  const barY = top.y + (cruiser ? 0.3 : adv ? 0.27 : dirt ? 0.23 : tour ? 0.23 : sport ? 0.1 : 0.19);
  const barW = dirt || adv ? 0.41 : cruiser ? 0.4 : 0.36, barZ = top.z - (cruiser ? 0.2 : sport ? 0.02 : 0.1);

  // ---- front end: steering group, with a sliding lower fork ----
  const steer = new THREE.Group(); steer.position.set(0, R, L); body.add(steer);
  const slider = new THREE.Group(); steer.add(slider);
  const front = wheelGroup(spec, mats, false); slider.add(front);
  const lo = batch(mats);
  for (const x of [-0.105, 0.105]) {
    lo.add(sport || ty === 'Naked' ? 'gold' : 'dark', tube(V(x, -0.02, 0.004), axis.clone().multiplyScalar(0.34).setX(x), 0.033));
    lo.add('dark', at(box(0.06, 0.09, 0.07), x, -0.01, 0), true);
    lo.add('red', at(box(0.04, 0.11, 0.055), x * 0.82, 0.1, -R * 0.56), x < 0);
    lo.add('dark', tube(V(x, 0.02, -0.02), V(x * 0.82, 0.1, -R * 0.56), 0.012), true);
  }
  const arch = [];
  for (let a = -0.75; a <= 1.25; a += 0.2) arch.push([Math.sin(a) * (R + 0.045), Math.cos(a) * (R + 0.045)]);
  if (tall) lo.add('paint', shell([[-0.14, R + 0.1], [0.12, R + 0.17], [0.34, R + 0.1], [0.44, R + 0.03], [0.3, R + 0.09], [0.05, R + 0.13], [-0.14, R + 0.07]], 0.11, 0.02));
  else lo.add('paint', shell([...arch, ...arch.slice().reverse().map(([z, y]) => [z * 0.95, y * 0.95])], 0.09, 0.018, 0.25));
  lo.add('dark', pipe([V(-0.11, 0.12, -R * 0.5), V(-0.15, 0.4, -0.12), V(-0.08, top.y - 0.05, top.z + 0.02)], 0.007, 24), true);
  lo.into(slider);

  const fr = batch(mats);
  for (const x of [-0.105, 0.105]) {
    fr.add('metal', tube(axis.clone().multiplyScalar(0.3).setX(x), axis.clone().multiplyScalar(top.length() + 0.03).setX(x), 0.023));
    fr.add('gold', tube(axis.clone().multiplyScalar(top.length() + 0.02).setX(x), axis.clone().multiplyScalar(top.length() + 0.055).setX(x), 0.017, 0.015, 8), true);
  }
  fr.add('dark', at(box(0.27, 0.035, 0.085), 0, top.y, top.z)).add('dark', at(box(0.27, 0.035, 0.085), 0, top.y * 0.78, top.z * 0.78));
  fr.add('metal', at(new THREE.CylinderGeometry(0.026, 0.026, 0.02, 16), 0, top.y + 0.028, top.z), true);
  for (const x of [-0.05, 0.05]) fr.add('alloy', tube(V(x, top.y, top.z), V(x, barY, barZ), 0.017)).add('dark', at(box(0.045, 0.04, 0.05), x, barY, barZ), true);
  for (const s of [-1, 1]) {
    const gripIn = s * (barW - 0.125), gripOut = s * (barW + 0.015);
    fr.add('dark', pipe([V(0, barY, barZ), V(s * 0.13, barY, barZ), V(s * (barW * 0.62), barY + (cruiser ? 0.02 : 0), barZ - 0.025), V(gripIn, barY, barZ - 0.035)], 0.0145, 20));
    fr.add('dark', at(box(0.055, 0.05, 0.055), s * (barW - 0.155), barY, barZ - 0.035));                         // switch housing
    fr.add('red', at(cylX(0.009, 0.012, 10), s * (barW - 0.16), barY + 0.029, barZ - 0.045), true);
    fr.add('stripe', at(box(0.014, 0.008, 0.02), s * (barW - 0.14), barY + 0.027, barZ - 0.02), true);
    fr.add('dark', at(box(0.04, 0.042, 0.07), s * (barW - 0.2), barY, barZ - 0.02), true);
    if (s < 0) fr.add('dark', at(box(0.055, 0.035, 0.075), s * (barW - 0.21), barY + 0.035, barZ - 0.01), true).add('metal', at(box(0.04, 0.008, 0.055), s * (barW - 0.21), barY + 0.056, barZ - 0.01), true); // brake reservoir
    if (tall || tour) fr.add('plastic', shell([[barZ - 0.02, barY - 0.05], [barZ + 0.075, barY - 0.035], [barZ + 0.085, barY + 0.025], [barZ, barY + 0.035]], 0.13, 0.012, 0.3).translate(gripIn + s * 0.06, 0, 0));
    // mirrors
    const mx = s * (barW - 0.05), my = barY + (dirt ? 0.1 : 0.17), mz = barZ + 0.055;
    fr.add('dark', pipe([V(s * (barW - 0.19), barY + 0.02, barZ), V(s * (barW - 0.14), my - 0.03, mz), V(mx, my, mz)], 0.007, 14));
    fr.add('plastic', at(ball(0.052, 18, 12).scale(1.45, 0.88, 0.5), mx + s * 0.03, my, mz + 0.012));
  }
  // headlight, indicators, dash surround
  const lampY = top.y - 0.07, lampZ = top.z + 0.15;
  if (sport || tour || adv) {
    fr.add('paint', shell([[lampZ - 0.11, lampY - 0.11], [lampZ + 0.02, lampY - 0.07], [lampZ + 0.03, lampY + 0.07], [lampZ - 0.1, lampY + 0.14], [lampZ - 0.15, lampY]], sport ? 0.24 : 0.2, 0.035, 0.3));
    for (const x of [-0.055, 0.055]) fr.add('head', at(ball(0.045, 16, 12).scale(1.1, 0.75, 0.5), x, lampY, lampZ + 0.055));
  } else {
    fr.add('dark', at(ball(0.098, 24, 16).scale(1, 1, 0.82), 0, lampY, lampZ - 0.01)).add('metal', at(new THREE.TorusGeometry(0.083, 0.011, 10, 28), 0, lampY, lampZ + 0.058));
    fr.add('head', at(ball(0.076, 20, 14).scale(1, 1, 0.45), 0, lampY, lampZ + 0.05));
  }
  for (const s of [-1, 1]) fr.add('dark', tube(V(s * 0.1, lampY - 0.04, lampZ - 0.12), V(s * 0.19, lampY - 0.05, lampZ - 0.09), 0.008), true).add('indicator', at(ball(0.026, 12, 8).scale(1.3, 0.85, 1.1), s * 0.2, lampY - 0.05, lampZ - 0.085));
  fr.add('plastic', at(box(0.2, 0.05, 0.11, 0.02), 0, barY + 0.012, barZ + 0.095, -0.5));
  if (adv || tour) {
    const h = tour ? 0.26 : 0.2, screen = new THREE.CylinderGeometry(0.17, 0.22, h, 28, 1, true, -1.05, 2.1);
    fr.add('glass', at(screen, 0, barY + 0.12 + h / 2, barZ + 0.02, -0.55));
  }
  if (sport) fr.add('glass', at(new THREE.CylinderGeometry(0.11, 0.16, 0.16, 24, 1, true, -1.1, 2.2), 0, lampY + 0.16, lampZ - 0.16, -0.95));
  fr.into(steer);

  // Moving cockpit controls
  const solo = (geo, mat, parent, x, y, z) => { const m = new THREE.Mesh(geo, mats[mat]); m.position.set(x, y, z); m.castShadow = true; parent.add(m); return m; };
  const grips = [-1, 1].map(s => {
    const g = solo(cylX(0.0215, 0.13, 16), 'rubber', steer, s * (barW - 0.055), barY, barZ - 0.035);
    for (let i = 0; i < 6; i++) solo(new THREE.TorusGeometry(0.0222, 0.0018, 6, 18).rotateY(Math.PI / 2), 'plastic', g, -0.045 + i * 0.018, 0, 0).userData.detail = true;
    solo(cylX(0.024, 0.014), 'metal', g, s * 0.072, 0, 0);
    return g;
  });
  const levers = [-1, 1].map(s => {
    const pivot = new THREE.Group(); pivot.position.set(s * (barW - 0.165), barY, barZ + 0.005); steer.add(pivot);
    solo(pipe([V(0, 0, 0), V(s * 0.05, 0, 0.035), V(s * 0.12, -0.005, 0.025), V(s * 0.175, -0.008, 0.012)], 0.0062, 16), 'metal', pivot, 0, 0, 0);
    return pivot;
  });
  // Instrument cluster
  const dashCanvas = document.createElement('canvas'); dashCanvas.width = 384; dashCanvas.height = 192;
  const dashTex = new THREE.CanvasTexture(dashCanvas); dashTex.colorSpace = THREE.SRGBColorSpace; dashTex.anisotropy = 4;
  const dashMat = new THREE.MeshBasicMaterial({ map: dashTex });
  const dash = new THREE.Group(); dash.position.set(0, barY + 0.05, barZ + 0.085); dash.rotation.x = 0.62; steer.add(dash);
  solo(box(0.19, 0.11, 0.035, 0.015), 'plastic', dash, 0, 0, 0.006);
  const face = new THREE.Mesh(new THREE.PlaneGeometry(0.17, 0.085).rotateY(Math.PI), dashMat); face.position.z = -0.0125; dash.add(face);
  // Mirror faces; main.js may give them a live rear view
  const mirrorMats = [-1, 1].map(() => new THREE.MeshBasicMaterial({ color: 0x55606c }));
  [-1, 1].forEach((s, i) => {
    const m = new THREE.Mesh(new THREE.CircleGeometry(0.048, 28).rotateY(Math.PI), mirrorMats[i]);
    m.scale.set(1.35, 0.82, 1); m.position.set(s * (barW - 0.02), barY + (dirt ? 0.1 : 0.17), barZ + 0.038); m.rotation.y = -s * 0.22; steer.add(m);
  });

  // ---- swingarm and rear wheel ----
  const pivot = V(0, R + 0.09, -0.13);
  const swing = new THREE.Group(); swing.position.copy(pivot); body.add(swing);
  const rearZ = -L - pivot.z, rearY = R - pivot.y;
  const rear = wheelGroup(spec, mats, true); rear.position.set(0, rearY, rearZ); swing.add(rear);
  const sw = batch(mats);
  for (const x of [-0.125, 0.125]) {
    sw.add(dirt || sport ? 'alloy' : 'dark', tube(V(x * 0.85, 0, 0), V(x, rearY, rearZ), 0.038, 0.027));
    sw.add('metal', at(cylX(0.03, 0.03, 12), x * 1.08, rearY, rearZ), true);
    sw.add('dark', tube(V(x * 0.85, 0.02, -0.1), V(x, rearY + 0.02, rearZ * 0.55), 0.015), true);
  }
  sw.add('dark', at(cylX(0.025, 0.26), 0, 0, 0)).add('red', at(box(0.04, 0.07, 0.09), -0.115, rearY + R * 0.34, rearZ + 0.05), true);
  sw.into(swing);

  // Chain: links that travel round the two sprockets
  const c0 = V(0.096, pivot.y - 0.015, pivot.z + 0.06), r0 = 0.045, r1 = R * 0.36 - 0.006;
  const LINKS = 92, chain = new THREE.InstancedMesh(box(0.012, 0.014, 0.022, 0.004), mats.alloy, LINKS);
  chain.userData.detail = true; chain.frustumCulled = false; body.add(chain);
  const link = new THREE.Object3D();
  function moveChain(offset, dy) {
    const c1 = V(0.096, R + dy, -L), dz = c0.z - c1.z, dY = c0.y - c1.y, run = Math.hypot(dz, dY), a = Math.atan2(dY, dz);
    const total = run * 2 + Math.PI * (r0 + r1);
    for (let i = 0; i < LINKS; i++) {
      let d = ((i / LINKS * total + offset) % total + total) % total, y, z, ang;
      const nz = -Math.sin(a), ny = Math.cos(a);
      if (d < run) { const k = d / run; z = c1.z + dz * k + nz * (r1 + (r0 - r1) * k); y = c1.y + dY * k + ny * (r1 + (r0 - r1) * k); ang = a; }
      else if ((d -= run) < Math.PI * r0) { const q = a + Math.PI / 2 - d / r0; z = c0.z + Math.cos(q) * r0; y = c0.y + Math.sin(q) * r0; ang = q - Math.PI / 2; }
      else if ((d -= Math.PI * r0) < run) { const k = 1 - d / run; z = c1.z + dz * k - nz * (r1 + (r0 - r1) * k); y = c1.y + dY * k - ny * (r1 + (r0 - r1) * k); ang = a + Math.PI; }
      else { const q = a - Math.PI / 2 - (d - run) / r1; z = c1.z + Math.cos(q) * r1; y = c1.y + Math.sin(q) * r1; ang = q - Math.PI / 2; }
      link.position.set(c0.x, y, z); link.rotation.x = -ang; link.updateMatrix(); chain.setMatrixAt(i, link.matrix);
    }
    chain.instanceMatrix.needsUpdate = true;
  }

  // ---- chassis: frame, engine, exhaust, bodywork ----
  const b = batch(mats);
  const head = V(0, R + top.y * 0.9, L + top.z * 0.9);
  b.add('dark', tube(V(0, head.y - 0.09, head.z + 0.04), V(0, head.y + 0.07, head.z - 0.03), 0.045));
  const frameMat = sport || ty === 'Naked' ? 'rim' : 'dark';
  for (const s of [-1, 1]) {
    const x = s * 0.11;
    b.add(frameMat, pipe([head, V(x, head.y - 0.05, head.z - 0.16), V(x * 1.25, pivot.y + 0.16, pivot.z + 0.1), V(x, pivot.y, pivot.z)], 0.027, 24));
    b.add(frameMat, pipe([V(0, head.y - 0.06, head.z), V(x * 0.8, R + 0.2, 0.3), V(x, R - 0.08, 0.14), V(x, R - 0.06, -0.08), V(x, pivot.y, pivot.z)], 0.021, 30));
    b.add(frameMat, tube(V(x, pivot.y + 0.16, pivot.z + 0.05), V(x * 0.85, seatY - 0.06, -L + 0.12), 0.019));
    b.add(frameMat, tube(V(x, pivot.y, pivot.z), V(x * 0.85, seatY - 0.08, -L + 0.3), 0.016));
    b.add('metal', tube(V(x, pivot.y + 0.16, pivot.z + 0.05), V(x * 1.2, pivot.y + 0.02, pivot.z + 0.02), 0.012), true);
  }
  b.add('metal', tube(V(0, seatY - 0.09, -0.3), V(0, pivot.y - 0.02, pivot.z - 0.18), 0.022));
  for (let i = 0; i < 9; i++) { const k = 0.12 + i * 0.085; b.add('red', at(new THREE.TorusGeometry(0.042, 0.009, 8, 18), 0, seatY - 0.09 + (pivot.y - 0.02 - seatY + 0.09) * k, -0.3 + (pivot.z - 0.18 + 0.3) * k, 1.25), true); }

  // Engine: crankcase, finned cylinders, covers, radiator
  const eY = R + 0.015 + lift * 0.55;
  b.add('alloy', at(box(0.26, 0.19, 0.34, 0.07), 0, eY, 0.04));
  for (const s of [-1, 1]) {
    b.add('dark', at(cylX(0.11, 0.035), s * 0.14, eY, -0.02)).add('alloy', at(cylX(0.075, 0.05), s * 0.142, eY, -0.02));
    b.add('dark', at(cylX(0.075, 0.035), s * 0.14, eY + 0.02, 0.15), true);
    for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2; b.add('metal', at(cylX(0.008, 0.012, 8), s * 0.166, eY + Math.cos(a) * 0.088, -0.02 + Math.sin(a) * 0.088), true); }
  }
  const tilts = cruiser ? [-0.45, 0.45] : adv || tour ? [0.5] : [0.3];
  for (const tilt of tilts) {
    const dir = V(0, Math.cos(tilt), Math.sin(tilt)), base = V(0, eY + 0.07, 0.07 + tilt * 0.1);
    b.add('dark', tube(base, base.clone().addScaledVector(dir, 0.2), 0.078));
    for (let i = 0; i < 9; i++) b.add(i % 2 ? 'alloy' : 'dark', at(box(0.24 - i * 0.004, 0.009, 0.2, 0.003), 0, base.y + dir.y * (0.02 + i * 0.022), base.z + dir.z * (0.02 + i * 0.022), tilt), i % 2 === 0);
    const cap = base.clone().addScaledVector(dir, 0.24);
    b.add('alloy', at(box(0.19, 0.065, 0.17, 0.028), 0, cap.y, cap.z, tilt));
  }
  if (!cruiser && !adv) {
    b.add('dark', at(box(0.3, 0.2, 0.035), 0, R + 0.24 + lift, L * 0.45, 0.2));
    for (let i = 0; i < 11; i++) b.add('alloy', at(box(0.27, 0.004, 0.006), 0, R + 0.16 + i * 0.016 + lift, L * 0.45 + 0.02 + i * 0.0032), true);
  }
  b.add('dark', at(box(0.14, 0.08, 0.12), 0, seatY - 0.13, -0.08), true);
  b.add('metal', tube(V(-0.19, R - 0.12, 0.02), V(0.19, R - 0.12, 0.02), 0.012), false);           // footpeg bar
  const pegZ = cruiser ? 0.38 : sport ? -0.14 : 0, pegY = cruiser ? R - 0.06 : R - (tall ? 0.02 : -0.03);
  for (const s of [-1, 1]) b.add('rubber', at(cylX(0.022, 0.1, 10), s * 0.21, pegY, pegZ)).add('metal', tube(V(s * 0.11, pegY + 0.02, pegZ - 0.03), V(s * 0.17, pegY, pegZ), 0.012), true);
  b.add('dark', pipe([V(0.12, R - 0.08, -0.1), V(0.2, R - 0.2, -0.2), V(0.22, 0.09, -0.22)], 0.011, 14), true);   // side stand
  // chain guard and exhaust
  b.add('plastic', at(box(0.02, 0.035, 0.36, 0.008), 0.11, R + 0.14, -L * 0.55, 0.06), true);
  const sides = cruiser || tour ? [-1, 1] : [-1];
  for (const s of sides) {
    const endY = tall ? R + 0.36 : R + 0.02, z1 = -L + 0.35;
    b.add('exhaust', pipe([V(s * 0.05, eY + 0.1, 0.19), V(s * 0.12, eY + 0.02, 0.29), V(s * 0.15, R - 0.11, 0.18), V(s * 0.16, R - 0.1, -0.12), V(s * 0.19, endY - 0.03, z1)], 0.027, 48));
    b.add(sport || ty === 'Naked' ? 'dark' : 'metal', tube(V(s * 0.19, endY - 0.035, z1 + 0.04), V(s * 0.2, endY + (tall ? 0.09 : 0.05), -L - 0.2), 0.05, 0.062, 20));
    b.add('metal', tube(V(s * 0.2, endY + (tall ? 0.085 : 0.046), -L - 0.185), V(s * 0.2, endY + (tall ? 0.098 : 0.058), -L - 0.235), 0.064, 0.058, 20), true);
    b.add('rubber', tube(V(s * 0.2, endY + (tall ? 0.095 : 0.055), -L - 0.23), V(s * 0.2, endY + (tall ? 0.1 : 0.06), -L - 0.242), 0.034, 0.034, 16), true);
  }

  // Tank, seat, tail
  const tank = dirt ? [[-0.02, seatY], [0.14, seatY + 0.19], [0.32, seatY + 0.18], [0.45, seatY + 0.02], [0.25, seatY - 0.13]]
    : cruiser ? [[-0.08, seatY + 0.04], [0.1, seatY + 0.2], [0.34, seatY + 0.24], [0.48, seatY + 0.16], [0.42, seatY + 0.02], [0.15, seatY - 0.05]]
      : [[-0.07, seatY + 0.01], [0.06, seatY + 0.17], [0.22, seatY + 0.25], [0.37, seatY + 0.22], [0.46, seatY + 0.07], [0.4, seatY - 0.08], [0.12, seatY - 0.09]];
  b.add('paint', shell(tank.map(([z, y]) => [z, seatY + (y - seatY) * 0.68]), ty === 'Touring' ? 0.22 : 0.17, 0.065, 0.42));
  b.add('plastic', at(box(0.09, 0.012, 0.3), 0, seatY + (dirt ? 0.165 : 0.205), 0.2, -0.12), true);
  b.add('metal', at(new THREE.CylinderGeometry(0.045, 0.048, 0.025, 20), 0, seatY + (dirt ? 0.17 : cruiser ? 0.212 : 0.22), 0.27, -0.08));
  b.add('dark', at(new THREE.CylinderGeometry(0.016, 0.016, 0.03, 10), 0, seatY + (dirt ? 0.176 : cruiser ? 0.218 : 0.226), 0.27, -0.08), true);
  b.add('leather', shell([[-0.58, seatY + 0.09], [-0.42, seatY + 0.07], [-0.28, seatY + 0.015], [-0.12, seatY + 0.01], [0.04, seatY + 0.08], [-0.05, seatY - 0.045], [-0.32, seatY - 0.055], [-0.55, seatY + 0.02]], 0.17, 0.045, 0.3));
  b.add('stripe', pipe([V(-0.13, seatY - 0.005, -0.5), V(-0.135, seatY - 0.025, -0.25), V(-0.12, seatY + 0.005, -0.02)], 0.003, 20), true);
  const fenderZ = -L;
  if (cruiser) {
    const arc = []; for (let a = -1.5; a <= 0.9; a += 0.2) arc.push([fenderZ + Math.sin(a) * (R + 0.06), R + Math.cos(a) * (R + 0.06)]);
    b.add('paint', shell([...arc, ...arc.slice().reverse().map(([z, y]) => [fenderZ + (z - fenderZ) * 0.93, R + (y - R) * 0.93])], 0.17, 0.035, 0.25));
  } else {
    b.add('paint', shell([[-L - 0.16, seatY + 0.14], [-L + 0.12, seatY + 0.09], [-0.4, seatY - 0.02], [-0.44, seatY - 0.11], [-L + 0.14, seatY - 0.04], [-L - 0.1, seatY + 0.075]], 0.13, 0.045, 0.3));
    b.add('plastic', shell([[-L - 0.2, seatY + 0.05], [-L + 0.02, seatY + 0.02], [-L + 0.18, seatY - 0.07], [-L, seatY - 0.03]], 0.09, 0.015, 0.2));
  }
  const tailZ = -L - (cruiser ? 0.33 : 0.21), tailY = cruiser ? R + 0.3 : seatY + 0.08;
  b.add('tail', at(box(0.11, 0.045, 0.045, 0.015), 0, tailY, tailZ));
  for (const s of [-1, 1]) b.add('dark', tube(V(0, tailY - 0.06, tailZ + 0.03), V(s * 0.14, tailY - 0.05, tailZ), 0.008), true).add('indicator', at(ball(0.026, 12, 8).scale(1.4, 0.85, 1), s * 0.16, tailY - 0.05, tailZ));
  b.add('plastic', tube(V(0, tailY - 0.04, tailZ + 0.03), V(0, tailY - 0.19, tailZ - 0.07), 0.018), true);
  b.add('plate', at(new THREE.PlaneGeometry(0.19, 0.12).rotateY(Math.PI), 0, tailY - 0.21, tailZ - 0.09, 0.15));
  if (!cruiser) for (const s of [-1, 1]) b.add('metal', pipe([V(s * 0.09, seatY + 0.02, -0.44), V(s * 0.13, seatY + 0.1, -L + 0.1), V(s * 0.06, seatY + 0.14, -L - 0.17)], 0.012, 20), true);

  // Class bodywork
  if (sport || tour) {
    for (const s of [-1, 1]) {
      b.add('paint', shell([[0.06, R - 0.1], [0.2, R + 0.2], [L - 0.22, seatY + 0.19], [L - 0.07, seatY + 0.1], [L - 0.17, R + 0.2], [L - 0.34, R - 0.12]], 0.035, 0.025, 0.2).translate(s * (tour ? 0.19 : 0.16), 0, 0));
      for (let i = 0; i < 3; i++) b.add('plastic', at(box(0.015, 0.018, 0.16), s * (tour ? 0.235 : 0.205), R + 0.14 + i * 0.045, 0.3 + i * 0.015, -0.55), true);
    }
    b.add('plastic', shell([[0, R - 0.14], [0.3, R - 0.06], [L - 0.36, R - 0.13], [0.2, R - 0.18]], 0.22, 0.04, 0.4));
  }
  if (adv) {
    for (const s of [-1, 1]) b.add('paint', shell([[0.14, seatY - 0.02], [0.3, seatY + 0.18], [L - 0.14, seatY + 0.14], [L - 0.1, seatY + 0.02], [0.34, seatY - 0.14]], 0.045, 0.025, 0.15).translate(s * 0.155, 0, 0));
    b.add('alloy', shell([[-0.14, R - 0.16], [0.24, R - 0.13], [0.33, R - 0.02], [0.2, R - 0.2], [-0.12, R - 0.21]], 0.25, 0.015, 0.2));
    for (const s of [-1, 1]) b.add('dark', pipe([V(s * 0.13, eY - 0.06, 0.27), V(s * 0.26, eY + 0.03, 0.31), V(s * 0.27, eY + 0.22, 0.29), V(s * 0.14, seatY - 0.01, 0.36)], 0.017, 30));
  }
  if (dirt) for (const s of [-1, 1]) b.add('paint', shell([[0.1, R + 0.16], [0.24, seatY + 0.08], [0.46, seatY + 0.1], [0.38, R + 0.2]], 0.03, 0.015, 0.1).translate(s * 0.14, 0, 0)).add('stripe', at(new THREE.PlaneGeometry(0.17, 0.12).rotateY(s * Math.PI / 2), s * 0.162, seatY - 0.08, -0.38), true);
  if (look.decal) for (const s of [-1, 1]) for (const [o, h] of [[0, 0.028], [0.048, 0.012]]) b.add('stripe', at(new THREE.PlaneGeometry(0.26, h).rotateY(s * Math.PI / 2), s * ((tour ? 0.12 : 0.095) + 0.078), seatY + 0.1 - o, 0.19, -0.2));
  if (look.acc) {
    if (adv || tour) { // aluminium panniers and top box, the expedition setup
      const lid = adv ? 'alloy' : 'paint';
      for (const s of [-1, 1]) {
        b.add(lid, at(box(0.19, 0.3, 0.42, 0.028), s * 0.34, seatY - 0.09, -L + 0.02));
        b.add('plastic', at(box(0.2, 0.035, 0.43, 0.012), s * 0.34, seatY + 0.075, -L + 0.02));
        for (const dz of [-0.2, 0.2]) b.add('plastic', at(box(0.205, 0.08, 0.035, 0.012), s * 0.34, seatY - 0.21, -L + 0.02 + dz), true);
        b.add('dark', pipe([V(s * 0.1, seatY - 0.04, -0.45), V(s * 0.25, seatY - 0.14, -L + 0.2), V(s * 0.24, seatY - 0.2, -L - 0.14)], 0.012, 16));
      }
      b.add(lid, at(box(0.39, 0.25, 0.3, 0.035), 0, seatY + 0.27, -L - 0.09)).add('plastic', at(box(0.4, 0.035, 0.31, 0.012), 0, seatY + 0.41, -L - 0.09));
      b.add('tail', at(box(0.18, 0.025, 0.012, 0.005), 0, seatY + 0.33, -L - 0.247), true);
    } else {
      b.add('leather', at(box(0.3, 0.17, 0.26, 0.07), 0, seatY + 0.17, -L - 0.01));
      for (const s of [-0.08, 0.08]) b.add('plastic', at(box(0.025, 0.19, 0.275, 0.008), s, seatY + 0.17, -L - 0.01), true);
    }
  }
  b.into(chassis);

  // ---- rider ----
  const rider = createRider(look); body.add(rider.root);
  const geom = {
    seatY, hipZ: cruiser ? -0.3 : -0.27, pegY, pegZ, gripX: barW - 0.055, gripY: R + barY, gripZ: L + barZ - 0.035,
    bend: sport ? 0.72 : cruiser ? -0.02 : tour ? 0.14 : adv ? 0.2 : 0.34, tuck: sport ? 1 : 0.4,
  };
  const detail = [], lamps = []; body.traverse(o => { if (o.userData.detail) detail.push(o); if (o.material === mats.head) lamps.push(o); });
  let shown = true, lastDash = '';
  const rest = 0.45 / spec.stiff;

  const bike = {
    spec: look.bike, root, body, steer, front, rear, rider, mats, geom, mirrorMats, barY,
    eye: V(0, R + barY + (sport ? 0.4 : cruiser ? 0.52 : 0.48), L + barZ - 0.5),
    setDetail(on) { if (on !== shown) { shown = on; detail.forEach(o => { o.visible = on; }); } },
    setFirstPerson(on) { rider.upper.visible = !on; lamps.forEach(m => { m.visible = !on; }); }, // lamps face forward, unseen from the saddle
    // s: physics or network state. mount: null when riding, else 0..1 (getting on/off).
    place(s, emote, t, mount = null) {
      root.position.set(s.x, s.y - spec.travel * 0.6, s.z); root.rotation.set(0, s.yaw, 0);
      const parked = mount !== null;
      body.rotation.set(-s.pitch, 0, s.lean + (parked ? -0.11 * (1 - mount) : 0));   // rests on its side stand
      body.position.y = Math.max(0, Math.sin(s.pitch)) * 0.65;
      steer.rotation.y = -s.steer * 0.55 + (parked ? 0.3 * (1 - mount) : 0);
      const comp = s.comp || [rest, rest];
      const df = clamp((comp[0] - rest) * spec.travel, -spec.travel * 0.45, spec.travel * 0.55);
      const dr = clamp((comp[1] - rest) * spec.travel, -spec.travel * 0.45, spec.travel * 0.55);
      slider.position.copy(axis).multiplyScalar(df);
      swing.rotation.x = -dr / rearZ;
      front.rotation.x = rear.rotation.x = s.spin % (Math.PI * 2);
      if (shown) moveChain(s.spin * r1, dr);
      grips[0].rotation.x = -(s.throttle || 0) * 0.45;
      levers[0].rotation.y = -(s.front || 0) * 0.22; levers[1].rotation.y = (s.clutch || 0) * 0.22;
      if (!parked) rider.pose(emote === 'sit' ? ridePose(geom, s, t, null) : ridePose(geom, s, t, emote));
      else if (mount < 1) rider.pose(mountPose(geom, mount, t));
    },
    drawDash(d) {
      const key = [d.speed, d.gear, Math.round(d.rpm / 250), Math.round(d.fuel * 50), d.clock].join();
      if (key === lastDash) return;
      lastDash = key;
      const g = dashCanvas.getContext('2d');
      g.fillStyle = '#05080d'; g.fillRect(0, 0, 384, 192);
      for (let i = 0; i < 30; i++) { g.fillStyle = i / 30 < d.rpm / 11000 ? (i > 24 ? '#ff4332' : i > 18 ? '#ffb02e' : '#4fe0ff') : '#1a2430'; g.fillRect(14 + i * 12, 14, 9, 20 + Math.min(i, 14)); }
      g.fillStyle = '#f4f8ff'; g.textAlign = 'right'; g.font = '600 92px sans-serif'; g.fillText(d.speed, 210, 140);
      g.fillStyle = '#7f93a8'; g.font = '500 22px sans-serif'; g.textAlign = 'left'; g.fillText('km/h', 218, 138);
      g.fillStyle = '#ffb02e'; g.font = '700 70px sans-serif'; g.textAlign = 'center'; g.fillText(d.gear, 322, 132);
      g.fillStyle = '#7f93a8'; g.font = '500 24px sans-serif'; g.fillText(d.clock, 322, 76); g.fillText('FUEL', 46, 176);
      g.fillStyle = '#1a2430'; g.fillRect(88, 160, 270, 16); g.fillStyle = d.fuel < 0.2 ? '#ff4332' : '#57d27a'; g.fillRect(88, 160, 270 * d.fuel, 16);
      dashTex.needsUpdate = true;
    },
    dispose() {
      rider.dispose();
      root.traverse(o => o.geometry?.dispose()); Object.values(mats).forEach(release);
      plateTex.dispose(); dashTex.dispose(); dashMat.dispose(); mirrorMats.forEach(m => m.dispose()); root.removeFromParent();
    },
  };
  return bike;
}
export { standPose, sitPose };

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { lit } from '../world/materials.js';
import * as T from '../world/terrain.js';

// Where animals go is a function of the shared room clock and seed, so riders see the
// same herds with no network traffic. Only the "startled" offset is computed locally.
const hash = (a, b) => T.rng((a * 73856093) ^ (b * 19349663))();
const smooth = t => t * t * (3 - 2 * t);

function animalGeo(kind) {
  const parts = [], add = (g, x, y, z, rx = 0) => parts.push(g.rotateX(rx).translate(x, y, z).toNonIndexed());
  const cap = (r, l) => new THREE.CapsuleGeometry(r, l, 4, 10), cyl = (r, h) => new THREE.CylinderGeometry(r, r * 0.7, h, 6);
  const s = { deer: [0.24, 0.62, 0.72], goat: [0.24, 0.45, 0.45], fox: [0.14, 0.42, 0.26], rabbit: [0.11, 0.14, 0.1] }[kind];
  const [r, len, leg] = s;
  add(cap(r, len), 0, leg + r * 0.6, 0, Math.PI / 2);
  for (const x of [-r * 0.6, r * 0.6]) for (const z of [-len * 0.45, len * 0.45]) add(cyl(r * 0.24, leg + 0.1), x, leg / 2, z);
  add(cap(r * 0.45, r * 1.6), 0, leg + r * 1.6, len * 0.62, 0.65);
  add(cap(r * 0.48, r * 0.6), 0, leg + r * 2.6, len * 0.95, Math.PI / 2 + 0.25);
  for (const x of [-r * 0.4, r * 0.4]) add(new THREE.ConeGeometry(r * 0.18, r * (kind === 'rabbit' ? 2.6 : 0.9), 5), x, leg + r * 3.3, len * 0.85);
  if (kind === 'deer') for (const x of [-0.12, 0.12]) { add(cyl(0.018, 0.4), x, leg + r * 4, len * 0.8, -0.4); add(cyl(0.012, 0.22), x * 1.7, leg + r * 4.3, len * 0.85, 0.6); }
  if (kind === 'goat') for (const x of [-0.09, 0.09]) add(new THREE.ConeGeometry(0.035, 0.3, 6), x, leg + r * 3.4, len * 0.72, -1);
  if (kind === 'fox') add(cap(r * 0.5, len * 0.6), 0, leg + r * 0.8, -len * 0.9, Math.PI / 2 - 0.4);
  return mergeGeometries(parts);
}
function birdGeo() {
  const g = new THREE.BufferGeometry();
  // body, then two wings; wing tips flap in the vertex shader
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.3, -0.07, 0, -0.2, 0.07, 0, -0.2, 0.05, 0, 0.1, 0.75, 0, -0.05, 0.05, 0, -0.08, -0.05, 0, 0.1, -0.05, 0, -0.08, -0.75, 0, -0.05], 3));
  g.computeVertexNormals();
  return g;
}

export function createWildlife(scene, seed, colliders) {
  const group = new THREE.Group(); scene.add(group);
  const animals = [];
  const kinds = T.HIMALAYA ? [['goat', 0xb9a98c, 28, 1.4, 16], ['fox', 0xa0703c, 3, 2.4, 40]] : [['deer', 0x8a5a33, 16, 2, 30], ['fox', 0xb9561d, 5, 2.4, 40], ['rabbit', 0x9b8b78, 14, 3, 10], ['goat', 0xd8d2c2, 9, 1.4, 14]];
  const geos = Object.fromEntries(kinds.map(k => [k[0], animalGeo(k[0])]));
  if (T.HIMALAYA) geos.goat.scale(1.25, 1.25, 1.25);
  const rand = T.rng(seed ^ 77);
  for (const [kind, color, count, speed, range] of kinds) {
    const mat = lit({ color, roughness: 0.9 });
    let placed = 0;
    for (let i = 0; i < 4000 && placed < count; i++) {
      const x = rand() * 900 - 450, z = rand() * 1000 - 560, y = T.height(x, z);
      const rd = T.nearRoad(x, z).d;
      const ok = kind === 'goat' ? y > 38 && y < 110 && rd < 90 && rd > 14 : y > 2 && y < 34 && rd > 16 && rd < 70;
      if (!ok) continue;
      const herd = kind === 'deer' || kind === 'goat' ? Math.min(3, count - placed) : 1;
      for (let h = 0; h < herd; h++) {
        const m = new THREE.Mesh(geos[kind], mat); m.castShadow = true; m.visible = false; group.add(m);
        animals.push({ id: animals.length, kind, m, hx: x + h * 3, hz: z + h * 2, speed, range, fx: 0, fz: 0, alarm: 0 });
        placed++;
      }
    }
  }

  const flap = { value: 0 };
  const birdMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, color: 0xffffff });
  birdMat.onBeforeCompile = s => {
    s.uniforms.uFlap = flap;
    s.vertexShader = 'uniform float uFlap;\n' + s.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      float ph = instanceMatrix[3].x * 0.7 + instanceMatrix[3].z * 0.9;
      transformed.y += sin(uFlap * 9.0 + ph) * abs(position.x) * 0.55;`);
  };
  // circling flocks, eagles, and ground flocks that lift off when approached
  const flocks = [
    { n: 34, c: [0x2b2b30], x: -20, z: 40, r: 190, h: 45, w: 0.055, size: 1 },
    { n: 22, c: [0x34302c], x: 200, z: -200, r: 150, h: 75, w: -0.07, size: 0.9 },
    { n: 2, c: [0x3c2a1a], x: 400, z: -60, r: 70, h: 55, w: 0.12, size: 2.8 },
    { n: 3, c: [0x3c2a1a], x: 40, z: -470, r: 120, h: 120, w: 0.08, size: 3 },
    ...[[-20, 212], [258, -4], [-80, 150], [180, 140], [-260, -370], [330, -130]].map(([x, z]) => ({ n: 9, c: [0x4a3b30], x, z, ground: true, size: 0.45, up: 0 })),
  ];
  const total = flocks.reduce((s, f) => s + f.n, 0);
  const birds = new THREE.InstancedMesh(birdGeo(), birdMat, total);
  birds.frustumCulled = false; group.add(birds);
  let n = 0; const col = new THREE.Color();
  for (const f of flocks) for (let i = 0; i < f.n; i++) birds.setColorAt(n++, col.set(f.c[0]));

  const points = (count, color, size) => {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    const c = document.createElement('canvas'); c.width = c.height = 32; const d = c.getContext('2d');
    d.fillStyle = '#fff'; d.beginPath(); for (const x of [10, 22]) d.ellipse(x, 16, 6, 10, x < 16 ? -0.5 : 0.5, 0, 7); d.fill();
    const p = new THREE.Points(g, new THREE.PointsMaterial({ color, size, map: new THREE.CanvasTexture(c), alphaTest: 0.4, transparent: true, depthWrite: false }));
    p.frustumCulled = false; group.add(p); return p;
  };
  const flies = points(160, new THREE.Color(2.2, 3, 0.8), 0.16), butterflies = points(50, 0xffc247, 0.22);
  const dummy = new THREE.Object3D();

  return {
    group,
    update(clock, dt, cam, riders, hour, day, rain) {
      flap.value = clock % 1000;
      for (const a of animals) {
        const active = a.kind === 'fox' ? day < 0.6 : day > 0.25;
        const dist = Math.hypot(a.hx - cam.x, a.hz - cam.z);
        a.m.visible = dist < 280;
        if (!a.m.visible) continue;
        // each 14 s segment: walk for part of it, then stop to graze or rest
        const span = 14, t = clock / span + hash(a.id, 1), k = Math.floor(t), u = t - k;
        const way = q => [a.hx + (hash(a.id, q) - 0.5) * a.range, a.hz + (hash(a.id + 99, q) - 0.5) * a.range];
        const [x0, z0] = active ? way(k) : [a.hx, a.hz], [x1, z1] = active ? way(k + 1) : [a.hx, a.hz];
        const walk = Math.min(1, u / Math.min(0.9, Math.hypot(x1 - x0, z1 - z0) / (a.speed * span) + 0.05));
        let x = x0 + (x1 - x0) * smooth(walk), z = z0 + (z1 - z0) * smooth(walk);
        for (const r of riders) {
          const dx = x + a.fx - r.x, dz = z + a.fz - r.z, d = Math.hypot(dx, dz);
          if (d < 20 && Math.abs(r.speed) > 1) { a.alarm = 3; a.ax = dx / (d || 1); a.az = dz / (d || 1); }
        }
        if (a.alarm > 0) {
          a.alarm -= dt;
          const nx = x + a.fx + a.ax * a.speed * 4 * dt, nz = z + a.fz + a.az * a.speed * 4 * dt;
          if (T.height(nx, nz) > 1) { a.fx = nx - x; a.fz = nz - z; }
        } else { a.fx *= 1 - dt * 0.12; a.fz *= 1 - dt * 0.12; }
        x += a.fx; z += a.fz;
        const moving = a.alarm > 0 || walk < 1;
        const hop = moving && a.kind === 'rabbit' ? Math.abs(Math.sin(clock * 9 + a.id)) * 0.28 : moving ? Math.abs(Math.sin(clock * a.speed * (a.alarm > 0 ? 9 : 4) + a.id)) * 0.04 : 0;
        a.m.position.set(x, T.height(x, z) + hop - (!active ? 0.3 : 0), z);
        if (a.alarm > 0) a.m.rotation.y = Math.atan2(a.ax, a.az); else if (walk < 1) a.m.rotation.y = Math.atan2(x1 - x0, z1 - z0);
        a.m.rotation.x = !moving && active && hash(a.id, k + 7) > 0.35 ? 0.16 : 0; // head down to graze
      }

      let i = 0;
      const awake = day > 0.2 && rain < 0.5;
      for (let f = 0; f < flocks.length; f++) {
        const F = flocks[f];
        if (F.ground) {
          const near = riders.some(r => Math.hypot(r.x - F.x, r.z - F.z) < 22);
          F.up = near ? Math.min(14, F.up + dt * 14) : Math.max(0, F.up - dt * (F.up > 0.1 ? 1.3 : 0));
        }
        for (let b = 0; b < F.n; b++, i++) {
          const h1 = hash(f + 5, b), h2 = hash(f + 31, b);
          let x, y, z, yaw;
          if (F.ground) {
            const ang = h1 * 6.28 + F.up * 0.25, rad = 1 + h2 * 4 + F.up * 1.6;
            x = F.x + Math.cos(ang) * rad; z = F.z + Math.sin(ang) * rad;
            y = T.height(x, z) + 0.12 + F.up * (0.6 + h2) + (F.up < 0.1 ? Math.max(0, Math.sin(clock * 3 + b * 2)) * 0.08 : 0);
            yaw = F.up > 0.1 ? Math.atan2(Math.cos(ang), Math.sin(ang)) : h1 * 6.28 + Math.sin(clock * 0.4 + b);
          } else {
            const t = clock * F.w + (b / F.n) * 0.35 + h1 * 0.25 + Math.sin(clock * 0.11 + f) * 0.6;
            const rad = F.r * (1 + 0.3 * Math.sin(clock * 0.07 + f * 2)) + (h2 - 0.5) * 18 + Math.sin(clock * 0.9 + b) * 2;
            x = F.x + Math.cos(t) * rad; z = F.z + Math.sin(t) * rad;
            y = F.h + Math.sin(clock * 0.23 + f) * 12 + (h1 - 0.5) * 11 + Math.sin(clock * 1.3 + b * 3) * 1.2;
            yaw = Math.atan2(-Math.sin(t) * F.w, Math.cos(t) * F.w);
          }
          dummy.position.set(x, y, z); dummy.rotation.set(0, yaw, F.ground ? 0 : -Math.sign(F.w) * 0.3);
          dummy.scale.setScalar(awake ? F.size : 0); dummy.updateMatrix(); birds.setMatrixAt(i, dummy.matrix);
        }
      }
      birds.instanceMatrix.needsUpdate = true;

      const swarm = (obj, on, height, spread, rate) => {
        obj.visible = on;
        if (!on) return;
        const p = obj.geometry.attributes.position;
        for (let k = 0; k < p.count; k++) {
          const cx = Math.floor((cam.x + (hash(k, 3) - 0.5) * spread) / 8) * 8 + hash(k, 4) * 8;
          const cz = Math.floor((cam.z + (hash(k, 5) - 0.5) * spread) / 8) * 8 + hash(k, 6) * 8;
          const x = cx + Math.sin(clock * rate + k) * 1.6, z = cz + Math.cos(clock * rate * 0.8 + k * 2) * 1.6;
          const g = T.height(x, z);
          p.setXYZ(k, x, g < 1 ? -20 : g + height + Math.sin(clock * rate * 2.3 + k) * 0.35, z);
        }
        p.needsUpdate = true;
      };
      swarm(flies, day < 0.2 && rain < 0.2, 0.9, 80, 0.5);
      flies.material.opacity = 0.6 + Math.sin(clock * 3) * 0.3;
      swarm(butterflies, day > 0.7 && rain < 0.1, 0.8, 60, 1.6);
    },
  };
}

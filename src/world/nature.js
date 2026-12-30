// Forests, rocks, cliffs, undergrowth and meadow plants built from the photoscanned assets.
// Placement is deterministic, so every player in a room sees the same world.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as T from './terrain.js';
import { lit, U, windPatch } from './materials.js';
import { centred } from './assets.js';

const V = THREE.Vector3;
const dummy = new THREE.Object3D(), color = new THREE.Color();

// A picture on a quad, facing both ways. Normals lean upwards so crossed quads shade evenly.
function quad(w, h, { x = 0, y = 0, z = 0, ry = 0, tilt = 0, up = 0.7 } = {}) {
  const g = new THREE.PlaneGeometry(w, h).translate(0, h / 2, 0).rotateX(tilt).rotateY(ry).translate(x, y, z);
  const idx = [...g.index.array];
  g.setIndex([...idx, ...idx.flatMap((_, i) => i % 3 ? [] : [idx[i], idx[i + 2], idx[i + 1]])]);
  const p = g.attributes.position, n = g.attributes.normal;
  for (let i = 0; i < p.count; i++) {
    const v = new V(p.getX(i), 0, p.getZ(i)).normalize().multiplyScalar(1 - up).add(new V(0, up, 0)).normalize();
    n.setXYZ(i, v.x, v.y, v.z);
  }
  return g;
}
const crossed = (n, w, h, o = {}) => mergeGeometries(Array.from({ length: n }, (_, i) => quad(w, h, { ...o, ry: i * Math.PI / n })));
const card = (map, extra = {}, patch) => {
  const m = lit({ map, alphaTest: 0.4, roughness: 1, metalness: 0, ...extra }, patch);
  m.color.setRGB(...(extra.tint || [1, 1, 1]));
  return m;
};

// Conifers share one sheet of four pictures; each instance picks its column.
const column = windy => shader => {
  windy(shader);
  shader.vertexShader = 'attribute float aCell;\n' + shader.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\n vMapUv.x = (vMapUv.x + aCell) * 0.25;');
};
const SPECIES = [   // [column, height in metres at scale 1, width / height, trunk radius, trunk height share]
  [0, 14, 0.5, 0.24, 0.62], [1, 12, 0.5, 0.22, 0.6], [2, 13, 0.5, 0.23, 0.62], [3, 8, 0.8, 0.14, 0.35],
];

export function createNature(group, assets, data, colliders) {
  const groups = [];   // { x, z, show: distance, meshes, lo }
  const tile = (list, size) => {
    const m = new Map();
    for (const t of list) { const k = `${Math.floor(t.x / size)},${Math.floor(t.z / size)}`; if (!m.has(k)) m.set(k, []); m.get(k).push(t); }
    return [...m.values()].map(l => ({ list: l, x: l.reduce((s, t) => s + t.x, 0) / l.length, z: l.reduce((s, t) => s + t.z, 0) / l.length }));
  };
  const instanced = (geo, mat, list, place, shadow) => {
    const im = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((t, i) => { dummy.position.set(t.x, t.y ?? T.height(t.x, t.z), t.z); dummy.rotation.set(0, t.a || 0, 0); dummy.scale.setScalar(t.s); place?.(t, i, dummy); dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix); });
    im.castShadow = shadow; im.receiveShadow = true; im.computeBoundingSphere(); group.add(im);
    return im;
  };

  // ---------- conifers ----------
  const forest = card(assets.cards.conifers, { tint: [1.55, 1.6, 1.45] }, column(windPatch(0.004)));
  const bark = assets.tex('bark_c'), barkN = assets.tex('bark_n');
  for (const t of [bark, barkN]) t.repeat.set(2, 4);
  const trunkMat = lit({ map: bark, normalMap: barkN, roughness: 0.95 });
  const trunkGeo = new THREE.CylinderGeometry(0.35, 1, 1, 9, 1, true).translate(0, 0.5, 0);
  const near = crossed(3, 1, 1), far = crossed(2, 1, 1);
  const species = t => T.HIMALAYA || t.tint < 0.55 ? 3 : (t.tint * 997 | 0) % 3;
  const conifers = data.trees.filter(t => !t.leafy);
  for (const { list, x, z } of tile(conifers, 200)) {
    const cells = new THREE.InstancedBufferAttribute(new Float32Array(list.map(t => SPECIES[species(t)][0])), 1);
    const place = (t, i, d) => {
      const [, h, ratio] = SPECIES[species(t)], tall = h * t.s * (0.85 + (t.tint * 13 % 1) * 0.35);
      d.position.y -= 0.3; d.scale.set(tall * ratio, tall, tall * ratio);
    };
    const make = (geo, shadow) => {
      const g = geo.clone(); g.setAttribute('aCell', cells);
      const im = instanced(g, forest, list, place, shadow);
      list.forEach((t, i) => im.setColorAt(i, color.setHSL(0.22 + t.tint * 0.08, 0.2, 0.7 + (t.tint * 7 % 1) * 0.28)));
      return im;
    };
    const trunks = instanced(trunkGeo, trunkMat, list, (t, i, d) => {
      const [, h, , r, share] = SPECIES[species(t)];
      d.position.y -= 0.4; d.scale.set(r * t.s, h * share * t.s, r * t.s);
    }, true);
    groups.push({ x, z, range: 260, hi: [make(near, true), trunks], lo: [make(far, false)] });
  }

  // ---------- broadleaf trees: a bark trunk and a crown of leaf clusters ----------
  const r = T.rng(77);
  const crown = count => mergeGeometries(Array.from({ length: count }, (_, i) => {
    const a = i * 2.4, h = (i + 0.5) / count, spread = Math.sin(Math.PI * (0.12 + h * 0.76)) * 1.9;
    return quad(2.9, 2.9, { x: Math.cos(a) * spread * (0.5 + r() * 0.5), y: 1.9 + h * 3.3, z: Math.sin(a) * spread * (0.5 + r() * 0.5), ry: a + r() * 2, tilt: (r() - 0.5) * 1.5, up: 0.55 });
  }));
  const leaves = card(assets.cards.leaf, { tint: [0.95, 1.15, 0.75] }, windPatch(0.03));
  const crownNear = crown(38), crownFar = crown(12);
  for (const { list, x, z } of tile(data.trees.filter(t => t.leafy), 200)) {
    const make = (geo, shadow) => {
      const im = instanced(geo, leaves, list, (t, i, d) => { d.position.y -= 0.2; d.scale.setScalar(t.s * 1.15); }, shadow);
      list.forEach((t, i) => im.setColorAt(i, color.setHSL(0.19 + t.tint * 0.1, 0.35, 0.68 + (t.tint * 7 % 1) * 0.25)));
      return im;
    };
    const trunks = instanced(trunkGeo, trunkMat, list, (t, i, d) => { d.position.y -= 0.3; d.scale.set(0.24 * t.s, 4.4 * t.s, 0.24 * t.s); }, true);
    groups.push({ x, z, range: 260, hi: [make(crownNear, true), trunks], lo: [make(crownFar, false), trunks] });
  }
  for (const t of data.trees) colliders.push({ x: t.x, z: t.z, r: 0.35 * t.s });

  // ---------- rocks ----------
  const single = (name, i = 0) => {
    const parts = assets.models[name], p = parts[i % parts.length], c = centred([p]);
    return { geo: c.parts[0].geo, mat: p.mat, size: c.size };
  };
  // unit rocks: longest side 2.3, sunk a little into the ground
  const unit = (name, i) => {
    const m = single(name, i), k = 2.3 / Math.max(m.size.x, m.size.z);
    m.geo.scale(k, k, k).translate(0, -m.size.y * k * 0.18, 0);
    return m;
  };
  const rockKinds = (T.HIMALAYA ? ['boulderA', 'boulderB', 'boulderA'] : ['rockMoss', 'boulderC', 'rockMoss']).map((n, i) => ({ hi: unit(n, i), lo: unit(n + 'Lo', i) }));
  const kind = t => (Math.abs(t.x * 7 + t.z * 13) | 0) % rockKinds.length;
  const scatterRocks = (list, kinds, pick, range, place) => {
    for (const { list: l, x, z } of tile(list, 160)) {
      kinds.forEach((k, ki) => {
        const sub = l.filter(t => pick(t) === ki); if (!sub.length) return;
        groups.push({ x, z, range: 150, hide: range, hi: [instanced(k.hi.geo, k.hi.mat, sub, place, true)], lo: [instanced(k.lo.geo, k.lo.mat, sub, place, false)] });
      });
    }
  };
  scatterRocks(data.rocks, rockKinds, kind, 750);
  for (const rock of data.rocks) if (rock.s > 1) colliders.push({ x: rock.x, z: rock.z, r: rock.s * 0.8 });

  // ---------- outcrops: rock faces where the ground is steep near the road ----------
  const outcrops = [], random = T.rng(4242);
  for (let gx = -T.HALF + 30; gx < T.HALF - 30 && outcrops.length < 420; gx += 19) for (let gz = -T.HALF + 30; gz < T.HALF - 30; gz += 19) {
    const x = gx + (random() - 0.5) * 14, z = gz + (random() - 0.5) * 14, s = 2 + random() * 2.6;
    const dx = T.height(x + 4, z) - T.height(x - 4, z), dz = T.height(x, z + 4) - T.height(x, z - 4);
    const slope = Math.hypot(dx, dz) / 8, road = T.nearRoad(x, z).d;
    if (slope < 0.55 || road < 9 + s * 2 || road > 130 || T.nearTrail(x, z).d < 6 + s * 2 || T.nearSite(x, z)?.d < 30) continue;
    outcrops.push({ x, z, s, y: T.height(x, z) - s * 0.55, a: Math.atan2(-dx, -dz) });
  }
  const faces = [{ hi: unit('rockFace'), lo: unit('rockFaceLo') }];
  scatterRocks(outcrops, faces, () => 0, 1100);
  for (const o of outcrops) colliders.push({ x: o.x, z: o.z, r: o.s * 0.7 });

  // ---------- undergrowth ----------
  const under = [];
  const open = (x, z) => T.nearRoad(x, z).d > 8 && T.nearTrail(x, z).d > 4 && !(T.nearSite(x, z)?.d < 24) && T.height(x, z) > 2;
  data.trees.forEach((t, i) => {
    if (i % 2) return;
    const a = i * 2.399, d = 1.4 + (i % 7) * 0.6, x = t.x + Math.cos(a) * d, z = t.z + Math.sin(a) * d;
    if (!open(x, z)) return;
    const k = i % 40 === 0 ? 3 : i % 40 === 10 ? 2 : i % 6 === 2 ? 1 : 0;
    under.push({ x, z, a, k, s: 0.7 + (i % 11) / 14 });
  });
  const fern = single('fern', 1), shrub = single('shrub', 0), stump = single('stump'), log = single('log');
  const plants = T.HIMALAYA
    ? [{ ...shrub, k: 0.45 }, { ...shrub, k: 0.7 }, { ...log, k: 1 }, { ...stump, k: 1 }]
    : [{ ...fern, k: 1.3 }, { ...shrub, k: 0.8 }, { ...log, k: 1.2 }, { ...stump, k: 1 }];
  for (const { list, x, z } of tile(under, 100)) {
    plants.forEach((p, ki) => {
      const sub = list.filter(t => t.k === ki); if (!sub.length) return;
      const im = instanced(p.geo, p.mat, sub, (t, i, d) => d.scale.setScalar(t.s * p.k), ki > 1);
      groups.push({ x, z, range: 130, hide: 130, hi: [im], lo: [], dense: ki < 2 ? { im, full: sub.length } : null });
    });
  }

  // ---------- meadow plants that follow the camera ----------
  const sway = strength => windPatch(strength);
  const grass = new THREE.InstancedMesh(crossed(3, 0.62, 0.36, { up: 0.95 }), card(assets.cards.grass, { tint: T.HIMALAYA ? [3.4, 2.4, 1.25] : [0.95, 1.3, 0.8] }, sway(0.35)), T.HIMALAYA ? 3500 : 14000);
  const bloom = new THREE.InstancedMesh(crossed(2, 0.75, 0.3, { up: 0.9 }), card(assets.cards.flower, { tint: [1.5, 1.5, 1.4] }, sway(0.3)), data.flowers.length);
  for (const m of [grass, bloom]) { m.frustumCulled = false; m.receiveShadow = true; group.add(m); }
  data.flowers.forEach((f, i) => { dummy.position.set(f.x, T.height(f.x, f.z) - 0.02, f.z); dummy.rotation.set(0, f.a || i, 0); dummy.scale.setScalar(0.7 + (i % 9) / 12); dummy.updateMatrix(); bloom.setMatrixAt(i, dummy.matrix); });
  if (T.HIMALAYA) bloom.count = 0;

  let density = 1, view = 1;
  const at = new V(1e9, 0, 1e9);
  const scatter = c => {
    at.copy(c);
    const R = 44, step = (T.HIMALAYA ? 2.1 : 0.8) / Math.sqrt(Math.max(0.05, density)), max = grass.instanceMatrix.count;
    let n = 0;
    for (let x = Math.floor((c.x - R) / step); x <= (c.x + R) / step && density > 0; x++)
      for (let z = Math.floor((c.z - R) / step); z <= (c.z + R) / step; z++) {
        const rnd = T.rng((x * 73856093) ^ (z * 19349663)), px = (x + rnd()) * step, pz = (z + rnd()) * step, d2 = (px - c.x) ** 2 + (pz - c.z) ** 2;
        if (n >= max || d2 > R * R) continue;
        const y = T.height(px, pz);
        if (y < 1.7 || y > T.SNOWLINE - (T.HIMALAYA ? -30 : 10) || T.nearRoad(px, pz).d < 5.4 || T.nearTrail(px, pz).d < 2.6 || T.noise(px * 0.05, pz * 0.05) < 0.36) continue;
        const fade = Math.min(1, (R - Math.sqrt(d2)) / 12 + 0.25);
        dummy.position.set(px, y - 0.04, pz); dummy.rotation.set(0, rnd() * 6.28, 0); dummy.scale.setScalar((0.55 + rnd() * 0.8) * fade); dummy.updateMatrix();
        grass.setMatrixAt(n++, dummy.matrix);
      }
    grass.count = n; grass.instanceMatrix.needsUpdate = true;
  };

  return {
    outcrops, groups,
    setDetail(d, v) {
      density = d; view = v; at.x = 1e9;
      for (const g of groups) if (g.dense) g.dense.im.count = Math.round(g.dense.full * Math.min(1, d));
      bloom.visible = d > 0.1;
    },
    update(cam) {
      if (Math.hypot(cam.x - at.x, cam.z - at.z) > 8) scatter(cam);
      for (const g of groups) {
        const d = Math.hypot(cam.x - g.x, cam.z - g.z), hidden = g.hide && d > g.hide * view, close = !hidden && d < g.range * view * (density < 0.3 ? 0.55 : 1);
        for (const m of g.lo) m.visible = !hidden;
        for (const m of g.hi) m.visible = close;
        if (close) for (const m of g.lo) if (!g.hi.includes(m)) m.visible = false;
      }
    },
  };
}

// Large rocks framing the waterfall.
export function fallsRocks(group, assets, x, z, dir) {
  const p = assets.models.cliff[0], c = centred([p]), k = 1 / Math.max(c.size.x, c.size.z);
  const geo = c.parts[0].geo.scale(k, k, k);
  for (let i = 0; i < 12; i++) {
    const r = T.rng(i + 40), side = (i % 6) - 2.5, high = i >= 6;
    const m = new THREE.Mesh(geo, p.mat), s = 13 + r() * 7;
    m.scale.set(s, s * (1.2 + r() * 0.6), s);
    m.position.set(x - dir.x * (5 + r() * 4) + dir.z * side * 5, Math.max(T.height(x, z), 0) + (high ? 13 : -2) + r() * 4, z - dir.z * (5 + r() * 4) - dir.x * side * 5);
    m.rotation.y = Math.atan2(dir.x, dir.z) + (r() - 0.5) * 0.8; m.castShadow = m.receiveShadow = true; group.add(m);
  }
}

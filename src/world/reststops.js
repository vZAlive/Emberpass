// Roadside shops and campsites. Built once from the site list in terrain.js, so every player sees the same places.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as T from './terrain.js';
import { lit } from './materials.js';
import { V, at, box, cylX, ball, tube, pipe, canvasTexture } from '../bike/parts.js';
import { createRider } from '../bike/rider.js';
import { boxUV, centred } from './assets.js';

const cyl = (r, h, seg = 12, r2 = r) => new THREE.CylinderGeometry(r2, r, h, seg);
const block = (w, h, d) => new THREE.BoxGeometry(w, h, d);

function palette(assets) {
  const m = {}, M = (name, color, roughness = 0.85, extra = {}) => { m[name] = lit({ color, roughness, ...extra }); };
  const planks = canvasTexture(256, 256, g => {
    for (let i = 0; i < 8; i++) { const v = 120 + ((i * 47) % 60); g.fillStyle = `rgb(${v + 40},${v},${v - 45})`; g.fillRect(i * 32, 0, 32, 256);
      g.strokeStyle = 'rgba(40,20,5,.35)'; for (let k = 0; k < 14; k++) { g.beginPath(); g.moveTo(i * 32 + (k * 7) % 30, 0); g.bezierCurveTo(i * 32 + (k * 11) % 30, 90, i * 32 + (k * 5) % 30, 170, i * 32 + (k * 13) % 30, 256); g.stroke(); }
      g.fillStyle = 'rgba(20,10,0,.6)'; g.fillRect(i * 32, 0, 1.5, 256); }
  });
  const stones = canvasTexture(256, 256, g => {
    g.fillStyle = '#6d6a64'; g.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 8; y++) for (let x = -1; x < 6; x++) { const v = 105 + ((x * 31 + y * 17) % 7 + 7) % 7 * 11; g.fillStyle = `rgb(${v},${v - 6},${v - 14})`; g.beginPath(); g.roundRect(x * 48 + (y % 2) * 24 + 2, y * 32 + 2, 44, 28, 7); g.fill(); }
  });
  for (const t of [planks, stones]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  M('wood', 0xffffff, 0.82, { map: planks }); M('darkwood', 0x6a4a33, 0.85, { map: planks }); M('stone', 0xffffff, 0.93, { map: stones });
  M('white', 0xe9e2d0); M('red', 0x9c2f22, 0.7); M('blue', 0x21507a, 0.75); M('green', 0x2f5b41, 0.8); M('mustard', 0xc58a1e); M('orange', 0xc7582c, 0.75);
  M('teal', 0x2f7d7a, 0.75); M('black', 0x1a1a1d, 0.6); M('rubber', 0x131314, 0.95); M('metal', 0x9aa0a8, 0.4, { metalness: 0.85 });
  M('tin', 0x7d8a93, 0.55, { metalness: 0.6, side: THREE.DoubleSide }); M('jar', 0x9fc4c0, 0.12, { metalness: 0.1, transparent: true, opacity: 0.55 });
  M('soil', 0x6f5b45, 0.97);
  for (const k of ['orange', 'teal', 'mustard', 'green', 'blue']) M('tent_' + k, m[k].color.getHex(), 0.72, { side: THREE.DoubleSide });
  M('canvasRed', 0xb03a2a, 0.8, { side: THREE.DoubleSide }); M('canvasWhite', 0xe6dfcc, 0.8, { side: THREE.DoubleSide });
  m.glow = new THREE.MeshStandardMaterial({ color: 0x2a1c0c, emissive: 0xffb35a, emissiveIntensity: 0.2 });
  m.ember = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 0.9, 0.12) });
  if (assets) {   // photographic wood, stone and tin
    const skin = (name, set, tint) => { m[name].map = assets.tex(set + '_c'); m[name].normalMap = assets.tex(set + '_n'); m[name].color.set(tint); };
    skin('wood', 'wood', 0xf0dcc4); skin('darkwood', 'wood', 0x9c8474); skin('stone', 'stone', 0xe0dbd2); skin('tin', 'metal', 0xc4d0d8); skin('red', 'metal', 0xc8503c);
  }
  return m;
}

export function createRestStops(group, colliders, assets = null) {
  const mats = palette(assets), spots = [], fires = [], lights = [], keepers = [], steam = [];
  const benches = [[404, -44, 1.9], [-425, -228, 0.8], [46, -381, 3.1], [-10, 184, 3.14]];   // viewpoint benches elsewhere
  for (const [x, z, a] of benches) spots.push({ type: 'seat', x, z, yaw: a, seat: 0.62, label: 'Sit on the bench' });

  for (const site of T.sites) {
    const root = new THREE.Group(); root.position.set(site.x, site.y, site.z); root.rotation.y = site.face; group.add(root);
    const cos = Math.cos(site.face), sin = Math.sin(site.face);
    const world = (x, z) => ({ x: site.x + x * cos + z * sin, z: site.z - x * sin + z * cos });
    const parts = new Map();
    const add = (mat, geo, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
      if (!parts.has(mat)) parts.set(mat, []);
      parts.get(mat).push(at(geo.index ? geo.toNonIndexed() : geo, x, y, z, rx, ry, rz));
    };
    const solid = (x, z, r) => colliders.push({ ...world(x, z), r });
    // place a downloaded model: fitted to a height or width, resting on the ground
    const prop = (name, x, z, ry = 0, { y = 0, width, height, scale = 1, only } = {}) => {
      if (!assets) return false;
      const all = assets.models[name], c = centred(only ? all.filter(p => only.test(p.name)).slice(0, 1) : all);
      const k = width ? width / Math.max(c.size.x, c.size.z) : height ? height / c.size.y : scale;
      for (const p of c.parts) {
        const mesh = new THREE.Mesh(p.geo, p.mat); mesh.position.set(x, y, z); mesh.rotation.y = ry; mesh.scale.setScalar(k);
        mesh.castShadow = mesh.receiveShadow = true; root.add(mesh);
      }
      return true;
    };
    const wall = (x1, z1, x2, z2) => { const n = Math.ceil(Math.hypot(x2 - x1, z2 - z1) / 0.3); for (let i = 0; i <= n; i++) solid(x1 + (x2 - x1) * i / n, z1 + (z2 - z1) * i / n, 0.17); };
    const spot = (type, x, z, ry, label, extra = {}) => spots.push({ type, ...world(x, z), yaw: site.face + ry, label, site, ...extra });
    const sign = (text, sub, x, y, z, w = 3.2, bg = '#1f4d36', ry = 0) => {
      const tex = canvasTexture(512, 160, g => {
        g.fillStyle = bg; g.fillRect(0, 0, 512, 160); g.strokeStyle = '#f1e2b8'; g.lineWidth = 8; g.strokeRect(10, 10, 492, 140);
        g.fillStyle = '#f6ecd0'; g.textAlign = 'center'; let size = 56; do g.font = `700 ${size}px Georgia, serif`; while (g.measureText(text).width > 456 && --size > 20);
        g.fillText(text, 256, sub ? 82 : 100); g.font = '500 28px sans-serif'; if (sub) g.fillText(sub, 256, 124);
      });
      const board = new THREE.Mesh(new THREE.PlaneGeometry(w, w * 160 / 512), lit({ map: tex, roughness: 0.7 }));
      board.position.set(x, y, z); board.rotation.y = ry; root.add(board);
      add('darkwood', block(w + 0.14, w * 160 / 512 + 0.14, 0.08), x - Math.sin(ry) * 0.05, y, z - Math.cos(ry) * 0.05, 0, ry);
    };
    const lantern = (x, y, z, post = true) => {
      if (post) { add('darkwood', cyl(0.05, y, 8), x, y / 2, z); solid(x, z, 0.1); }
      if (prop('lantern', x, z, x + z, { y: y - 0.02, height: 0.36 })) { add('glow', cyl(0.04, 0.12, 8), x, y + 0.12, z); return; }
      add('black', cyl(0.09, 0.04, 8), x, y + 0.2, z); add('glow', cyl(0.065, 0.15, 8), x, y + 0.1, z); add('black', cyl(0.085, 0.035, 8), x, y + 0.01, z);
    };
    const lamp = (x, y, z, color, strength, range) => { const p = world(x, z); lights.push({ x: p.x, y: site.y + y, z: p.z, color, strength, range }); };
    const table = (x, z, w = 1.1, d = 0.7, h = 0.74) => {
      if (w < 1 && prop('cafeSet', x, z, 0, { height: h, only: /table/i })) { solid(x, z, 0.35); return; }
      add('wood', block(w, 0.06, d), x, h, z);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) add('darkwood', block(0.07, h, 0.07), x + sx * (w / 2 - 0.09), h / 2, z + sz * (d / 2 - 0.09));
      solid(x, z, Math.min(w, d) * 0.45);
    };
    const stool = (x, z, ry) => {
      if (!prop('stool', x, z, ry, { height: 0.46 })) { add('wood', cyl(0.2, 0.06, 14), x, 0.44, z); for (let i = 0; i < 3; i++) add('darkwood', cyl(0.03, 0.44, 6), x + Math.cos(i * 2.1) * 0.12, 0.22, z + Math.sin(i * 2.1) * 0.12); }
      spot('seat', x, z, ry, 'Sit down', { seat: 0.47 });
    };
    const bench = (x, z, ry, seats = 2) => {
      const c = Math.cos(ry), s = Math.sin(ry), len = seats * 0.72;
      add('wood', block(len, 0.08, 0.4), x, 0.44, z, 0, ry);
      for (const e of [-1, 1]) add('darkwood', block(0.1, 0.42, 0.36), x + c * e * (len / 2 - 0.15), 0.21, z - s * e * (len / 2 - 0.15), 0, ry);
      for (let i = 0; i < seats; i++) { const o = (i - (seats - 1) / 2) * 0.7; spot('seat', x + c * o, z - s * o, ry, 'Sit on the bench', { seat: 0.48 }); }
    };
    const chair = (x, z, ry, color) => {
      const c = Math.cos(ry), s = Math.sin(ry), L = (mat, geo, lx, y, lz, rx = 0) => add(mat, at(geo, 0, 0, 0, rx), x + lx * c + lz * s, y, z - lx * s + lz * c, 0, ry);
      L('tent_' + color, block(0.52, 0.03, 0.46), 0, 0.4, 0); L('tent_' + color, block(0.52, 0.56, 0.03), 0, 0.72, -0.28, -0.25);
      for (const e of [-0.27, 0.27]) { L('metal', cyl(0.018, 0.6, 6), e, 0.25, 0, 0.7); L('metal', cyl(0.018, 0.6, 6), e, 0.25, 0, -0.7); L('metal', block(0.04, 0.04, 0.46), e, 0.6, 0); }
      spot('seat', x, z, ry, 'Sit in the camp chair', { seat: 0.43 });
    };
    const backpack = (x, z, color, ry) => { add(color, box(0.34, 0.46, 0.22, 0.08), x, 0.23, z, 0, ry); add('black', box(0.26, 0.2, 0.07, 0.03), x + Math.sin(ry) * 0.14, 0.18, z + Math.cos(ry) * 0.14, 0, ry); add('rubber', cylX(0.09, 0.42), x, 0.53, z, 0, ry); };
    const fire = (x, z) => {
      for (let i = 0; i < 11; i++) add('stone', new THREE.DodecahedronGeometry(0.17 + (i % 3) * 0.03), x + Math.cos(i * 0.571) * 0.72, 0.09, z + Math.sin(i * 0.571) * 0.72, i, i * 2);
      for (let i = 0; i < 5; i++) add('darkwood', cyl(0.07, 0.85, 7), x + Math.cos(i * 1.256) * 0.2, 0.2, z + Math.sin(i * 1.256) * 0.2, 0, -i * 1.256, 1.05);
      add('ember', new THREE.CircleGeometry(0.42, 10).rotateX(-Math.PI / 2), x, 0.06, z);
      solid(x, z, 0.75);
      const p = world(x, z); fires.push({ x: p.x, y: site.y, z: p.z }); lamp(x, 0.9, z, 0xff8a30, 34, 26);
      spot('fire', x, z, 0, 'Warm your hands', {});
    };
    const goods = (x, y, z, wide, ry, n) => {   // a shelf with jars, tins and packets
      const c = Math.cos(ry), s = Math.sin(ry);
      add('darkwood', block(wide, 0.05, 0.34), x, y, z, 0, ry);
      for (let i = 0; i < n; i++) {
        const o = (i / (n - 1) - 0.5) * (wide - 0.22), px = x + c * o, pz = z - s * o, k = (i * 7 + Math.round(y * 10)) % 4;
        if (k === 0) { add('jar', cyl(0.075, 0.2, 10), px, y + 0.125, pz); add('red', cyl(0.06, 0.03, 10), px, y + 0.24, pz); }
        else if (k === 1) add(['mustard', 'blue', 'green', 'red'][i % 4], box(0.13, 0.22, 0.11, 0.02), px, y + 0.135, pz, 0, ry);
        else if (k === 2) add('metal', cyl(0.06, 0.13, 10), px, y + 0.09, pz);
        else add(['orange', 'white', 'teal'][i % 3], box(0.16, 0.12, 0.14, 0.03), px, y + 0.085, pz, 0, ry);
      }
    };
    const keeper = (x, z, ry, look, label) => {
      const rider = createRider({ suit: 0x6b4a33, pants: 0x2e2c33, gloves: 0x8a6248, boots: 0x2a1d14, helmetColor: 0x8c2f23, bare: true, ...look });
      const p = world(x, z); rider.root.position.set(p.x, site.y + 0.03, p.z); rider.root.rotation.y = site.face + ry; group.add(rider.root);
      keepers.push({ rider, x: p.x, z: p.z, label });
    };

    // ---- shops ----
    if (site.style === 'tea') {
      add('soil', block(8.4, 0.08, 7), 0, 0.02, -0.6);
      add('stone', block(6.2, 1.1, 0.3), 0, 0.55, -3.6); for (const x of [-3.1, 3.1]) add('stone', block(0.3, 1.1, 3.6), x, 0.55, -1.95);
      add('white', block(6.2, 1.7, 0.2), 0, 1.95, -3.62); for (const x of [-3.1, 3.1]) add('white', block(0.2, 1.7, 1.6), x, 1.95, -2.9);
      for (const x of [-3.1, 3.1]) for (const z of [-3.6, -0.2, 1.3]) add('darkwood', block(0.18, 2.9, 0.18), x, 1.45, z);
      wall(-3.1, -3.6, 3.1, -3.6); wall(-3.1, -3.6, -3.1, -0.2); wall(3.1, -3.6, 3.1, -0.2);
      for (const x of [-3.1, 3.1]) solid(x, 1.3, 0.15);
      add('tin', block(7.2, 0.07, 4.4), 0, 3.12, -1.9, 0.1); for (let i = 0; i < 9; i++) add(i % 2 ? 'canvasWhite' : 'canvasRed', block(0.76, 0.04, 1.9), -3.04 + i * 0.76, 2.62, 0.95, 0.3);
      add('wood', block(4.6, 0.12, 0.62), -0.4, 1.02, -0.75); add('blue', block(4.5, 0.96, 0.4), -0.4, 0.48, -0.78); wall(-2.7, -0.75, 1.9, -0.75);
      for (const y of [1.05, 1.62, 2.19]) goods(-0.4, y, -3.34, 4.6, 0, 17);
      add('metal', cyl(0.19, 0.24, 16, 0.15), 1.0, 1.2, -0.75); add('metal', pipe([V(1.17, 1.18, -0.75), V(1.35, 1.3, -0.75), V(1.4, 1.42, -0.75)], 0.022, 8)); add('black', new THREE.TorusGeometry(0.11, 0.015, 6, 16, Math.PI), 1.0, 1.32, -0.75);
      add('black', box(0.5, 0.1, 0.4), 1.0, 1.11, -0.75);
      for (let i = 0; i < 6; i++) add('white', cyl(0.04, 0.09, 10, 0.048), -1.9 + i * 0.13, 1.125, -0.6);
      steam.push({ ...world(1.4, -0.75), y: site.y + 1.45 });
      sign(site.name, 'chai · noodles · hot soup', 0, 3.45, 0.45, 4.4, '#8a2f1f');
      keeper(-0.5, -1.9, 0, { suit: 0x7a3f56 }, 'Order at the counter');
      spot('shop', -0.4, 0.25, Math.PI, 'Order at the counter', { menu: 'food' });
      for (const [tx, tz] of [[-2.3, 3.2], [2.3, 3.6]]) { table(tx, tz, 0.9, 0.9, 0.68); stool(tx - 0.85, tz, Math.PI / 2); stool(tx + 0.85, tz, -Math.PI / 2); add('white', cyl(0.04, 0.09, 10, 0.048), tx - 0.15, 0.76, tz + 0.1); }
      bench(-4.6, 0.6, Math.PI / 2, 2);
      for (const x of [-3.1, 3.1]) lantern(x, 2.45, 1.32, false);
      if (prop('coffeeCart', 5.1, -1.3, -Math.PI / 2, { height: 1.55 })) solid(5.1, -1.3, 0.75);
      prop('gas', 2.6, -2.6, 0, { height: 0.62 }); prop('barrel', -4, -3.2, 1, { height: 0.9 }) && solid(-4, -3.2, 0.35);
      lamp(0, 2.6, -1.2, 0xffb466, 16, 14); lamp(0, 2.3, 2.4, 0xffc074, 9, 12);
      for (const [x, z, c] of [[3.9, 0.9, 'red'], [3.9, 0.3, 'blue'], [-3.8, -2.6, 'green']]) { add(c, block(0.55, 0.36, 0.45), x, 0.18, z); solid(x, z, 0.3); }
    } else if (site.style === 'store') {
      add('wood', block(7.4, 0.1, 6.4), 0, 0.03, -1.2);
      const H = 3.1;
      add('wood', block(7.2, H, 0.2), 0, H / 2, -4.3); for (const x of [-3.6, 3.6]) add('wood', block(0.2, H, 6), x, H / 2, -1.3);
      for (const x of [-2.3, 2.3]) add('wood', block(2.6, H, 0.2), x, H / 2, 1.7); add('wood', block(2, 0.75, 0.2), 0, H - 0.37, 1.7);
      wall(-3.6, -4.3, 3.6, -4.3); wall(-3.6, -4.3, -3.6, 1.7); wall(3.6, -4.3, 3.6, 1.7); wall(-3.6, 1.7, -1.05, 1.7); wall(1.05, 1.7, 3.6, 1.7);
      for (const x of [-2.35, 2.35]) { add('black', block(1.35, 1.05, 0.04), x, 1.75, 1.81); add('glow', block(1.15, 0.85, 0.02), x, 1.75, 1.84); add('darkwood', block(0.05, 0.85, 0.02), x, 1.75, 1.86); }
      for (const sx of [-1, 1]) add('red', block(4.35, 0.12, 7.2), sx * 1.92, H + 0.78, -1.3, 0, 0, -sx * 0.4);
      for (const z of [-4.35, 1.75]) { const g = new THREE.ShapeGeometry(new THREE.Shape([new THREE.Vector2(-3.6, 0), new THREE.Vector2(3.6, 0), new THREE.Vector2(0, 1.52)])); add('darkwood', g, 0, H, z, 0, z < 0 ? Math.PI : 0); }
      add('wood', block(3.4, 0.1, 0.62), -0.4, 1.02, -2.6); add('darkwood', block(3.3, 0.98, 0.5), -0.4, 0.49, -2.62); wall(-2.1, -2.6, 1.3, -2.6);
      add('black', box(0.34, 0.24, 0.28), 0.8, 1.19, -2.6);
      for (const y of [0.9, 1.55, 2.2]) goods(-1.7, y, -4.02, 2.8, 0, 10);
      for (const y of [0.7, 1.4]) goods(-3.34, y, -0.9, 3.2, Math.PI / 2, 11);
      for (let i = 0; i < 4; i++) { const c = ['red', 'white', 'black', 'mustard'][i]; add('darkwood', block(0.36, 0.04, 0.3), 3.34, 2.05, -3.2 + i * 0.55); add(c, ball(0.17, 16, 12), 3.34, 2.24, -3.2 + i * 0.55); add('black', box(0.04, 0.09, 0.22), 3.19, 2.23, -3.2 + i * 0.55); }
      add('metal', cyl(0.02, 2.4, 8), 3.28, 1.55, -0.35, Math.PI / 2);
      for (let i = 0; i < 6; i++) { const c = ['blue', 'red', 'green', 'black', 'mustard', 'teal'][i]; add(c, box(0.5, 0.72, 0.11, 0.05), 3.28, 1.12, -1.4 + i * 0.4, 0, Math.PI / 2 + 0.25); }
      for (let i = 0; i < 4; i++) add('darkwood', box(0.2, 0.3, 0.34, 0.08), 2.2 + i * 0.3, 0.19, -3.9);
      sign(site.name, 'helmets · jackets · supplies', 0, 3.55, 1.86, 3.8);
      keeper(-0.4, -3.45, 0, { suit: 0x2f4a38, pants: 0x3a3f4a }, 'Browse the shop');
      spot('shop', -0.4, -1.75, Math.PI, 'Browse the shop', { menu: 'gear' });
      add('wood', block(7.4, 0.14, 2), 0, 0.07, 2.8);
      bench(-2.4, 2.5, 0, 2); bench(2.4, 2.5, 0, 2);
      for (const x of [-1.25, 1.25]) lantern(x, 2.2, 1.9, false);
      lamp(0, 2.7, -1.2, 0xffbd78, 18, 12); lamp(0, 2.4, 2.8, 0xffb466, 8, 11);
      backpack(4.3, 1.4, 'orange', 0.4);
      for (const [x, z, y, a] of [[-4.6, -2.8, 0, 0.2], [-4.6, -1.9, 0, -0.15], [-4.55, -2.5, 0.44, 0.5]]) prop('crate', x, z, a, { y, width: 0.85 });
      solid(-4.6, -2.4, 0.8); prop('barrel', 4.5, -3.2, 2, { height: 0.95 }) && solid(4.5, -3.2, 0.35); table(-4.9, 2.2); stool(-4.9, 3.05, Math.PI);
    } else if (site.style === 'garage') {
      add('stone', block(8.6, 0.08, 7), 0, 0.02, -1);
      add('tin', block(8, 2.9, 0.12), 0, 1.45, -4.1); for (const x of [-4, 4]) add('tin', block(0.12, 2.9, 4.4), x, 1.45, -1.9);
      for (const x of [-4, -1.35, 1.35, 4]) add('metal', block(0.12, 3.25, 0.12), x, 1.62, 0.9);
      wall(-4, -4.1, 4, -4.1); wall(-4, -4.1, -4, 0.3); wall(4, -4.1, 4, 0.3); for (const x of [-4, -1.35, 1.35, 4]) solid(x, 0.9, 0.12);
      add('tin', block(8.8, 0.08, 6), 0, 3.2, -1.5, 0.07); for (let i = 0; i < 20; i++) add('metal', block(0.07, 0.05, 6), -4.2 + i * 0.44, 3.26, -1.5, 0.07);
      add('darkwood', block(3.2, 0.1, 0.8), -2, 0.92, -3.55); for (const x of [-3.5, -0.5]) add('darkwood', block(0.12, 0.9, 0.7), x, 0.45, -3.55); wall(-3.6, -3.55, -0.4, -3.55);
      add('black', block(2.6, 1.1, 0.06), -2, 1.85, -4);
      for (let i = 0; i < 8; i++) { const x = -3.1 + i * 0.31; add('metal', cyl(0.018, 0.34 + (i % 3) * 0.08, 6), x, 1.85, -3.94, 0, 0, (i % 2) * 0.25); add(i % 2 ? 'red' : 'metal', new THREE.TorusGeometry(0.05, 0.016, 6, 10, 4.6), x, 2.08 + (i % 3) * 0.04, -3.94); }
      add('red', box(0.6, 0.3, 0.34), -2.7, 1.13, -3.55); add('metal', cyl(0.09, 0.22, 10), -1.0, 1.08, -3.55);
      for (const [x, z, n] of [[3.2, -3.3, 4], [2.3, -3.5, 3]]) { for (let i = 0; i < n; i++) add('rubber', new THREE.TorusGeometry(0.3, 0.12, 10, 20), x, 0.13 + i * 0.23, z, Math.PI / 2); solid(x, z, 0.45); }
      add('blue', cyl(0.32, 0.9, 16), 3.35, 0.45, -1.7); add('red', cyl(0.32, 0.9, 16), 3.35, 0.45, -1.0); solid(3.35, -1.35, 0.7);
      for (const x of [-0.45, 0.45]) add('metal', tube(V(x, 0, -1.7), V(0, 0.55, -1.5), 0.04)); add('black', block(0.5, 0.06, 0.7), 0, 0.58, -1.5); solid(0, -1.55, 0.45);
      add('rubber', new THREE.TorusGeometry(0.3, 0.09, 10, 24), 0, 0.92, -1.5, 0, Math.PI / 2); add('metal', cylX(0.05, 0.14), 0, 0.92, -1.5);
      for (const [x, z, a] of [[4.5, -2.9, 0.3], [4.7, -2.5, 1.4], [4.4, -2.1, -0.4]]) prop('jerrycan', x, z, a, { height: 0.48 });
      prop('barrel', -4.6, -2.2, 0, { height: 0.95 }) && solid(-4.6, -2.2, 0.35); prop('gas', -4.55, -1.4, 0, { height: 0.62 });
      prop('crate', 0.7, -3.6, 0.1, { width: 0.8 });
      sign(site.name, 'repairs · fuel cans · luggage', 0, 3.55, 1.05, 4.6, '#1d3d66');
      keeper(1.7, -2.4, -0.3, { suit: 0x24486b, helmetColor: 0x17181c }, 'Talk to the mechanic');
      spot('shop', 1.5, -0.6, Math.PI, 'Talk to the mechanic', { menu: 'repair' });
      bench(-5.2, -0.6, Math.PI / 2, 2); table(5.3, 0.2); stool(5.3, 1.1, Math.PI);
      lantern(-4, 2.5, 1.0, false); lantern(4, 2.5, 1.0, false);
      lamp(0, 2.8, -1.8, 0xfff0d0, 20, 14);
    } else {
      // ---- campsites ----
      const view = site.style === 'camp-view', forest = site.style === 'camp-forest';
      add('soil', new THREE.CircleGeometry(view ? 7 : 8.5, 40).rotateX(-Math.PI / 2), 0, 0.03, 0);
      const fz = view ? -0.5 : 0; fire(0, fz);
      // tents: open toward the fire, with a sleeping bag inside
      const tent = (x, z, color) => {
        const ry = Math.atan2(-x, fz - z), c = Math.cos(ry), s = Math.sin(ry), P = (lx, lz) => [x + lx * c + lz * s, z - lx * s + lz * c];
        const put = (mat, geo, lx, y, lz, rx = 0, rz = 0) => { const [px, pz] = P(lx, lz); add(mat, at(geo, 0, 0, 0, rx, 0, rz), px, y, pz, 0, ry); };
        if (forest) {   // ridge tent
          for (const e of [-1, 1]) put('tent_' + color, new THREE.PlaneGeometry(1.75, 2.3).rotateX(-Math.PI / 2), e * 0.55, 0.69, 0, 0, -e * 0.9);
          put('tent_' + color, new THREE.ShapeGeometry(new THREE.Shape([new THREE.Vector2(-1.07, 0), new THREE.Vector2(1.07, 0), new THREE.Vector2(0, 1.38)])), 0, 0, -1.15);
          for (const e of [-1.15, 1.15]) put('metal', cyl(0.025, 1.4, 6), 0, 0.7, e);
          put('metal', cylX(0.02, 2.3), 0, 1.38, 0, 0, 0);
        } else {        // dome tent: a half shell open at the front
          put('tent_' + color, new THREE.SphereGeometry(1.35, 24, 12, Math.PI / 2 + 0.75, Math.PI * 2 - 1.5, 0, Math.PI / 2).scale(1, 0.95, 1.12), 0, 0, 0);
          for (const a of [0.75, -0.75]) put('black', new THREE.TorusGeometry(1.36, 0.018, 6, 32, Math.PI).scale(1, 0.95, 1.12).rotateY(a), 0, 0, 0);
        }
        put('black', block(1.5, 0.03, 2.1), 0, 0.05, -0.05);
        put(color === 'orange' ? 'blue' : 'red', box(0.62, 0.13, 1.7, 0.06), 0, 0.12, -0.1); put('white', box(0.4, 0.1, 0.28, 0.05), 0, 0.2, -0.8);
        for (const [lx, lz] of [[-1.05, -0.7], [1.05, -0.7], [-0.8, -1.2], [0.8, -1.2]]) { const [px, pz] = P(lx, lz); solid(px, pz, 0.3); }
        const [lx, lz] = P(0, 0.25); spot('lie', lx, lz, ry, 'Rest in the tent', {});
      };
      const around = view ? [[-4.4, 1.6, 'teal'], [4.4, 1.6, 'mustard']] : forest ? [[-4.6, -1.6, 'green'], [4.4, -2, 'orange'], [0.6, 5, 'teal']] : [[-4.8, -1.4, 'orange'], [4.8, -1.8, 'teal'], [-1.2, -5.2, 'mustard']];
      around.forEach(t => tent(...t));
      if (view) {
        // timber railing and a row of chairs looking out, away from the road
        for (let x = -5; x <= 5; x += 1.25) add('darkwood', block(0.13, 1.05, 0.13), x, 0.52, -6.3);
        for (const y of [0.55, 1.02]) add('wood', block(10.2, 0.11, 0.09), 0, y, -6.3); wall(-5, -6.3, 5, -6.3);
        chair(-1.9, -4.6, Math.PI, 'teal'); chair(0, -4.7, Math.PI, 'orange'); chair(1.9, -4.6, Math.PI, 'mustard');
        chair(-1.9, -0.3, Math.PI / 2, 'blue'); chair(1.9, -0.3, -Math.PI / 2, 'green'); bench(0, 1.8, Math.PI, 3);
        add('metal', tube(V(3.6, 1.25, -5.5), V(3.6, 1.42, -5.95), 0.07, 0.055)); for (let i = 0; i < 3; i++) add('black', tube(V(3.6, 1.25, -5.55), V(3.6 + Math.cos(i * 2.1) * 0.35, 0, -5.55 + Math.sin(i * 2.1) * 0.35), 0.02));
        solid(3.6, -5.55, 0.3); spot('view', 2.9, -5.4, Math.PI, 'Take in the view', {});
      } else {
        bench(0, 2.15, Math.PI, 2); bench(-2.15, -0.1, Math.PI / 2, 2);
        chair(2.0, -0.6, -Math.PI / 2 + 0.25, forest ? 'green' : 'blue'); chair(1.5, -1.9, -0.7, 'orange');
        spot('ground', -1.3, -1.6, 0.7, 'Sit on the ground', {});
        if (prop('picnicTable', 5, 2.6, Math.PI / 2, { height: 0.76 })) {
          solid(4.5, 2.6, 0.45); solid(5.5, 2.6, 0.45);
          for (const [z, ry] of [[1.72, 0], [3.48, Math.PI]]) for (const x of [4.65, 5.35]) spot('seat', x, z, ry, 'Sit at the picnic table', { seat: 0.46 });
        } else { table(5, 2.6, 1.8, 0.8); bench(5, 1.75, 0, 2); bench(5, 3.5, Math.PI, 2); }
        add('metal', cyl(0.1, 0.16, 12), 4.7, 0.85, 2.6); add('white', cyl(0.04, 0.09, 10, 0.048), 5.2, 0.815, 2.75); add('red', box(0.3, 0.06, 0.22, 0.02), 5.5, 0.8, 2.5);
        spot('food', 4.1, 2.6, Math.PI / 2, 'Help yourself to tea', {});
        for (let i = 0; i < 9; i++) add('darkwood', cylX(0.11, 0.9), -5.4 + (i % 3) * 0.02, 0.11 + Math.floor(i / 4) * 0.2, 2.6 + (i % 4) * 0.23); solid(-5.4, 2.95, 0.55);
      }
      for (const [x, z] of view ? [[-5.6, -4], [5.6, -4], [0, 4]] : [[-3.4, 3], [3.4, 2.2], [-3, -3.6], [3, -4.2]]) lantern(x, 1.25, z);
      prop('log', view ? -3.6 : -4.3, view ? 3.6 : 0.9, 1.3, { width: 2.4 }); prop('stump', view ? 3.8 : 3.7, view ? 3.4 : -0.2, 1, { width: 0.9 });
      prop('crate', view ? -3.2 : -3.7, view ? -3 : -0.9, 0.6, { width: 0.6 });
      backpack(-3.1, -1.9, 'green', 0.8); backpack(2.9, 1.5, 'red', -2.2); backpack(-2.9, 2.4, 'blue', 2.4);
      add('darkwood', cyl(0.09, 2.1, 8), view ? -5.8 : -6.4, 1.05, view ? 3.2 : 4.6);
      sign(site.name, view ? 'sunset side ↓' : 'rest · share · leave no trace', view ? -5.8 : -6.4, 1.85, view ? 3.3 : 4.7, 2.2, '#4a3220');
    }
    for (const [name, list] of parts) {
      if (assets && mats[name].map) list.forEach(g => boxUV(g, name === 'stone' ? 0.6 : 0.75));
      const mesh = new THREE.Mesh(mergeGeometries(list.map(g => { if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2)); return g; })), mats[name]);
      mesh.castShadow = !['glow', 'ember', 'jar', 'soil'].includes(name); mesh.receiveShadow = true; root.add(mesh); list.forEach(g => g.dispose());
    }
    root.updateMatrixWorld(true);
    site.group = root;
  }

  // Flames, sparks and steam are small sprites animated on the CPU.
  const flameGeo = new THREE.ConeGeometry(0.17, 0.75, 7).translate(0, 0.37, 0);
  const flameMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.4, 1.15, 0.2), transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false });
  const flames = fires.map(f => Array.from({ length: 7 }, (_, i) => { const m = new THREE.Mesh(flameGeo, flameMat); m.position.set(f.x + Math.cos(i * 0.9) * (i % 3) * 0.13, f.y + 0.1, f.z + Math.sin(i * 0.9) * (i % 3) * 0.13); group.add(m); return m; }));
  const points = (count, color, size, additive) => {
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    const p = new THREE.Points(geo, new THREE.PointsMaterial({ color, size, transparent: true, opacity: additive ? 0.9 : 0.3, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, depthWrite: false }));
    p.frustumCulled = false; group.add(p); return p;
  };
  const sparks = points(fires.length * 16, new THREE.Color(3, 1.2, 0.2), 0.06, true), vapour = points(Math.max(1, steam.length) * 12, 0xdfe6ee, 0.16, false);
  // Only a few real lights exist; they move to whichever lamps are closest to the camera.
  const pool = Array.from({ length: 4 }, () => { const l = new THREE.PointLight(0xffaa55, 0, 20, 2); group.add(l); return l; });

  return {
    spots,
    nearest(x, z, reach = 1.5) {
      let best = null, d = reach;
      for (const s of spots) { const e = Math.hypot(x - s.x, z - s.z); const lim = s.type === 'fire' ? e - 0.5 : s.type === 'shop' ? e - 0.3 : e; if (lim < d) { d = lim; best = s; } }
      return best;
    },
    nearestFire(x, z) { let d = Infinity; for (const f of fires) d = Math.min(d, Math.hypot(f.x - x, f.z - z)); return d; },
    update(cam, t, night) {
      mats.glow.emissiveIntensity = 0.15 + night * 3.2;
      const order = lights.map(l => [Math.hypot(l.x - cam.x, l.z - cam.z), l]).sort((a, b) => a[0] - b[0]);
      pool.forEach((p, i) => {
        const l = order[i]?.[1], d = order[i]?.[0];
        if (!l || d > 90) { p.intensity = 0; return; }
        const isFire = l.color === 0xff8a30, flicker = isFire ? 1 + Math.sin(t * 11) * 0.09 + Math.sin(t * 23) * 0.07 : 1;
        p.position.set(l.x, l.y, l.z); p.color.set(l.color); p.distance = l.range;
        p.intensity = l.strength * flicker * (isFire ? 0.35 + night * 0.75 : night) * Math.min(1, (90 - d) / 20);
      });
      flames.forEach((list, k) => list.forEach((m, i) => { m.visible = Math.hypot(fires[k].x - cam.x, fires[k].z - cam.z) < 120; const s = 0.75 + 0.35 * Math.sin(t * (7 + i) + i * 2 + k); m.scale.set(1 - i * 0.05, s * (1 - (i % 3) * 0.18), 1 - i * 0.05); m.rotation.y = t * 1.5 + i; m.rotation.z = Math.sin(t * 5 + i * 3) * 0.12; }));
      const a = sparks.geometry.attributes.position;
      fires.forEach((f, k) => { for (let i = 0; i < 16; i++) { const u = (t * (0.35 + (i % 5) * 0.06) + i * 0.137 + k * 0.3) % 1; a.setXYZ(k * 16 + i, f.x + Math.sin(i * 7 + u * 5) * u * 0.45, f.y + 0.4 + u * 2.4, f.z + Math.cos(i * 11 + u * 4) * u * 0.45); } });
      a.needsUpdate = true;
      const b = vapour.geometry.attributes.position;
      steam.forEach((s, k) => { for (let i = 0; i < 12; i++) { const u = (t * 0.28 + i / 12) % 1; b.setXYZ(k * 12 + i, s.x + Math.sin(u * 8 + i) * u * 0.14, s.y + u * 0.9, s.z + Math.cos(u * 7 + i) * u * 0.14); } });
      b.needsUpdate = true;
      for (const k of keepers) {
        const d = Math.hypot(k.x - cam.x, k.z - cam.z);
        k.rider.root.visible = d < 110;
      }
    },
    keepers,
  };
}

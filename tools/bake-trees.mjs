// Renders the photoscanned trees and grass into small cut-out images the game can draw by the thousand.
// Usage: node bake-trees.mjs <sourceDir with models/> <repo>/public   (needs playwright, three and sharp)
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
const require = createRequire(process.cwd() + '/');
const { chromium } = require('playwright');
const [src, out] = process.argv.slice(2);
const threeDir = process.env.THREE_DIR;

const page = `<!doctype html><script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script><script type="module">
import * as THREE from 'three'; import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
const r = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true }); r.setClearColor(0, 0);
window.bake = async (url, pick, W, H, yaw) => {
  const clump = pick[0] === '+'; if (clump) pick = pick.slice(1);
  const gltf = await new GLTFLoader().loadAsync(url), scene = new THREE.Scene();
  const nodes = []; gltf.scene.traverse(o => { if (o.isMesh && new RegExp(pick).test(o.name + ' ' + (o.parent?.name || ''))) nodes.push(o); });
  const g = new THREE.Group();
  nodes.forEach((o, i) => { const m = o.material; const c = new THREE.Mesh(o.geometry, new THREE.MeshLambertMaterial({ map: m.map, side: THREE.DoubleSide, alphaTest: 0.45 }));
    o.updateWorldMatrix(true, false); c.applyMatrix4(o.matrixWorld); g.add(c); });
  // centre every picked mesh over the origin (variants are laid out side by side in the file)
  if (!clump) { const b = new THREE.Box3().setFromObject(g), mid = b.getCenter(new THREE.Vector3()); g.children.forEach(c => { c.position.x -= mid.x; c.position.z -= mid.z; }); }
  else { g.children.forEach((c, i) => { const b = new THREE.Box3().setFromObject(c), mid = b.getCenter(new THREE.Vector3()); c.position.x += Math.cos(i * 2.4) * 0.09 * Math.sqrt(i % 9) - mid.x; c.position.z += Math.sin(i * 2.4) * 0.09 - mid.z; }); }
  g.rotation.y = yaw; scene.add(g);
  scene.add(new THREE.HemisphereLight(0xdfeaff, 0x55503c, 2.1));
  const sun = new THREE.DirectionalLight(0xfff0d8, 1.9); sun.position.set(0.6, 0.8, 1); scene.add(sun);
  const box = new THREE.Box3().setFromObject(g), size = box.getSize(new THREE.Vector3());
  const h = size.y, w = Math.max(size.x, h * W / H);
  const cam = new THREE.OrthographicCamera(-w / 2, w / 2, h / 2, -h / 2, 0.01, 200); cam.position.set(0, box.min.y + h / 2 + 60 * Math.tan(h < 1 ? 0.3 : 0), 60); cam.lookAt(0, box.min.y + h / 2, 0);
  r.setSize(W, H, false); r.render(scene, cam);
  return { png: r.domElement.toDataURL('image/png'), w, h };
};
window.ready = true;
</script>`;

const server = http.createServer((q, s) => {
  const u = decodeURIComponent(q.url.split('?')[0]);
  if (u === '/') return s.end(page);
  const f = u.startsWith('/three/') ? path.join(threeDir, u.slice(7)) : path.join(src, 'models', u.slice(3));
  if (!fs.existsSync(f)) { s.statusCode = 404; return s.end(); }
  s.setHeader('content-type', /\.m?js$/.test(f) ? 'text/javascript' : 'application/octet-stream');
  fs.createReadStream(f).pipe(s);
}).listen(8977);

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--js-flags=--max-old-space-size=8000'] });
const tab = await browser.newPage(); tab.on('pageerror', e => console.log(e.message));
await tab.goto('http://localhost:8977/'); await tab.waitForFunction(() => window.ready);

// Fill colour into the see-through pixels so shrunken copies do not get dark fringes.
async function save(png, name, W, H) {
  const { data, info } = await sharp(Buffer.from(png.split(',')[1], 'base64')).resize(W, H, { kernel: 'lanczos3' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info, done = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) done[i] = data[i * 4 + 3] > 60 ? 1 : 0;
  for (let pass = 0; pass < 12; pass++) {
    const add = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x; if (done[i]) continue;
      let n = 0, r = 0, g = 0, b = 0;
      for (const j of [x > 0 && i - 1, x < w - 1 && i + 1, y > 0 && i - w, y < h - 1 && i + w]) if (j !== false && done[j]) { n++; r += data[j * 4]; g += data[j * 4 + 1]; b += data[j * 4 + 2]; }
      if (n) add.push([i, r / n, g / n, b / n]);
    }
    for (const [i, r, g, b] of add) { data[i * 4] = r; data[i * 4 + 1] = g; data[i * 4 + 2] = b; done[i] = 1; }
  }
  await sharp(data, { raw: info }).webp({ quality: 86, alphaQuality: 90, exact: true }).toFile(`${out}/trees/${name}.webp`);
}

const gltf = d => `/m/${d}/${fs.readdirSync(`${src}/models/${d}`).find(f => f.endsWith('.gltf'))}`;
const JOBS = [
  ['pineA', 'pine_tree_01', 'a_LOD0', 512, 1024], ['pineB', 'pine_tree_01', 'b_LOD0', 512, 1024], ['pineC', 'pine_tree_01', 'c_LOD0', 512, 1024],
  ['sprig', 'fir_sapling', 'sapling_a', 512, 640], ['grass', 'grass_medium_01', '+large|tall|mid', 256, 256], ['flower', 'flower_ursinia', '+a_LOD0|b_LOD0|c_LOD0', 256, 192],
];
const meta = {};
for (const [name, dir, pick, W, H] of JOBS) {
  const t = Date.now();
  const r = await tab.evaluate(a => window.bake(...a), [gltf(dir), pick, W * 2, H * 2, 0]);
  await save(r.png, name, W, H); meta[name] = { w: +r.w.toFixed(2), h: +r.h.toFixed(2) };
  console.log(name, meta[name], (fs.statSync(`${out}/trees/${name}.webp`).size / 1024 | 0) + ' KB', ((Date.now() - t) / 1000 | 0) + ' s');
  await tab.reload(); await tab.waitForFunction(() => window.ready);
}
console.log(JSON.stringify(meta));
// one sheet for all conifers so a whole forest tile is a single draw call
const sheet = Buffer.alloc(2048 * 1024 * 4);
for (const [i, n] of ['pineA', 'pineB', 'pineC', 'sprig'].entries()) {
  const cell = await sharp(`${out}/trees/${n}.webp`).resize(512, 1024, { fit: 'fill' }).ensureAlpha().raw().toBuffer();
  for (let y = 0; y < 1024; y++) cell.copy(sheet, (y * 2048 + i * 512) * 4, y * 512 * 4, (y + 1) * 512 * 4);
  fs.rmSync(`${out}/trees/${n}.webp`);
}
await sharp(sheet, { raw: { width: 2048, height: 1024, channels: 4 } }).webp({ quality: 86, alphaQuality: 90, exact: true }).toFile(`${out}/trees/conifers.webp`);
await browser.close(); server.close();

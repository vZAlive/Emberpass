// Loads the photoscanned models, ground textures and tree cut-outs (see CREDITS.md).
// Everything here is optional: if a file fails to load the world falls back to its built-in shapes.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { lit } from './materials.js';

const MODELS = ['rockMoss', 'rockMossLo', 'boulderA', 'boulderALo', 'boulderB', 'boulderBLo', 'boulderC', 'boulderCLo', 'cliff', 'rockFace', 'rockFaceLo',
  'stump', 'log', 'fern', 'shrub', 'picnicTable', 'stool', 'coffeeCart', 'cafeSet', 'lantern', 'streetLamp', 'barrel', 'crate', 'jerrycan', 'gas'];
const COLOR_LAYERS = ['grass', 'forest', 'rock', 'scree', 'snow'];
const NORMAL_LAYERS = ['grass', 'rock', 'scree'];
const IMAGES = ['asphalt_c', 'asphalt_n', 'wood_c', 'wood_n', 'stone_c', 'stone_n', 'metal_c', 'metal_n', 'bark_c', 'bark_n', 'scree_c'];

// Turn a loaded mesh into plain float geometry in model space, so it can be instanced and merged.
function bake(mesh) {
  const src = mesh.geometry, geo = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv']) {
    const a = src.getAttribute(name); if (!a) continue;
    const out = new Float32Array(a.count * a.itemSize);
    for (let i = 0; i < a.count; i++) for (let k = 0; k < a.itemSize; k++) out[i * a.itemSize + k] = a.getComponent(i, k);
    geo.setAttribute(name, new THREE.BufferAttribute(out, a.itemSize));
  }
  geo.setIndex(src.index);
  geo.applyMatrix4(mesh.matrixWorld);
  return geo;
}
function convert(m, cache) {
  if (!cache.has(m)) {
    const cut = m.alphaTest > 0 || m.transparent && !/glass/.test(m.name);
    for (const t of [m.map, m.normalMap]) if (t) t.anisotropy = 4;
    cache.set(m, lit({ map: m.map, normalMap: m.normalMap, color: m.color, roughness: 0.88, metalness: 0,
      side: cut ? THREE.DoubleSide : m.side, alphaTest: cut ? 0.45 : 0, transparent: /glass/.test(m.name), opacity: /glass/.test(m.name) ? 0.35 : 1 }));
  }
  return cache.get(m);
}

async function image(url) {
  const img = new Image(); img.src = url; await img.decode(); return img;
}
function texture(img, color) {
  const t = new THREE.Texture(img);
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; t.needsUpdate = true;
  return t;
}
// Pack several equally sized pictures into one texture array (one sampler in the shader).
function layers(images, size, color) {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = size;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  const data = new Uint8Array(size * size * 4 * images.length), average = [];
  const linear = v => ((v / 255 + 0.055) / 1.055) ** 2.4;
  images.forEach((img, i) => {
    g.drawImage(img, 0, 0, size, size);
    const px = g.getImageData(0, 0, size, size).data;
    data.set(px, i * size * size * 4);
    const sum = [0, 0, 0]; let n = 0;
    for (let p = 0; p < px.length; p += 64) { sum[0] += linear(px[p]); sum[1] += linear(px[p + 1]); sum[2] += linear(px[p + 2]); n++; }
    average.push(new THREE.Vector3(...sum.map(v => Math.max(0.01, v / n))));
  });
  const t = new THREE.DataArrayTexture(data, size, size, images.length);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 4;
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  t.userData.average = average;
  return t;
}

export async function loadAssets({ groundSize = 1024, progress = () => {}, base = './' } = {}) {
  let done = 0;
  const total = MODELS.length + IMAGES.length + COLOR_LAYERS.length + NORMAL_LAYERS.length + 4;
  const tick = v => { progress(Math.round(++done / total * 100)); return v; };
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder), cache = new Map();
  const model = async name => {
    const gltf = await loader.loadAsync(`${base}models/${name}.glb`);
    gltf.scene.updateMatrixWorld(true);
    const parts = [];
    gltf.scene.traverse(o => { if (o.isMesh) parts.push({ name: `${o.parent?.name || ''} ${o.name}`, geo: bake(o), mat: convert(o.material, cache) }); });
    return tick([name, parts]);
  };
  const get = name => image(`${base}${name}.webp`).then(tick);
  const [models, images, colors, normals, cards] = await Promise.all([
    Promise.all(MODELS.map(model)),
    Promise.all(IMAGES.map(n => get('tex/' + n))),
    Promise.all(COLOR_LAYERS.map(n => get(`tex/${n}_c`))),
    Promise.all(NORMAL_LAYERS.map(n => get(`tex/${n}_n`))),
    Promise.all(['conifers', 'leaf', 'grass', 'flower'].map(n => get('trees/' + n))),
  ]);
  return {
    models: Object.fromEntries(models),
    img: Object.fromEntries(IMAGES.map((n, i) => [n, images[i]])),
    tex: (name) => texture(images[IMAGES.indexOf(name)], name.endsWith('_c')),
    cards: Object.fromEntries(['conifers', 'leaf', 'grass', 'flower'].map((n, i) => [n, texture(cards[i], true)])),
    ground: { color: layers(colors, groundSize, true), normal: layers(normals, Math.min(groundSize, 512), false) },
  };
}

// Merge-free helper: centre a set of parts over the origin with their base on the ground.
export function centred(parts) {
  const box = new THREE.Box3();
  for (const p of parts) { p.geo.computeBoundingBox(); box.union(p.geo.boundingBox); }
  const mid = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
  return { size, parts: parts.map(p => ({ ...p, geo: p.geo.clone().translate(-mid.x, -box.min.y, -mid.z) })) };
}

// Give any geometry world-scale texture coordinates by projecting along its dominant normal.
export function boxUV(geo, scale = 0.5) {
  const p = geo.attributes.position, n = geo.attributes.normal, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    uv[i * 2] = (ax > ay && ax > az ? p.getZ(i) : p.getX(i)) * scale;
    uv[i * 2 + 1] = (ay >= ax && ay >= az ? p.getZ(i) : p.getY(i)) * scale;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

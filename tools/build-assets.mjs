// Turns the Poly Haven 1k source downloads into small web assets.
// Usage: node build-assets.mjs <sourceDir with models/ and tex/> <repo>/public
// Needs: @gltf-transform/core @gltf-transform/functions @gltf-transform/extensions meshoptimizer sharp
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { weld, simplify, prune, dedup, textureCompress, meshopt, quantize } from '@gltf-transform/functions';
import { MeshoptSimplifier, MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import sharp from 'sharp';
import fs from 'node:fs';

const [src, out] = process.argv.slice(2);
await MeshoptEncoder.ready; await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });

// name: [source folder, triangle budget per node, texture size, node name filter]
const MODELS = {
  rockMoss: ['rock_moss_set_01', 1100, 1024], boulderA: ['namaqualand_boulder_02', 1500, 1024],
  boulderB: ['namaqualand_boulder_03', 1500, 1024], boulderC: ['boulder_01', 1500, 1024],
  cliff: ['namaqualand_cliff_01', 4000, 1024], rockFace: ['rock_face_02', 3000, 1024],
  stump: ['tree_stump_01', 2500, 512], log: ['dead_tree_trunk', 3000, 512],
  fern: ['fern_02', 900, 512], shrub: ['shrub_02', 3000, 512],
  picnicTable: ['wooden_picnic_table', 5000, 512], stool: ['wooden_stool_01', 1200, 256],
  coffeeCart: ['CoffeeCart_01', 4000, 512], cafeSet: ['outdoor_table_chair_set_01', 3000, 512],
  rockMossLo: ['rock_moss_set_01', 170, 512], boulderALo: ['namaqualand_boulder_02', 220, 512], boulderBLo: ['namaqualand_boulder_03', 220, 512],
  boulderCLo: ['boulder_01', 220, 512], rockFaceLo: ['rock_face_02', 500, 512],
  lantern: ['wooden_lantern_01', 1200, 256], streetLamp: ['street_lamp_01', 3500, 512],
  barrel: ['Barrel_01', 1200, 512], crate: ['wooden_crate_02', 1500, 512], jerrycan: ['metal_jerrycan', 1500, 256], gas: ['propane_tank', 1500, 256],
};
const TEXTURES = { grass: 'aerial_grass_rock', forest: 'forrest_ground_01', rock: 'cliff_side', scree: 'gravelly_sand', snow: 'snow_02', asphalt: 'asphalt_02', wood: 'medieval_wood', stone: 'old_stone_wall', metal: 'corrugated_iron_02', bark: 'bark_brown_02' };

for (const [name, [dir, budget, size]] of Object.entries(MODELS)) {
  const file = fs.readdirSync(`${src}/models/${dir}`).find(f => f.endsWith('.gltf'));
  const doc = await io.read(`${src}/models/${dir}/${file}`);
  // ambient-occlusion/roughness maps are dropped to save download size; colour and normals carry the look
  for (const m of doc.getRoot().listMaterials()) { m.setOcclusionTexture(null); m.setMetallicRoughnessTexture(null); m.setMetallicFactor(0); m.setRoughnessFactor(0.85); }
  await doc.transform(dedup(), weld());
  let before = 0, after = 0;
  for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) {
    const tris = p.getIndices().getCount() / 3; before += tris;
    if (tris > budget) await simplifyPrim(doc, p, budget / tris);
    after += p.getIndices().getCount() / 3;
  }
  await doc.transform(prune(), textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [size, size], quality: 82 }), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  await io.write(`${out}/models/${name}.glb`, doc);
  console.log(name, Math.round(before), '->', Math.round(after), 'tris', (fs.statSync(`${out}/models/${name}.glb`).size / 1024 | 0) + ' KB');
}

// Photoscans are often many loose pieces, so fall back to the sloppy simplifier when the careful one stalls.
async function simplifyPrim(doc, prim, ratio) {
  const pos = prim.getAttribute('POSITION'), n = pos.getCount(), xyz = new Float32Array(n * 3), el = [];
  for (let i = 0; i < n; i++) xyz.set(pos.getElement(i, el), i * 3);
  const idx = new Uint32Array(prim.getIndices().getArray()), target = Math.floor(idx.length * ratio / 3) * 3;
  let [res] = MeshoptSimplifier.simplify(idx, xyz, 3, target, 0.02);
  if (res.length > target * 1.4) [res] = MeshoptSimplifier.simplify(idx, xyz, 3, target, 0.3);
  if (res.length > target * 1.8) [res] = MeshoptSimplifier.simplifySloppy(idx, xyz, 3, null, target, 0.1);
  // compact the vertex buffers to what is still referenced
  const map = new Map(), order = [];
  const next = new Uint32Array(res.length);
  res.forEach((v, i) => { if (!map.has(v)) { map.set(v, order.length); order.push(v); } next[i] = map.get(v); });
  for (const sem of prim.listSemantics()) {
    const a = prim.getAttribute(sem), size = a.getElementSize(), arr = new (a.getArray().constructor)(order.length * size), src = a.getArray();
    order.forEach((v, i) => arr.set(src.subarray(v * size, v * size + size), i * size));
    prim.setAttribute(sem, doc.createAccessor().setType(a.getType()).setArray(arr).setNormalized(a.getNormalized()));
  }
  prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(next));
}

for (const [name, from] of Object.entries(TEXTURES)) {
  for (const [suffix, to] of [['diff', 'c'], ['nor_gl', 'n']]) {
    if (to === 'n' && (name === 'snow' || name === 'forest')) continue;
    await sharp(`${src}/tex/${from}_${suffix}.jpg`).resize(1024, 1024).webp({ quality: to === 'n' ? 85 : 80 }).toFile(`${out}/tex/${name}_${to}.webp`);
  }
}

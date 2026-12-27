import * as THREE from 'three';
import { CSM } from 'three/addons/csm/CSM.js';

// Uniforms shared by every patched shader.
export const U = {
  time: { value: 0 }, wind: { value: 0.3 }, wet: { value: 0 }, snow: { value: 0 }, cloud: { value: 0.3 },
  noiseTex: { value: null },
};

export function noiseTexture(size = 256) {
  const data = new Uint8Array(size * size * 4);
  const layer = (cells, seed) => {
    const g = Array.from({ length: cells * cells }, (_, i) => Math.abs(Math.sin((i + 1) * 12.9898 + seed) * 43758.5453) % 1);
    return (x, y) => {
      const fx = x / size * cells, fy = y / size * cells, i = Math.floor(fx), j = Math.floor(fy);
      const u = fx - i, v = fy - j, s = u * u * (3 - 2 * u), t = v * v * (3 - 2 * v);
      const G = (a, b) => g[(b % cells) * cells + (a % cells)];
      return (G(i, j) * (1 - s) + G(i + 1, j) * s) * (1 - t) + (G(i, j + 1) * (1 - s) + G(i + 1, j + 1) * s) * t;
    };
  };
  const octaves = [[8, 1], [16, 2], [32, 3], [64, 4], [128, 5]].map(([c, s]) => layer(c, s));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const o = octaves.map(f => f(x, y)), k = (y * size + x) * 4;
    data[k] = 255 * (o[0] * 0.5 + o[1] * 0.25 + o[2] * 0.15 + o[3] * 0.1);
    data[k + 1] = 255 * (o[2] * 0.5 + o[3] * 0.3 + o[4] * 0.2);
    data[k + 2] = 255 * o[4];
    data[k + 3] = 255;
  }
  const t = new THREE.DataTexture(data, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}

// Registry of lit materials: each must be hooked into the cascaded shadow maps.
let csm = null, cascades = 0, ids = 0;
const registry = new Set();

function hook(mat) {
  const patch = mat.userData.patch, key = mat.userData.key;
  delete mat.defines?.USE_CSM; delete mat.defines?.CSM_CASCADES; delete mat.defines?.CSM_FADE;
  csm.setupMaterial(mat);
  const csmHook = mat.onBeforeCompile;
  mat.onBeforeCompile = shader => { csmHook.call(mat, shader); patch?.(shader); };
  mat.customProgramCacheKey = () => `${key}|${cascades}`;
  mat.needsUpdate = true;
}
export function lit(params, patch, Type = THREE.MeshStandardMaterial) {
  const mat = new Type(params);
  mat.userData.patch = patch;
  mat.userData.key = patch ? 'p' + ids++ : 'plain';
  registry.add(mat);
  if (csm) hook(mat);
  return mat;
}
export function release(mat) { registry.delete(mat); csm?.shaders.delete(mat); mat.dispose(); }

export function setupShadows(scene, camera, quality) {
  if (csm) { csm.remove(); csm.dispose(); }
  const q = [{ n: 1, size: 512, far: 60, on: false }, { n: 2, size: 1024, far: 140, on: true }, { n: 3, size: 2048, far: 260, on: true }, { n: 4, size: 2048, far: 420, on: true }][quality];
  cascades = q.n;
  csm = new CSM({ camera, parent: scene, cascades: q.n, shadowMapSize: q.size, maxFar: q.far, lightDirection: new THREE.Vector3(-0.5, -0.6, -0.3).normalize(), lightMargin: 180, mode: 'practical' });
  csm.fade = true;
  for (const l of csm.lights) { l.castShadow = q.on; l.shadow.normalBias = 0.6; l.shadow.bias = -0.0002; l.shadow.radius = 3; }
  for (const m of registry) hook(m);
  return csm;
}

// Vertex wind for foliage; sway grows with local height.
export const windPatch = strength => shader => {
  shader.uniforms.uTime = U.time; shader.uniforms.uWind = U.wind;
  shader.vertexShader = 'uniform float uTime, uWind;\n' + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
    #ifdef USE_INSTANCING
      vec2 ip = instanceMatrix[3].xz;
    #else
      vec2 ip = vec2(0.0);
    #endif
    float sway = (sin(uTime * 1.6 + ip.x * 0.13 + ip.y * 0.17) + 0.4 * sin(uTime * 4.1 + ip.x + position.y * 2.0)) * uWind;
    float k = max(position.y, 0.0) * ${strength.toFixed(4)};
    transformed.x += sway * k; transformed.z += sway * k * 0.6;`);
};

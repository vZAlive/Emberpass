import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as T from './terrain.js';
import { lit, U, windPatch } from './materials.js';
import { canvasTexture } from '../bike/parts.js';
import { createRestStops } from './reststops.js';
import { createNature, fallsRocks } from './nature.js';
import { boxUV } from './assets.js';

const V = THREE.Vector3;

function paint(geo, color) {
  const g = geo.index ? geo.toNonIndexed() : geo, c = new THREE.Color(color), n = g.attributes.position.count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const k = 0.86 + ((i * 7919) % 97) / 340; a.set([c.r * k, c.g * k, c.b * k], i * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}
const jitter = (g, amt, seed) => {
  const r = T.rng(seed), p = g.attributes.position, seen = new Map();
  for (let i = 0; i < p.count; i++) {
    const key = [p.getX(i), p.getY(i), p.getZ(i)].map(v => v.toFixed(3)).join();
    if (!seen.has(key)) seen.set(key, [(r() - 0.5) * amt, (r() - 0.5) * amt, (r() - 0.5) * amt]);
    const [x, y, z] = seen.get(key);
    p.setXYZ(i, p.getX(i) + x, p.getY(i) + y, p.getZ(i) + z);
  }
  g.computeVertexNormals();
  return g;
};

function pine() {
  const parts = [paint(new THREE.CylinderGeometry(0.16, 0.3, 2.4, 6).translate(0, 1.2, 0), 0x4a3426)];
  for (let i = 0; i < 6; i++) {
    const r = 2.1 - i * 0.3, g = jitter(new THREE.ConeGeometry(r, 2.1, 11, 2, true).translate(0, 2.3 + i * 0.95, 0), 0.38, i + 3);
    parts.push(paint(g, i % 2 ? 0x244a2c : 0x1d3f29));
  }
  return mergeGeometries(parts);
}
function leafy() {
  const parts = [paint(new THREE.CylinderGeometry(0.18, 0.32, 3, 6).translate(0, 1.5, 0), 0x5a4330)];
  [[0, 4.2, 0, 1.8], [1.1, 3.6, 0.3, 1.2], [-1, 3.8, -0.5, 1.3], [0.2, 5.2, -0.4, 1.2], [-0.3, 3.5, 1.1, 1.1]].forEach(([x, y, z, r], i) =>
    parts.push(paint(jitter(new THREE.IcosahedronGeometry(r, 1), 0.55, i + 20).translate(x, y, z), i % 2 ? 0x4f7a2c : 0x5d8a30)));
  return mergeGeometries(parts);
}
const farTree = () => paint(new THREE.ConeGeometry(1.9, 7, 5).translate(0, 4, 0), 0x21442c);

// Photographic detail for the ground: each layer is divided by its average colour, so the map keeps its palette.
const GROUND_GLSL = `
  uniform mediump sampler2DArray uGround, uGroundN; uniform vec3 uAvg[5]; uniform float uDetail;
  vec3 layer(float i, vec2 p) {
    vec3 a = texture(uGround, vec3(p, i)).rgb, b = texture(uGround, vec3(p * 0.23 + 0.37, i)).rgb;
    return mix(a, b, 0.4) / uAvg[int(i)];
  }`;
const GROUND_APPLY = `
        float wr = mix(smoothstep(0.16, 0.3, slope + (n2.r - 0.5) * 0.14), smoothstep(0.2, 0.42, slope), uDry);
        vec3 detail;
        if (uDetail > 0.5) {
          vec3 wn = normalize(vN);
          float side = smoothstep(0.35, 0.65, abs(wn.x) / max(0.001, abs(wn.x) + abs(wn.z)));
          vec3 rockT = layer(2.0, mix(vW.xy, vW.zy, side) * 0.11);
          rockT = mix(layer(2.0, vW.xz * 0.11), rockT, smoothstep(0.08, 0.3, slope));
          vec3 soil = mix(layer(0.0, vW.xz * 0.21), layer(1.0, vW.xz * 0.27), smoothstep(0.45, 0.62, n2.g));
          soil = mix(soil, layer(3.0, vW.xz * 0.24), max(uDry, 1.0 - smoothstep(0.6, 2.2, vW.y)));
          detail = mix(soil, rockT, wr);
          detail = mix(detail, layer(4.0, vW.xz * 0.16), snowAmt);
        } else {   // Low: a single picture per pixel
          float id = wr > 0.5 ? 2.0 : uDry > 0.5 ? 3.0 : 0.0;
          detail = mix(texture(uGround, vec3(vW.xz * 0.17, id)).rgb / uAvg[int(id)], vec3(1.0), snowAmt);
        }
        col *= clamp(mix(vec3(1.0), detail, 0.82), 0.25, 2.6);`;
const GROUND_NORMAL = `
        if (uDetail > 0.5) {
          float wRock = smoothstep(0.14, 0.34, 1.0 - normalize(vN).y);
          vec3 gn = texture(uGroundN, vec3(vW.xz * 0.21, uDry > 0.5 ? 2.0 : 0.0)).xyz * 2.0 - 1.0;
          vec3 rn = texture(uGroundN, vec3(vW.xz * 0.11, 1.0)).xyz * 2.0 - 1.0;
          vec2 bump = mix(gn.xy, rn.xy * 1.4, wRock) * (1.0 - 0.6 * uSnow);
          normal = normalize(normal + (viewMatrix * vec4(bump.x, 0.0, -bump.y, 0.0)).xyz * 0.8);
        }`;

const groundDetail = { value: 1 };
function terrainMesh(group, assets) {
  const mat = lit({ roughness: 0.95, metalness: 0 }, shader => {
    if (assets) Object.assign(shader.uniforms, { uGround: { value: assets.ground.color }, uGroundN: { value: assets.ground.normal }, uAvg: { value: assets.ground.color.userData.average }, uDetail: groundDetail });
    Object.assign(shader.uniforms, { uNoise: U.noiseTex, uWet: U.wet, uSnow: U.snow, uTime: U.time, uCloud: U.cloud, uDry: { value: T.HIMALAYA ? 1 : 0 } });
    shader.vertexShader = 'varying vec3 vW; varying vec3 vN;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vW = (modelMatrix * vec4(position,1.0)).xyz; vN = normal;');
    shader.fragmentShader = `uniform sampler2D uNoise; uniform float uWet, uSnow, uTime, uCloud, uDry; varying vec3 vW; varying vec3 vN;\n${assets ? GROUND_GLSL : ''}\n` + shader.fragmentShader
      .replace('#include <map_fragment>', `
        vec4 n1 = texture2D(uNoise, vW.xz * 0.004), n2 = texture2D(uNoise, vW.xz * 0.047), n3 = texture2D(uNoise, vW.xz * 0.31);
        float slope = 1.0 - normalize(vN).y;
        vec3 grass = mix(vec3(0.055,0.105,0.022), vec3(0.17,0.19,0.045), smoothstep(0.3,0.7,n1.r));
        grass = mix(grass, vec3(0.2,0.15,0.055), smoothstep(0.55,0.75,n2.r) * 0.55);
        float band = texture2D(uNoise, vec2(vW.y * 0.035, (vW.x + vW.z) * 0.004)).r;
        vec3 rock = mix(vec3(0.085,0.075,0.07), vec3(0.27,0.24,0.21), band) * (0.7 + 0.6 * n2.g);
        vec3 col = grass * (0.7 + 0.65 * n3.g);
        col = mix(col, vec3(0.36,0.29,0.18) * (0.8 + 0.4 * n3.b), 1.0 - smoothstep(0.6, 2.2, vW.y));
        col = mix(col, rock, smoothstep(0.16, 0.3, slope + (n2.r - 0.5) * 0.14));
        // Himalayan ground: ochre scree and brown rock instead of meadow
        vec3 scree = mix(vec3(0.34,0.22,0.11), vec3(0.52,0.38,0.21), smoothstep(0.3,0.7,n1.r)) * (0.55 + 0.9 * texture2D(uNoise, vW.xz * 0.19).g);
        vec3 crag = mix(vec3(0.16,0.11,0.08), vec3(0.36,0.27,0.19), band) * (0.7 + 0.6 * n2.g);
        col = mix(col, mix(scree, crag, smoothstep(0.2, 0.42, slope + (n2.r - 0.5) * 0.2)), uDry);
        float snowAmt = max(smoothstep(${T.SNOWLINE - 12}.0, ${T.SNOWLINE + 22}.0, vW.y + (n1.r - 0.5) * 60.0), uSnow) * (1.0 - smoothstep(0.26, 0.5, slope));
        snowAmt *= 1.0 - uDry * smoothstep(0.35, 0.62, n2.r) * 0.85 * (1.0 - uSnow);   // wind-scoured patches
        col = mix(col, vec3(0.78,0.82,0.9), snowAmt);
        ${assets ? GROUND_APPLY : ''}
        col *= 1.0 - uWet * 0.38 * (1.0 - snowAmt);
        float shade = texture2D(uNoise, vW.xz * 0.0011 + vec2(uTime * 0.0032, uTime * 0.0011)).r;
        col *= 1.0 - smoothstep(0.62 - uCloud * 0.3, 0.8 - uCloud * 0.25, shade) * 0.42;
        diffuseColor.rgb = col;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(roughness, 0.55, uWet);')
      .replace('#include <normal_fragment_maps>', `
        float e = 0.35;
        float h0 = texture2D(uNoise, vW.xz * 0.11).g, hx = texture2D(uNoise, (vW.xz + vec2(e,0.0)) * 0.11).g, hz = texture2D(uNoise, (vW.xz + vec2(0.0,e)) * 0.11).g;
        float amp = mix(0.5, 2.2, smoothstep(0.14, 0.34, 1.0 - normalize(vN).y));
        normal = normalize(normal - (viewMatrix * vec4((hx - h0) * amp, 0.0, (hz - h0) * amp, 0.0)).xyz);
        ${assets ? GROUND_NORMAL : ''}`);
  });
  const chunks = [], Q = 25; // quads per chunk side at full detail
  const build = (ci, cj, step) => {
    const n = Q / step, pos = [], nor = [], idx = [], i0 = ci * Q, j0 = cj * Q;
    const vert = (i, j, drop = 0) => {
      pos.push(i * T.CELL - T.HALF, T.at(i, j) - drop, j * T.CELL - T.HALF);
      const v = new V(T.at(i - 1, j) - T.at(i + 1, j), 2 * T.CELL, T.at(i, j - 1) - T.at(i, j + 1)).normalize();
      nor.push(v.x, v.y, v.z);
      return pos.length / 3 - 1;
    };
    for (let b = 0; b <= n; b++) for (let a = 0; a <= n; a++) vert(i0 + a * step, j0 + b * step);
    for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) {
      const p = b * (n + 1) + a;
      idx.push(p, p + n + 1, p + 1, p + n + 1, p + n + 2, p + 1);
    }
    for (const edge of [a => [i0 + a, j0], a => [i0 + Q - a, j0 + Q], a => [i0, j0 + Q - a], a => [i0 + Q, j0 + a]]) {
      // skirt hides seams between detail levels
      for (let a = 0; a < Q; a += step) {
        const [p, q] = [edge(a), edge(a + step)];
        const t = vert(...p), u = vert(...q), v = vert(...p, 8), w = vert(...q, 8);
        idx.push(t, u, v, u, w, v);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, mat);
    m.receiveShadow = true;
    group.add(m);
    return m;
  };
  const count = (T.N - 1) / Q;
  for (let j = 0; j < count; j++) for (let i = 0; i < count; i++) {
    const near = build(i, j, 1), far = build(i, j, 5);
    chunks.push({ near, far, x: (i + 0.5) * Q * T.CELL - T.HALF, z: (j + 0.5) * Q * T.CELL - T.HALF });
  }
  return chunks;
}

function roadTexture(dirt, assets) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 512;
  const g = c.getContext('2d'), r = T.rng(dirt ? 5 : 9);
  g.fillStyle = dirt ? '#6d553a' : '#34353a'; g.fillRect(0, 0, 256, 512);
  const photo = assets && (dirt || T.HIMALAYA ? assets.img.scree_c : assets.img.asphalt_c);
  const grain = (alpha, mode) => { if (!photo) return; g.globalCompositeOperation = mode; g.globalAlpha = alpha; for (let x = 0; x < 2; x++) for (let y = 0; y < 4; y++) g.drawImage(photo, x * 128, y * 128, 128, 128); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; };
  if (photo) grain(dirt ? 0.75 : 0.9, dirt ? 'luminosity' : 'source-over');
  else for (let i = 0; i < 14000; i++) { const v = (r() * (dirt ? 90 : 70) + 25) | 0; g.fillStyle = dirt ? `rgba(${v + 45},${v + 20},${v},.5)` : `rgba(${v},${v},${v + 4},.55)`; const s = r() * (dirt ? 4 : 2.4); g.fillRect(r() * 256, r() * 512, s, s); }
  if (photo && !dirt && !T.HIMALAYA) { g.fillStyle = 'rgba(20,21,26,.34)'; g.fillRect(0, 0, 256, 512); }
  if (dirt) { g.fillStyle = 'rgba(40,28,18,.35)'; g.fillRect(58, 0, 40, 512); g.fillRect(158, 0, 40, 512); }
  else {
    g.fillStyle = 'rgba(12,12,14,.22)'; g.fillRect(55, 0, 45, 512); g.fillRect(156, 0, 45, 512);
    g.fillStyle = '#d8d6cc'; g.fillRect(10, 0, 5, 512); g.fillRect(241, 0, 5, 512);
    g.fillStyle = '#e0a93c'; g.fillRect(125, 40, 6, 230);
  }
  if (!dirt && T.HIMALAYA) {
    g.fillStyle = '#9a7a52'; g.fillRect(0, 0, 256, 512);
    if (photo) grain(0.8, 'luminosity');
    else for (let i = 0; i < 9000; i++) { const v = r() * 110 | 0, s = 1 + r() ** 3 * 9; g.fillStyle = 'rgba(' + (v + 90) + ',' + (v + 68) + ',' + (v + 42) + ',.75)'; g.beginPath(); g.ellipse(r() * 256, r() * 512, s, s * 0.7, r() * 3, 0, 7); g.fill(); g.fillStyle = 'rgba(40,28,16,.35)'; g.fillRect(r() * 256, r() * 512, s * 0.8, 1.5); }
    g.fillStyle = 'rgba(70,50,30,.28)'; g.fillRect(50, 0, 48, 512); g.fillRect(158, 0, 48, 512);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  return t;
}
function ribbon(path, half, closed, lift, mat) {
  const pos = [], uv = [], idx = [], n = path.length; let len = 0;
  for (let i = 0; i < n + (closed ? 1 : 0); i++) {
    const p = path[i % n], a = path[closed ? (i - 1 + n) % n : Math.max(0, i - 1)], b = path[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
    const d = new V(b.x - a.x, 0, b.z - a.z).normalize();
    if (i) len += Math.hypot(p.x - path[i - 1].x, p.z - path[(i - 1) % n].z);
    for (const s of [1, -1]) pos.push(p.x + d.z * half * s, p.y + lift, p.z - d.x * half * s);
    uv.push(0, len / 16, 1, len / 16);
    if (i) { const k = i * 2; idx.push(k - 2, k, k - 1, k - 1, k, k + 1); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  const m = new THREE.Mesh(g, mat); m.receiveShadow = true;
  return m;
}
const roadNormal = (assets, dirt) => {
  if (!assets) return null;
  const t = assets.tex('asphalt_n'); t.repeat.set(2, 4); return t;
};
const roadMat = (map, dirt, normalMap = null) => lit({ map, normalMap, roughness: dirt ? 0.96 : 0.82, metalness: 0, side: THREE.DoubleSide }, shader => {
  Object.assign(shader.uniforms, { uNoise: U.noiseTex, uWet: U.wet, uSnow: U.snow });
  shader.vertexShader = 'varying vec3 vW;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vW = (modelMatrix * vec4(position,1.0)).xyz;');
  shader.fragmentShader = 'uniform sampler2D uNoise; uniform float uWet, uSnow; varying vec3 vW;\n' + shader.fragmentShader
    .replace('#include <map_fragment>', `#include <map_fragment>
      float puddle = smoothstep(0.52, 0.66, texture2D(uNoise, vW.xz * 0.023).r) * uWet;
      diffuseColor.rgb *= 0.82 + 0.36 * texture2D(uNoise, vW.xz * 0.009).r;
      diffuseColor.rgb *= 1.0 - uWet * 0.4 - puddle * 0.25;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.7,0.74,0.8), uSnow * smoothstep(0.25, 0.75, texture2D(uNoise, vW.xz * 0.06).r));`)
    .replace('#include <roughnessmap_fragment>', `float roughnessFactor = clamp(roughness + (texture2D(uNoise, vW.xz * 0.7).b - 0.5) * 0.25, 0.0, 1.0);
      roughnessFactor = mix(roughnessFactor, ${dirt ? '0.4' : '0.2'}, uWet);
      roughnessFactor = mix(roughnessFactor, 0.03, puddle);`);
});

function waterMaterial() {
  return lit({ color: 0x10383d, roughness: 0.06, metalness: 0.0, transparent: true, opacity: 0.88, envMapIntensity: 1.6 }, shader => {
    Object.assign(shader.uniforms, { uNoise: U.noiseTex, uTime: U.time, uWind: U.wind, uWet: U.wet });
    shader.vertexShader = 'varying vec3 vW;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vW = (modelMatrix * vec4(position,1.0)).xyz;');
    shader.fragmentShader = 'uniform sampler2D uNoise; uniform float uTime, uWind, uWet; varying vec3 vW;\n' + shader.fragmentShader.replace('#include <normal_fragment_maps>', `
      vec2 p = vW.xz; float e = 0.4;
      #define H(q) (texture2D(uNoise, (q) * 0.045 + uTime * vec2(0.012, 0.007)).r + 0.6 * texture2D(uNoise, (q) * 0.13 - uTime * vec2(0.018, 0.021)).g)
      float h0 = H(p), amp = 0.25 + uWind * 0.5 + uWet * 0.6;
      normal = normalize(normal - (viewMatrix * vec4((H(p + vec2(e,0.0)) - h0) * amp, 0.0, (H(p + vec2(0.0,e)) - h0) * amp, 0.0)).xyz);`);
  });
}

function buildings(group, colliders, assets) {
  const wood = lit({ color: 0x7a5236, roughness: 0.85 }), stone = lit({ color: 0x8d877d, roughness: 0.92, flatShading: true });
  const roof = lit({ color: T.HIMALAYA ? 0x7a2318 : 0x8f3d2c, roughness: 0.75 }), plaster = lit({ color: 0xe6dcc6, roughness: 0.9 });
  const metal = lit({ color: 0xb8bcc2, roughness: 0.35, metalness: 0.9 }), dark = lit({ color: 0x24262b, roughness: 0.6 });
  const glow = new THREE.MeshStandardMaterial({ color: 0x20140a, emissive: 0xffb45c, emissiveIntensity: 0 });
  const textured = new Map();
  if (assets) {
    const skin = (mat, name, tint) => { mat.map = assets.tex(name + '_c'); mat.normalMap = assets.tex(name + '_n'); mat.color.set(tint); mat.needsUpdate = true; textured.set(mat, name === 'stone' ? 0.45 : 0.55); };
    skin(wood, 'wood', 0xd8c4ae); skin(stone, 'stone', 0xd5d0c8); skin(roof, 'metal', T.HIMALAYA ? 0xa8564a : 0xc06a55); skin(plaster, 'stone', 0xfff1d8);
    stone.flatShading = false; plaster.normalScale.set(0.3, 0.3);
  }
  const add = (mat, geo, x, y, z, ry = 0, parent = group) => {
    if (textured.has(mat)) boxUV(geo, textured.get(mat));
    const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.y = ry;
    m.castShadow = m.receiveShadow = true; parent.add(m); return m;
  };
  const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  const gable = (w, h, d) => {
    const s = new THREE.Shape([new THREE.Vector2(-w / 2 - 0.5, 0), new THREE.Vector2(w / 2 + 0.5, 0), new THREE.Vector2(0, h)]);
    return new THREE.ExtrudeGeometry(s, { depth: d + 0.8, bevelEnabled: false }).translate(0, 0, -(d + 0.8) / 2);
  };
  const house = (x, z, ry, w = 7, d = 8, walls = plaster, ruined = false) => {
    const h = new THREE.Group(); h.position.set(x, T.height(x, z), z); h.rotation.y = ry; group.add(h);
    add(stone, box(w + 0.4, 1.4, d + 0.4), 0, 0, 0, 0, h);
    add(walls, box(w, ruined ? 2 : 3.4, d), 0, ruined ? 1.4 : 2.2, 0, 0, h);
    if (!ruined) {
      add(roof, gable(w, 2.8, d), 0, 3.9, 0, 0, h);
      add(stone, box(0.8, 2.4, 0.8), w * 0.25, 5.6, -d * 0.2, 0, h);
      for (const sx of [-1, 1]) for (const zz of [-2, 2]) add(glow, box(0.1, 1.1, 1.2), sx * (w / 2 + 0.02), 2.3, zz, 0, h);
      add(wood, box(1.3, 2.3, 0.15), 0, 1.7, d / 2 + 0.05, 0, h);
    } else {
      for (const [px, pz, ph] of [[-w / 2, -d / 2, 3], [w / 2, -d / 2, 1.8], [-w / 2, d / 2, 2.2]]) add(stone, box(0.9, ph, 0.9), px, 2 + ph / 2, pz, 0.3, h);
    }
    colliders.push({ x, z, r: Math.min(w, d) * 0.55 });
  };
  const village = [[-70, 240, 1.7], [-52, 252, 1.2], [-28, 250, 3.0], [-4, 246, 3.4], [20, 238, 3.7], [-48, 190, 0.2]];
  village.forEach(([x, z, a], i) => house(x, z, a, 6 + (i % 3), 7 + (i % 2) * 2, i % 2 ? wood : plaster));
  house(-118, -478, 0.6, 8, 10, stone, true);

  // Fuel stop
  const fy = T.height(264, -18);
  add(dark, box(12, 0.25, 9), 264, fy + 0.1, -18);
  add(roof, box(11, 0.45, 8), 264, fy + 4.4, -18);
  for (const dx of [-4.6, 4.6]) add(metal, new THREE.CylinderGeometry(0.18, 0.18, 4.3, 10), 264 + dx, fy + 2.2, -18);
  for (const dz of [-1.8, 1.8]) { add(plaster, box(0.8, 1.8, 0.6), 264, fy + 1.1, -18 + dz); colliders.push({ x: 264, z: -18 + dz, r: 0.6 }); }
  add(glow, box(8, 0.1, 5), 264, fy + 4.15, -18);
  house(280, -18, -Math.PI / 2, 6, 7);

  if (assets) for (const [x, z, a] of [[256, -12, 0], [272, -12, Math.PI], [-62, 243, 1.5], [-16, 241, 1.8], [10, 232, 2.1]]) {
    for (const p of assets.models.streetLamp) add(p.mat, p.geo, x, T.height(x, z), z, a);
    colliders.push({ x, z, r: 0.2 });
  }
  // Benches and viewpoint rails
  for (const [x, z, a] of [[404, -44, 1.9], [-425, -228, 0.8], [46, -381, 3.1], [-10, 184, 3.14]]) {
    const y = T.height(x, z);
    add(wood, box(2.4, 0.15, 0.6), x, y + 0.55, z, a); add(wood, box(2.4, 0.5, 0.1), x - Math.sin(a) * 0.32, y + 0.95, z - Math.cos(a) * 0.32, a);
    add(dark, box(2.2, 0.5, 0.15), x, y + 0.27, z, a);
  }
  // Signposts
  for (const p of T.places) {
    const x = p.x + 7, z = p.z + 7, y = T.height(x, z);
    if (T.nearRoad(x, z).d < 7) continue;
    add(wood, new THREE.CylinderGeometry(0.1, 0.12, 2.2, 6), x, y + 1.1, z); add(wood, box(1.7, 0.55, 0.12), x, y + 2, z, 0.7);
  }
  // Bridge rails and piers, wherever the deck is well above the ground
  T.road.forEach((p, i) => {
    const q = T.road[(i + 1) % T.road.length];
    if (p.y - T.height(p.x, p.z) < 1.5) return;
    const a = Math.atan2(q.x - p.x, q.z - p.z), len = Math.hypot(q.x - p.x, q.z - p.z) + 0.2;
    add(stone, box(T.ROAD_HALF * 2 + 0.8, 0.6, len), p.x, p.y - 0.37, p.z, a);
    for (const s of [-1, 1]) {
      const x = p.x + Math.cos(a) * s * (T.ROAD_HALF + 0.3), z = p.z - Math.sin(a) * s * (T.ROAD_HALF + 0.3);
      add(wood, box(0.2, 0.18, len), x, p.y + 1, z, a); add(wood, box(0.22, 1, 0.22), x, p.y + 0.5, z, a);
      colliders.push({ x, z, r: 0.35 });
    }
    if (i % 3 === 0) add(stone, box(1.4, p.y + 3, 1.4), p.x, (p.y - 3) / 2, p.z, a);
  });

  // Guard posts above drops
  const posts = [];
  T.road.forEach((p, i) => {
    if (i % 2) return;
    const q = T.road[(i + 1) % T.road.length], a = Math.atan2(q.x - p.x, q.z - p.z);
    for (const s of [-1, 1]) {
      const x = p.x + Math.cos(a) * s * 6.6, z = p.z - Math.sin(a) * s * 6.6;
      if (p.y - T.height(p.x + Math.cos(a) * s * 24, p.z - Math.sin(a) * s * 24) > 4) posts.push({ x, z });
    }
  });
  const im = new THREE.InstancedMesh(box(0.18, 1, 0.18).translate(0, 0.5, 0), plaster, posts.length), m = new THREE.Matrix4();
  posts.forEach((p, i) => { im.setMatrixAt(i, m.makeTranslation(p.x, T.height(p.x, p.z), p.z)); colliders.push({ ...p, r: 0.25 }); });
  im.castShadow = true; group.add(im);
  // Prayer flags over the road, and a summit board
  const flagColors = [0x2456c8, 0xf2f2f2, 0xd0252b, 0x1f9a4a, 0xf2c318];
  const flagMats = flagColors.map(c => lit({ color: c, roughness: 0.85, side: THREE.DoubleSide }, windPatch(0.02)));
  const flagString = (a, b) => {
    const n = Math.floor(a.distanceTo(b) / 0.55), pts = [];
    for (let i = 0; i <= n; i++) pts.push(a.clone().lerp(b, i / n).setY(a.y + (b.y - a.y) * i / n - Math.sin(Math.PI * i / n) * 0.9));
    add(dark, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, 0.015, 4), 0, 0, 0);
    const yaw = Math.atan2(b.x - a.x, b.z - a.z) - Math.PI / 2;
    pts.forEach((p, i) => { if (i && i < n) add(flagMats[i % 5], new THREE.PlaneGeometry(0.4, 0.34), p.x, p.y - 0.19, p.z, yaw).castShadow = false; });
  };
  const near = (x, z) => T.road.reduce((best, p, i) => Math.hypot(p.x - x, p.z - z) < Math.hypot(T.road[best].x - x, T.road[best].z - z) ? i : best, 0);
  const across = (i, height) => {
    const p = T.road[i], q = T.road[(i + 1) % T.road.length], a = Math.atan2(q.x - p.x, q.z - p.z);
    const ends = [-1, 1].map(s => {
      const x = p.x + Math.cos(a) * s * 7.2, z = p.z - Math.sin(a) * s * 7.2, y = T.height(x, z);
      add(wood, new THREE.CylinderGeometry(0.09, 0.12, p.y + height - y, 8), x, (p.y + height + y) / 2, z); colliders.push({ x, z, r: 0.2 });
      return new THREE.Vector3(x, p.y + height, z);
    });
    flagString(...ends);
  };
  if (T.HIMALAYA) {
    const top = near(40, -390);
    for (const [o, h] of [[-9, 5.2], [-4, 6.4], [5, 5.8], [11, 5]]) across((top + o + T.road.length) % T.road.length, h);
    for (const [x, z] of [[262, -20], [-30, 215]]) across(near(x, z), 5);
    const i = (top + 2) % T.road.length, p = T.road[i], q = T.road[(i + 1) % T.road.length], a = Math.atan2(q.x - p.x, q.z - p.z);
    const sx = p.x - Math.cos(a) * 7.5, sz = p.z + Math.sin(a) * 7.5, sy = Math.max(T.height(sx, sz), p.y - 1);
    const sign = canvasTexture(1024, 512, g => {
      g.fillStyle = '#f2c114'; g.fillRect(0, 0, 1024, 512); g.strokeStyle = '#141414'; g.lineWidth = 18; g.strokeRect(20, 20, 984, 472);
      g.fillStyle = '#141414'; g.textAlign = 'center'; g.font = '800 98px sans-serif'; g.fillText('KHARDUNG LA TOP', 512, 180);
      g.font = '700 92px sans-serif'; g.fillText('5359 m', 512, 305); g.font = '600 42px sans-serif'; g.fillText('ONE OF THE HIGHEST MOTORABLE PASSES', 512, 420);
    });
    const board = lit({ map: sign, roughness: 0.6 });
    add(board, new THREE.PlaneGeometry(5, 2.5), sx, sy + 3.3, sz, a + Math.PI); add(dark, new THREE.PlaneGeometry(5, 2.5), sx, sy + 3.3, sz + 0.001, a);
    for (const s of [-1.9, 1.9]) add(dark, box(0.16, 3.4, 0.16), sx + Math.cos(a) * s, sy + 1.3, sz - Math.sin(a) * s);
    colliders.push({ x: sx, z: sz, r: 2 });
  }
  return { glow };
}

function waterfall(group, assets) {
  const uni = { uTime: U.time, uNoise: U.noiseTex, uLight: { value: 1 } };
  const mat = new THREE.ShaderMaterial({
    uniforms: uni, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `uniform float uTime, uLight; uniform sampler2D uNoise; varying vec2 vUv;
      void main(){ float a = texture2D(uNoise, vec2(vUv.x * 2.0, vUv.y * 0.7 + uTime * 0.55)).g;
        float b = texture2D(uNoise, vec2(vUv.x * 5.0, vUv.y * 1.6 + uTime * 0.9)).g;
        float f = smoothstep(0.35, 0.75, a * 0.6 + b * 0.4), edge = smoothstep(0.0, 0.2, vUv.x) * smoothstep(1.0, 0.8, vUv.x);
        gl_FragColor = vec4(vec3(0.62,0.74,0.82) * uLight + f * 0.3 * uLight, (0.3 + 0.65 * f) * edge); }`,
  });
  const { x, z } = T.FALLS, top = 30, dir = new V(0.82, 0, 0.57).normalize();
  const cliff = lit({ color: 0x5b5550, roughness: 0.95, flatShading: true });
  if (assets) fallsRocks(group, assets, x, z, dir);
  else for (let i = 0; i < 16; i++) {
    const r = T.rng(i + 40), side = (i % 8) - 3.5;
    const m = new THREE.Mesh(jitter(new THREE.IcosahedronGeometry(6, 1), 4, i + 2), cliff);
    m.position.set(x - dir.x * (6 + r() * 4) + dir.z * side * 3.4, Math.max(T.height(x, z), 0) + (i < 8 ? 5 : 17) + r() * 5, z - dir.z * (6 + r() * 4) - dir.x * side * 3.4);
    m.scale.y = 1.6; m.castShadow = m.receiveShadow = true; group.add(m);
  }
  const fall = new THREE.Mesh(new THREE.PlaneGeometry(8, top, 1, 8), mat);
  const p = fall.geometry.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, ((0.5 - p.getY(i) / top) ** 2) * 4);
  fall.position.set(x + dir.x * 1.5, top / 2 - 1, z + dir.z * 1.5); fall.rotation.y = Math.atan2(dir.x, dir.z);
  group.add(fall);
  return uni;
}

// The original built-in shapes, used only when the downloaded assets are unavailable.
function simpleNature(group, data, colliders) {
  // Trees in 200 m tiles: detailed up close, simple cones far away.
  const foliage = lit({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide }, windPatch(0.035));
  const geos = { pine: pine(), leafy: leafy(), far: farTree() };
  const tiles = new Map();
  for (const t of data.trees) {
    const k = `${Math.floor(t.x / 200)},${Math.floor(t.z / 200)}`;
    if (!tiles.has(k)) tiles.set(k, []);
    tiles.get(k).push(t);
    colliders.push({ x: t.x, z: t.z, r: 0.35 * t.s });
  }
  const dummy = new THREE.Object3D(), color = new THREE.Color();
  const instanced = (geo, mat, list, shadow, sink = 0) => {
    const im = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((t, i) => {
      dummy.position.set(t.x, t.y - sink, t.z); dummy.rotation.set(0, t.a, 0); dummy.scale.setScalar(t.s); dummy.updateMatrix();
      im.setMatrixAt(i, dummy.matrix);
      im.setColorAt(i, color.setHSL(0.25, 0.25, 0.72 + (t.tint ?? 0.5) * 0.28));
    });
    im.castShadow = shadow; im.receiveShadow = true; im.computeBoundingSphere(); group.add(im);
    return im;
  };
  const treeTiles = [...tiles.values()].map(list => {
    const cx = list.reduce((s, t) => s + t.x, 0) / list.length, cz = list.reduce((s, t) => s + t.z, 0) / list.length;
    const near = ['pine', 'leafy'].map(kind => {
      const sub = list.filter(t => (kind === 'leafy') === t.leafy);
      return sub.length ? instanced(geos[kind], foliage, sub, true, 0.2) : null;
    }).filter(Boolean);
    return { x: cx, z: cz, near, far: instanced(geos.far, foliage, list, false, 0.2) };
  });
  const rockMat = lit({ color: 0x77706a, roughness: 0.93, flatShading: true });
  instanced(jitter(new THREE.DodecahedronGeometry(1, 1), 0.5, 7), rockMat, data.rocks, true, 0.25).instanceColor = null;
  for (const r of data.rocks) if (r.s > 1) colliders.push({ x: r.x, z: r.z, r: r.s * 0.75 });

  const petals = mergeGeometries([0, 1, 2, 3, 4].map(i => new THREE.IcosahedronGeometry(0.09, 0).translate(Math.cos(i * 2.4) * 0.3, 0.32 + (i % 3) * 0.06, Math.sin(i * 2.4) * 0.3)));
  const flowerIm = instanced(petals, lit({ roughness: 0.8 }, windPatch(0.25)), data.flowers, false);
  const hues = [0xffd966, 0xf28ca8, 0xffffff, 0x9f8cf0];
  data.flowers.forEach((f, i) => flowerIm.setColorAt(i, color.set(hues[(f.tint * 4) | 0])));

  // Grass tufts follow the camera.
  const blade = [];
  for (let i = 0; i < 7; i++) {
    const g = new THREE.ConeGeometry(0.035, 0.55, 3, 1, true).translate(0, 0.27, 0);
    g.rotateZ((i - 3) * 0.13).rotateY(i * 2.2).translate(Math.cos(i * 2.4) * 0.16, 0, Math.sin(i * 2.4) * 0.16); blade.push(g);
  }
  const stones = () => mergeGeometries([0, 1, 2, 3, 4].map(i => jitter(new THREE.DodecahedronGeometry(0.05 + (i % 3) * 0.03, 0), 0.05, i + 9).translate(Math.cos(i * 2.4) * 0.38, 0.02, Math.sin(i * 2.4) * 0.38)));
  const grass = T.HIMALAYA
    ? new THREE.InstancedMesh(stones(), lit({ color: 0x8d7658, roughness: 0.95, flatShading: true }), 14000)
    : new THREE.InstancedMesh(mergeGeometries(blade), lit({ color: 0x6d8a2c, roughness: 1, side: THREE.DoubleSide }, windPatch(0.5)), 14000);
  grass.frustumCulled = false; grass.receiveShadow = true; group.add(grass);
  const gAt = new V(1e9, 0, 1e9);
  let density = 1;
  const scatter = c => {
    gAt.copy(c);
    const R = 55, step = 1.05 / Math.sqrt(Math.max(0.05, density));
    let n = 0;
    for (let x = Math.floor((c.x - R) / step); x <= (c.x + R) / step && density > 0; x++)
      for (let z = Math.floor((c.z - R) / step); z <= (c.z + R) / step; z++) {
        const r = T.rng((x * 73856093) ^ (z * 19349663)), px = (x + r()) * step, pz = (z + r()) * step;
        if (n >= 14000 || (px - c.x) ** 2 + (pz - c.z) ** 2 > R * R) continue;
        const y = T.height(px, pz);
        if (y < 1.7 || y > T.SNOWLINE - (T.HIMALAYA ? -30 : 10) || T.nearRoad(px, pz).d < (T.HIMALAYA ? 1.5 : 5.6) || T.nearTrail(px, pz).d < 2.8 || T.noise(px * 0.05, pz * 0.05) < 0.35) continue;
        dummy.position.set(px, y - 0.03, pz); dummy.rotation.set(0, r() * 6.28, 0); dummy.scale.setScalar(0.6 + r() * 0.9); dummy.updateMatrix();
        grass.setMatrixAt(n++, dummy.matrix);
      }
    grass.count = n; grass.instanceMatrix.needsUpdate = true;
  };

  return {
    setDetail(d) { density = d; gAt.x = 1e9; },
    update(cam, view) {
      if (Math.hypot(cam.x - gAt.x, cam.z - gAt.z) > 9) scatter(cam);
      for (const tile of treeTiles) {
        const near = Math.hypot(cam.x - tile.x, cam.z - tile.z) < 300 * view;
        for (const m of tile.near) m.visible = near;
        tile.far.visible = !near;
      }
    },
  };
}

export function buildScenery(scene, assets = null) {
  const group = new THREE.Group(); scene.add(group);
  const data = T.layout(), colliders = [];
  const chunks = terrainMesh(group, assets);

  group.add(ribbon(T.road, T.ROAD_HALF, true, 0.02, roadMat(roadTexture(false, assets), T.HIMALAYA, roadNormal(assets))));
  const dirtMat = roadMat(roadTexture(true, assets), true, roadNormal(assets));
  for (const t of T.trails) group.add(ribbon(t.filter(p => T.nearRoad(p.x, p.z).d > T.ROAD_HALF + 1.5), T.TRAIL_HALF, false, 0.04, dirtMat));

  const water = waterMaterial();
  if (T.HIMALAYA) water.color.set(0x1a7a80);
  const lake = new THREE.Mesh(new THREE.CircleGeometry(T.LAKE.r + 50, 72).rotateX(-Math.PI / 2), water);
  lake.position.set(T.LAKE.x, T.WATER, T.LAKE.z); lake.receiveShadow = true; group.add(lake);
  group.add(ribbon(T.river.map(p => ({ x: p.x, z: p.z, y: -0.02 })), 9, false, 0, water));

  const simple = assets ? null : simpleNature(group, data, colliders);
  const nature = assets ? createNature(group, assets, data, colliders) : null;
  let view = 1;

  const lamps = buildings(group, colliders, assets);
  const fallUniforms = waterfall(group, assets);
  const rest = createRestStops(group, colliders, assets);
  colliders.push({ x: T.FALLS.x - 8, z: T.FALLS.z - 6, r: 12 });

  // Spatial hash for collision queries
  const hash = new Map();
  for (const c of colliders) {
    const k = Math.floor(c.x / 16) * 4096 + Math.floor(c.z / 16);
    if (!hash.has(k)) hash.set(k, []);
    hash.get(k).push(c);
  }
  return {
    fallUniforms, rest, nature,
    collidersNear(x, z) {
      const out = [], gx = Math.floor(x / 16), gz = Math.floor(z / 16);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) out.push(...(hash.get((gx + i) * 4096 + gz + j) || []));
      return out;
    },
    setDetail(d, v) { view = v; groundDetail.value = d > 0.3 ? 1 : 0; nature?.setDetail(d, v); simple?.setDetail(d); },
    update(cam, t, night) {
      for (const c of chunks) { const near = Math.hypot(cam.x - c.x, cam.z - c.z) < 300 * view; c.near.visible = near; c.far.visible = !near; }
      nature?.update(cam); simple?.update(cam, view);
      lamps.glow.emissiveIntensity = night * 2.4;
      rest.update(cam, t, night);
    },
  };
}

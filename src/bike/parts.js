import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);

export function tube(a, b, r, r2 = r, seg = 12) {
  const d = b.clone().sub(a), g = new THREE.CylinderGeometry(r2, r, d.length(), seg);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, d.clone().normalize()));
  return g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
}
export const pipe = (pts, r, seg = 40) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), seg, r, 10, false);
export const box = (w, h, d, r = Math.min(w, h, d) * 0.25) => new RoundedBoxGeometry(w, h, d, 2, r);
export const cylX = (r, len, seg = 24) => new THREE.CylinderGeometry(r, r, len, seg).rotateZ(Math.PI / 2);
export const ball = (r, w = 16, h = 12) => new THREE.SphereGeometry(r, w, h);
export const at = (g, x, y, z, rx = 0, ry = 0, rz = 0) => {
  if (rx) g.rotateX(rx); if (ry) g.rotateY(ry); if (rz) g.rotateZ(rz);
  return g.translate(x, y, z);
};

// Smooth bodywork: a side silhouette [forward, up] extruded across the bike with rounded, tapered edges.
export function shell(pts, width, bevel = 0.05, taper = 0.4) {
  const s = new THREE.Shape(); s.moveTo(pts[0][0], pts[0][1]);
  s.splineThru(pts.slice(1).map(p => new THREE.Vector2(p[0], p[1]))); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: width, bevelThickness: bevel, bevelSize: bevel * 0.7, bevelSegments: 5, curveSegments: 24 });
  g.translate(0, 0, -width / 2).rotateY(-Math.PI / 2);
  g.computeBoundingBox();
  const p = g.attributes.position, { min, max } = g.boundingBox;
  for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) * (1 - taper + taper * Math.sin(Math.PI * (0.12 + 0.76 * (p.getZ(i) - min.z) / (max.z - min.z)))));
  g.computeVertexNormals();
  return g;
}

// Collects static geometry and merges it per material, so a detailed bike stays a few dozen draw calls.
export function batch(materials) {
  const lists = new Map();
  return {
    add(mat, geo, detail = false) {
      const key = mat + (detail ? '|d' : '');
      if (!lists.has(key)) lists.set(key, []);
      lists.get(key).push(geo.index ? geo.toNonIndexed() : geo);
      return this;
    },
    into(parent) {
      for (const [key, list] of lists) {
        const [mat, d] = key.split('|');
        const m = new THREE.Mesh(mergeGeometries(list), materials[mat]);
        m.castShadow = !d && mat !== 'glass'; m.receiveShadow = true; m.userData.detail = !!d;
        parent.add(m);
        list.forEach(g => g.dispose());
      }
      lists.clear();
    },
  };
}

// Surface of revolution along a unit-length bone, radius given at even steps.
export function limbGeo(radii, seg = 14, flat = 1) {
  const g = new THREE.LatheGeometry(radii.map((r, i) => new THREE.Vector2(r, i / (radii.length - 1))), seg);
  if (flat !== 1) g.scale(1, 1, flat);
  return g;
}
// Elliptical cross-sections [y, halfWidth, halfDepth, forwardOffset] joined into a smooth body.
export function loft(sections, seg = 24) {
  const pos = [], uv = [], idx = [];
  sections.forEach(([y, rx, rz, z = 0], j) => {
    for (let i = 0; i <= seg; i++) {
      const a = i / seg * Math.PI * 2;
      pos.push(Math.sin(a) * rx, y, Math.cos(a) * rz + z); uv.push(i / seg, j / (sections.length - 1));
      if (i && j) { const k = j * (seg + 1) + i; idx.push(k - seg - 2, k - seg - 1, k, k - seg - 2, k, k - 1); }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

export function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

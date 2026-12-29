// Pure data (no three.js), so physics can be tested in Node.
import { MAP } from './mapid.js';
export const HIMALAYA = MAP === 'himalaya';
export const HALF = 800, CELL = 4, N = HALF * 2 / CELL + 1;
export const ROAD_HALF = 5, TRAIL_HALF = 2.4, WATER = 0, SNOWLINE = HIMALAYA ? 52 : 92;

export const rng = seed => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const hash = (x, z) => { let h = Math.imul(x, 374761393) ^ Math.imul(z, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
export const smooth = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
export function noise(x, z) {
  const xi = Math.floor(x), zi = Math.floor(z), fx = x - xi, fz = z - zi;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  return lerp(lerp(hash(xi, zi), hash(xi + 1, zi), u), lerp(hash(xi, zi + 1), hash(xi + 1, zi + 1), u), v);
}
const fbm = (x, z, o = 4) => { let s = 0, a = 0.5; for (let i = 0; i < o; i++) { s += noise(x, z) * a; a *= 0.5; const t = x; x = x * 1.62 + z * 1.17; z = z * 1.62 - t * 1.17; } return s; };
const ridged = (x, z) => { let s = 0, a = 0.55; for (let i = 0; i < 5; i++) { const n = 1 - Math.abs(noise(x, z) * 2 - 1); s += n * n * a; a *= 0.48; x = x * 2.03 + 7.1; z = z * 2.03 + 3.3; } return s; };

export const LAKE = { x: -20, z: 40, r: 120 };
export const FALLS = { x: -455, z: -250 };

function base(x, z) {
  const r = Math.hypot(x, z);
  let h = 5 + (fbm(x * 0.008, z * 0.008) - 0.45) * 26;
  h += HIMALAYA
    ? smooth(-40, -390, z) * 66 + ridged(x * 0.011, z * 0.011) * 9   // long climb to the pass
    : smooth(150, 420, -z + x * 0.25) * 48;                          // northern pass
  h += smooth(HIMALAYA ? 520 : 430, HIMALAYA ? 780 : 720, r + fbm(x * 0.004, z * 0.004) * 160 - 80) * (60 + ridged(x * 0.0055, z * 0.0055) * 230);
  const d = Math.hypot(x - LAKE.x, (z - LAKE.z) * 1.25) + (noise(x * 0.03, z * 0.03) - 0.5) * 28;
  h = lerp(h, -9, smooth(LAKE.r + 45, LAKE.r - 35, d));
  return h;
}

function spline(pts, closed, step) {
  const out = [], n = pts.length, at = i => closed ? pts[(i + n) % n] : pts[Math.min(n - 1, Math.max(0, i))];
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    const k = Math.max(2, Math.round(Math.hypot(c[0] - b[0], c[1] - b[1]) / step));
    for (let j = 0; j < k; j++) {
      const t = j / k, t2 = t * t, t3 = t2 * t;
      const f = m => 0.5 * (2 * b[m] + (c[m] - a[m]) * t + (2 * a[m] - 5 * b[m] + 4 * c[m] - d[m]) * t2 + (3 * b[m] - a[m] - 3 * c[m] + d[m]) * t3);
      out.push({ x: f(0), z: f(1), y: 0 });
    }
  }
  return out;
}
function profileHeights(path, closed, window, maxGrade) {
  const raw = path.map(p => Math.max(2.6, base(p.x, p.z)));
  let h = raw;
  for (let pass = 0; pass < 3; pass++) {
    h = h.map((_, i) => {
      let s = 0, c = 0;
      for (let k = -window; k <= window; k++) {
        const j = closed ? (i + k + h.length) % h.length : Math.min(h.length - 1, Math.max(0, i + k));
        s += h[j]; c++;
      }
      return s / c;
    });
  }
  // Ease anything steeper than a rideable gradient by cutting the crest and filling the dip.
  const n = h.length, segs = closed ? n : n - 1;
  for (let pass = 0; pass < 600; pass++) {
    let changed = false;
    for (let k = 0; k < segs; k++) {
      const i = pass % 2 ? segs - 1 - k : k, j = (i + 1) % n;
      const max = maxGrade * Math.hypot(path[j].x - path[i].x, path[j].z - path[i].z), d = h[j] - h[i];
      if (Math.abs(d) > max + 0.005) { const fix = (Math.abs(d) - max) / 2 * Math.sign(d); h[i] += fix; h[j] -= fix; changed = true; }
    }
    if (!changed) break;
  }
  // Round off the corners that leaves, so crests do not launch the bike.
  const at = i => h[closed ? (i + n) % n : Math.min(n - 1, Math.max(0, i))];
  for (let pass = 0; pass < 4; pass++) h = h.map((_, i) => (at(i - 3) + at(i - 2) + at(i - 1) + at(i) + at(i + 1) + at(i + 2) + at(i + 3)) / 7);
  path.forEach((p, i) => { p.y = Math.max(2.6, h[i]); });
  return path;
}

const ROUTE = HIMALAYA ? [
  [-30, 215], [130, 190], [245, 90], [215, -40], [315, -110], [330, -200], [200, -205], [130, -250], [240, -300], [330, -350],
  [250, -430], [140, -400], [40, -390], [-90, -445], [-240, -400], [-300, -290], [-170, -270], [-140, -200], [-270, -130], [-330, -90], [-300, 70], [-200, 175],
] : [
  [-30, 215], [130, 190], [245, 90], [215, -40], [310, -130], [390, -250], [280, -330], [330, -420],
  [180, -470], [40, -390], [-90, -445], [-240, -400], [-300, -290], [-230, -190], [-330, -90], [-300, 70], [-200, 175],
];
export const road = profileHeights(spline(ROUTE, true, 4), true, 7, 0.2);

const start = road.reduce((a, p) => Math.hypot(p.x - 245, p.z - 90) < Math.hypot(a.x - 245, a.z - 90) ? p : a);
export const trails = [
  [[start.x, start.z], [320, 130], [395, 120], [430, 40], [400, -40]],   // Eagle Rock viewpoint
  [[-300, -290], [-370, -270], [-420, -225], [-432, -236]],              // hidden falls
  [[-200, 175], [-150, 205], [-125, 190], [-106, 174]],                   // lakeside camp
].map(p => profileHeights(spline(p, false, 4), false, 3, 0.3));
// Trail starts meet the road at road height.
for (const t of trails) {
  const s = t[0]; let best = road[0];
  for (const p of road) if (Math.hypot(p.x - s.x, p.z - s.z) < Math.hypot(best.x - s.x, best.z - s.z)) best = p;
  for (let i = 0; i < Math.min(8, t.length); i++) t[i].y = lerp(best.y, t[i].y, i / 8);
}

export const river = spline([[FALLS.x, FALLS.z], [-390, -205], [-320, -150], [-255, -80], [-190, -30], [-105, 20]], false, 6);
// Spatial index of line segments for fast nearest-point queries.
function index(paths, closed, reach) {
  const map = new Map(), S = 32;
  for (const path of paths) {
    for (let i = 0; i < path.length - (closed ? 0 : 1); i++) {
      const a = path[i], b = path[(i + 1) % path.length];
      for (let gx = Math.floor((Math.min(a.x, b.x) - reach) / S); gx <= Math.floor((Math.max(a.x, b.x) + reach) / S); gx++)
        for (let gz = Math.floor((Math.min(a.z, b.z) - reach) / S); gz <= Math.floor((Math.max(a.z, b.z) + reach) / S); gz++) {
          const k = gx * 4096 + gz;
          if (!map.has(k)) map.set(k, []);
          map.get(k).push(a, b);
        }
    }
  }
  return (x, z) => {
    const list = map.get(Math.floor(x / S) * 4096 + Math.floor(z / S));
    let d = Infinity, y = 0;
    if (list) for (let i = 0; i < list.length; i += 2) {
      const a = list[i], b = list[i + 1], dx = b.x - a.x, dz = b.z - a.z;
      const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
      const e = Math.hypot(x - a.x - dx * t, z - a.z - dz * t);
      if (e < d) { d = e; y = a.y + (b.y - a.y) * t; }
    }
    return { d, y };
  };
}
export const nearRoad = index([road], true, 30);
export const nearTrail = index(trails, false, 14);
export const nearRiver = index([river], false, 22);

// Rest stops: levelled pads beside the road. face = yaw that looks back toward the road.
export const PAD = 13;
export const sites = (HIMALAYA ? [
  ['dhaba', 'tea', 'Pass View Dhaba', 245, 90], ['post', 'store', 'Khardung Trading Post', -70, -430], ['wheels', 'garage', 'High Road Puncture Shop', -5, 218],
  ['lakecamp', 'camp-lake', 'Turquoise Lake Camp', -106, 174], ['cliffcamp', 'camp-view', 'Ledge Camp', -240, -400], ['valleycamp', 'camp-forest', 'Valley Camp', -300, 70],
] : [
  ['tea', 'tea', 'Marta’s Tea Stall', 130, 190], ['post', 'store', 'Summit Trading Post', 0, -405], ['wheels', 'garage', 'Halfway Workshop', 310, -130],
  ['lakecamp', 'camp-lake', 'Lakeside Camp', -106, 174], ['viewcamp', 'camp-view', 'Ridge Lookout Camp', -240, -400], ['forestcamp', 'camp-forest', 'Pinewood Camp', -330, -90],
]).map(([id, style, name, ax, az]) => {
  let i = 0;
  road.forEach((p, k) => { if (Math.hypot(p.x - ax, p.z - az) < Math.hypot(road[i].x - ax, road[i].z - az)) i = k; });
  // the lake camp sits on the shore at the end of its own trail, not beside the road
  if (style === 'camp-lake') {
    const x = ax - 9, z = az + 6;
    return { id, style, name, x, z, y: Math.max(1.8, base(x, z)), face: Math.atan2(-150 - x, 205 - z), road: i };
  }
  // walk along the road until there is a spot clear of water, other road loops and the old buildings
  let best = null;
  for (let o = 0; o < 40; o++) {
    const k = (i + (o % 2 ? (o + 1) / 2 : -o / 2) * 3 + road.length * 2) % road.length;
    const p = road[k], q = road[(k + 1) % road.length], yaw = Math.atan2(q.x - p.x, q.z - p.z);
    for (const side of [1, -1]) {
      const dist = ROAD_HALF + PAD + 1.5, x = p.x + Math.cos(yaw) * side * dist, z = p.z - Math.sin(yaw) * side * dist;
      const ring = [0, 1, 2, 3, 4, 5, 6, 7].map(a => base(x + Math.cos(a * 0.785) * PAD, z + Math.sin(a * 0.785) * PAD));
      let cost = Math.abs(base(x, z) - p.y) + (Math.max(...ring) - Math.min(...ring)) * 0.5 + o * 0.15;
      if (Math.min(...ring) < 1) cost += 30;
      if (nearRiver(x, z).d < PAD + 12) cost += 100;
      for (let r = 0; r < road.length; r += 2) if (Math.hypot(road[r].x - x, road[r].z - z) < dist - 2) { cost += 100; break; }
      if (Math.hypot(x - 270, z + 18) < 32 || (x > -90 && x < 40 && z > 175 && z < 265) || Math.hypot(x - 40, z + 390) < 22) cost += 100;
      if (!best || cost < best.cost) best = { cost, x, z, y: p.y - 0.25, face: Math.atan2(p.x - x, p.z - z), road: k };
    }
  }
  return { id, style, name, x: best.x, z: best.z, y: best.y, face: best.face, road: best.road };
});
export const nearSite = (x, z) => { let d = Infinity, site = null; for (const s of sites) { const e = Math.hypot(x - s.x, z - s.z); if (e < d) { d = e; site = s; } } return { d, site }; };

function shape(x, z) {
  let h = base(x, z);
  const t = nearTrail(x, z);
  h = lerp(h, t.y - 0.12, smooth(TRAIL_HALF + 8, TRAIL_HALF + 1, t.d));
  const r = nearRoad(x, z);
  h = lerp(h, r.y - 0.25, smooth(ROAD_HALF + 22, ROAD_HALF + 3, r.d));
  for (const site of sites) {
    const d = Math.hypot(x - site.x, z - site.z);
    if (d < PAD + 14 && r.d > ROAD_HALF + 2) h = lerp(h, site.y, smooth(PAD + 14, PAD + 1, d));
  }
  const w = nearRiver(x, z); // carved last, so the road bridges it
  if (w.d < 18) h = Math.min(h, lerp(-2.2, h, smooth(5, 18, w.d)));
  return h;
}

let grid;
export function buildGrid() {
  if (grid) return grid;
  grid = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) grid[j * N + i] = shape(i * CELL - HALF, j * CELL - HALF);
  return grid;
}
export const at = (i, j) => buildGrid()[Math.min(N - 1, Math.max(0, j)) * N + Math.min(N - 1, Math.max(0, i))];
// Same triangle split as the rendered mesh, so wheels sit exactly on what is drawn.
export function height(x, z) {
  const gx = (x + HALF) / CELL, gz = (z + HALF) / CELL, i = Math.floor(gx), j = Math.floor(gz), u = gx - i, v = gz - j;
  return u + v <= 1
    ? at(i, j) + (at(i + 1, j) - at(i, j)) * u + (at(i, j + 1) - at(i, j)) * v
    : at(i + 1, j + 1) + (at(i, j + 1) - at(i + 1, j + 1)) * (1 - u) + (at(i + 1, j) - at(i + 1, j + 1)) * (1 - v);
}
// What the wheels touch: road or bridge deck first, then terrain.
export function ground(x, z) {
  const r = nearRoad(x, z);
  if (r.d < ROAD_HALF) return { y: Math.max(r.y, height(x, z)), surface: HIMALAYA ? 'gravel' : 'asphalt' };
  const y = height(x, z);
  if (y < WATER - 0.15) return { y, surface: 'water' };
  const t = nearTrail(x, z);
  if (t.d < TRAIL_HALF) return { y: Math.max(t.y, y), surface: 'dirt' };
  if (sites.some(s => Math.abs(x - s.x) < PAD && Math.abs(z - s.z) < PAD && Math.hypot(x - s.x, z - s.z) < PAD)) return { y, surface: 'gravel' };
  if (y > SNOWLINE) return { y, surface: 'snow' };
  if (y < 1.7 && nearRiver(x, z).d < 16) return { y, surface: 'mud' };
  if (y < 1.6) return { y, surface: 'gravel' };
  return { y, surface: HIMALAYA ? 'gravel' : 'grass' };
}

export const places = [
  { id: 'village', name: 'Lindenfall Village', x: -35, z: 236, r: 45 },
  { id: 'fuel', name: 'Halfway Fuel Stop', x: 262, z: -20, r: 30 },
  { id: 'eagle', name: 'Eagle Rock Viewpoint', x: 400, z: -40, r: 28 },
  { id: 'falls', name: 'Hidden Falls', x: -432, z: -236, r: 30 },
  { id: 'camp', name: 'Lakeside Camp', x: -106, z: 174, r: 26 },
  { id: 'ruin', name: 'Old Shepherd Ruin', x: -118, z: -478, r: 34 },
  { id: 'pass', name: 'Cloud Pass', x: 40, z: -390, r: 35 },
  { id: 'bridge', name: 'Willow Bridge', x: -0, z: 0, r: 30 },
];
if (HIMALAYA) {
  const names = { village: 'Khalsar Hamlet', fuel: 'Last Fuel Depot', eagle: 'Raven Ledge', falls: 'Glacier Melt Falls', camp: 'Riders’ Camp', ruin: 'Old Gompa', pass: 'Khardung La Top', bridge: 'Suspension Bridge' };
  for (const p of places) p.name = names[p.id];
}
// Put the bridge marker where the road really crosses the river.
const cross = road.reduce((a, p) => nearRiver(p.x, p.z).d < nearRiver(a.x, a.z).d ? p : a);
Object.assign(places.find(p => p.id === 'bridge'), { x: cross.x, z: cross.z });

export function spawnPoint(slot = 0) {
  let i = road.findIndex(p => Math.hypot(p.x + 30, p.z - 215) < 10);
  i = Math.max(0, i) + (slot >> 1) * 2;
  const a = road[i % road.length], b = road[(i + 1) % road.length];
  const yaw = Math.atan2(b.x - a.x, b.z - a.z), side = slot % 2 ? 2 : -2;
  return { x: a.x + Math.cos(yaw) * side, z: a.z - Math.sin(yaw) * side, yaw };
}

// Solid obstacles and vegetation placement. Seeded, so every client gets the same world.
export function layout() {
  const rand = rng(1907), trees = [], rocks = [], flowers = [];
  const clear = (x, z, m) => nearRoad(x, z).d > ROAD_HALF + m && nearTrail(x, z).d > TRAIL_HALF + m * 0.6 && nearRiver(x, z).d > 9
    && places.every(p => Math.hypot(x - p.x, z - p.z) > p.r * 0.75) && nearSite(x, z).d > PAD + 1 + m * 0.5;
  for (let i = 0; i < 26000 && trees.length < 7000; i++) {
    const x = rand() * 1400 - 700, z = rand() * 1400 - 700, y = height(x, z);
    if (HIMALAYA ? y > 14 || y < 1.8 || rand() > 0.05 || !clear(x, z, 4) : y < 1.8 || y > SNOWLINE + 18 || noise(x * 0.011 + 5, z * 0.011) < 0.47 || !clear(x, z, 4)) continue;
    if (Math.abs(height(x + 4, z) - y) + Math.abs(height(x, z + 4) - y) > 5.5) continue;
    const leafy = y < 26 && noise(x * 0.02, z * 0.02 + 9) > 0.58;
    trees.push({ x, y, z, s: 0.7 + rand() * 0.8, a: rand() * 6.28, leafy, tint: rand() });
  }
  for (let i = 0; i < (HIMALAYA ? 9000 : 2600) && rocks.length < (HIMALAYA ? 3200 : 900); i++) {
    const x = rand() * 1300 - 650, z = rand() * 1300 - 650, y = height(x, z);
    if (y < -1 || !clear(x, z, 3)) continue;
    rocks.push({ x, y, z, s: 0.4 + rand() ** 3 * 3.2, a: rand() * 6.28 });
  }
  for (let i = 0; i < 9000 && flowers.length < 2200; i++) {
    const x = rand() * 900 - 450, z = rand() * 900 - 450, y = height(x, z);
    if (!HIMALAYA && y > 2 && y < 40 && noise(x * 0.03, z * 0.03) > 0.63 && clear(x, z, 1)) flowers.push({ x, y, z, s: 0.6 + rand() * 0.6, a: rand() * 6.28, tint: rand() });
  }
  return { trees, rocks, flowers };
}

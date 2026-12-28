import * as T from '../world/terrain.js';

export function createMinimap(canvas, onPick) {
  const g = canvas.getContext('2d'), S = 800, back = document.createElement('canvas');
  back.width = back.height = S;
  const b = back.getContext('2d'), img = b.createImageData(S, S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const h = T.height(x * 2 - T.HALF, y * 2 - T.HALF), k = (y * S + x) * 4;
    const c = h < 0 ? [42, 92, 112] : h > T.SNOWLINE ? [205, 212, 222] : T.HIMALAYA ? [128 + h * 0.5, 100 + h * 0.5, 66 + h * 0.6] : [46 + h * 0.9, 76 + h * 0.35, 50 + h * 0.5];
    const shade = 1 + Math.max(-0.3, Math.min(0.3, (h - T.height(x * 2 - T.HALF - 4, y * 2 - T.HALF - 4)) * 0.06));
    img.data.set([c[0] * shade, c[1] * shade, c[2] * shade, 255], k);
  }
  b.putImageData(img, 0, 0);
  const line = (path, closed, color, width) => {
    b.strokeStyle = color; b.lineWidth = width; b.beginPath();
    path.forEach((p, i) => b[i ? 'lineTo' : 'moveTo']((p.x + T.HALF) / 2, (p.z + T.HALF) / 2));
    if (closed) b.closePath(); b.stroke();
  };
  line(T.road, true, '#f1e6cd', 4); T.trails.forEach(t => line(t, false, '#c59a62', 2.5));
  const W = canvas.width, RANGE = 170; // world metres from centre to edge
  let last = { x: 0, z: 0 };
  canvas.addEventListener('click', e => {
    const r = canvas.getBoundingClientRect();
    onPick(last.x + ((e.clientX - r.left) / r.width - 0.5) * 2 * RANGE, last.z + ((e.clientY - r.top) / r.height - 0.5) * 2 * RANGE);
  });
  return function draw(me, others, mark, found) {
    last = me;
    const k = W / (RANGE * 2), px = x => W / 2 + (x - me.x) * k, pz = z => W / 2 + (z - me.z) * k;
    g.clearRect(0, 0, W, W); g.save(); g.beginPath(); g.arc(W / 2, W / 2, W / 2, 0, 7); g.clip();
    g.drawImage(back, px(-T.HALF), pz(-T.HALF), T.HALF * 2 * k, T.HALF * 2 * k);
    const dot = (x, z, color, r, clampEdge) => {
      let X = px(x), Y = pz(z);
      const dx = X - W / 2, dy = Y - W / 2, d = Math.hypot(dx, dy);
      if (clampEdge && d > W / 2 - 12) { X = W / 2 + dx / d * (W / 2 - 12); Y = W / 2 + dy / d * (W / 2 - 12); }
      g.fillStyle = color; g.beginPath(); g.arc(X, Y, r, 0, 7); g.fill();
    };
    for (const p of T.places) if (found.includes(p.id)) dot(p.x, p.z, '#ffd27a', 5);
    for (const o of others) dot(o.x, o.z, o.leader ? '#ffd23c' : '#63d6ff', 8, true);
    if (mark) dot(mark.x, mark.z, '#ff5a7a', 9, true);
    g.translate(W / 2, W / 2); g.rotate(Math.PI - me.yaw);
    g.fillStyle = '#fff'; g.strokeStyle = '#111'; g.lineWidth = 2; g.beginPath(); g.moveTo(0, -13); g.lineTo(8, 10); g.lineTo(0, 5); g.lineTo(-8, 10); g.closePath(); g.fill(); g.stroke();
    g.restore();
  };
}

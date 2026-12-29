// Where the touch buttons go. Custom positions are stored as fractions of the screen, so they survive rotation.
export const BUTTONS = {
  throttle: ['▲', 'Gas'], brake: ['▼', 'Brake'], drift: ['⟲', 'Drift'], horn: ['📣', 'Horn'],
  frontBrake: ['F', 'Front'], rearBrake: ['R', 'Rear'], clutch: ['C', 'Clutch'], shiftUp: ['+', 'Gear'], shiftDown: ['−', 'Gear'], wheelie: ['⤒', 'Wheelie'],
  jump: ['⤴', 'Jump'], run: ['»', 'Run'], use: ['✋', 'Use'], foot: ['🏍', 'Ride'], wave: ['👋', 'Wave'],
};
// Default spot measured from the lower corner under the player's button thumb: [across, up].
const HOME = {
  throttle: [60, 76], brake: [154, 56], drift: [56, 170], horn: [150, 150], frontBrake: [154, 56], rearBrake: [240, 56], clutch: [240, 140], shiftUp: [52, 256], shiftDown: [130, 256], wheelie: [146, 146],
  jump: [60, 76], run: [150, 56], use: [56, 170], foot: [146, 148], wave: [236, 70],
};
const SETS = {
  drive: { simple: ['throttle', 'brake'], default: ['throttle', 'brake', 'drift'], advanced: ['throttle', 'frontBrake', 'rearBrake', 'drift', 'clutch', 'shiftUp', 'shiftDown', 'wheelie', 'horn'] },
  walk: { simple: ['jump', 'use', 'foot'], default: ['jump', 'run', 'use', 'foot'], advanced: ['jump', 'run', 'use', 'foot', 'wave'] },
};
export const ALL = { drive: ['throttle', 'brake', 'drift', 'horn', 'frontBrake', 'rearBrake', 'clutch', 'shiftUp', 'shiftDown', 'wheelie'], walk: ['jump', 'run', 'use', 'foot', 'wave'] };
export const custom = (save, mode) => save.touch.custom?.[mode];

export function buttonList(save, mode) {
  const t = save.touch;
  if (t.preset === 'custom' && custom(save, mode)) return custom(save, mode).names;
  return SETS[mode][t.preset === 'custom' ? 'default' : t.preset] || SETS[mode].default;
}
export function defaultPlace(save, mode, name) {
  const t = save.touch, big = t.preset === 'simple' ? 1.18 : 1;
  const size = (name === 'throttle' || (name === 'jump' && mode === 'walk') ? 84 : 66) * t.size * big;
  const [across, up] = HOME[name], k = t.size * big;
  return { x: t.hand === 'left' ? across * k : innerWidth - across * k, y: innerHeight - up * k, size };
}
export function placeButtons(save, mode) {
  const saved = save.touch.preset === 'custom' ? custom(save, mode) : null;
  return Object.fromEntries(buttonList(save, mode).map(name => {
    const d = defaultPlace(save, mode, name), c = saved?.pos[name];
    if (!c) return [name, d];
    const size = d.size * (c.s || 1);
    return [name, { x: Math.min(innerWidth - size / 2, Math.max(size / 2, c.x * innerWidth)), y: Math.min(innerHeight - size / 2, Math.max(size / 2, c.y * innerHeight)), size }];
  }));
}
export function joyHome(save, mode) {
  const c = save.touch.preset === 'custom' ? custom(save, mode)?.joy : null;
  if (c) return [c.x * innerWidth, c.y * innerHeight];
  const x = 90 * save.touch.joySize + 14;
  return [save.touch.hand === 'left' ? innerWidth - x : x, innerHeight - 90 * save.touch.joySize - 14];
}
// Move a round control until it clears the screen edges and every blocked rectangle.
export function unOverlap(p, size, blocked, w = innerWidth, h = innerHeight) {
  const r = size / 2 + 4;
  let { x, y } = p;
  for (let pass = 0; pass < 24; pass++) {
    let moved = false;
    x = Math.min(w - r, Math.max(r, x)); y = Math.min(h - r, Math.max(r, y));
    for (const b of blocked) {
      const l = b.left - r, rt = b.right + r, t = b.top - r, bt = b.bottom + r;
      if (x <= l || x >= rt || y <= t || y >= bt) continue;
      // leave by the nearest side that is still on screen
      const exits = [[l - x, 0, l >= r], [rt - x, 0, rt <= w - r], [0, t - y, t >= r], [0, bt - y, bt <= h - r]].filter(e => e[2]).sort((a, c) => Math.abs(a[0] + a[1]) - Math.abs(c[0] + c[1]));
      if (!exits.length) continue;
      x += exits[0][0]; y += exits[0][1]; moved = true;
    }
    if (!moved) break;
  }
  return { x, y };
}

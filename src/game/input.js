// One place turns keyboard, mouse, touch and gamepad into game input, using the player's bindings and layout.
import { DRIVE_KEYS, WALK_KEYS } from './settings.js';
import { BUTTONS, buttonList, placeButtons, joyHome } from './layout.js';

const $ = s => document.querySelector(s);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
// Dead zone, then a gentle curve: fine control near the centre, full lock at the edge.
export const shapeAxis = (x, dead, sens) => { const m = Math.abs(x); return m <= dead ? 0 : clamp(Math.sign(x) * ((m - dead) / (1 - dead)) ** 1.35 * sens, -1, 1); };

export function createInput(save, actions) {
  const down = new Set(), held = new Set(), queued = [];
  const joy = { x: 0, y: 0, id: null, ox: 0, oy: 0 };
  const look = { x: 0, y: 0, id: null };
  let capture = null, padCapture = null, mode = 'drive', editing = false, padPrev = [], runLatch = false;
  const touchUI = $('#touch'), pad = $('#joy'), knob = $('#knob'), canvas = $('#view');
  const coarse = matchMedia('(pointer: coarse)').matches;

  const actionFor = code => {
    const context = mode === 'walk' ? WALK_KEYS : DRIVE_KEYS, other = mode === 'walk' ? DRIVE_KEYS : WALK_KEYS;
    return Object.entries(save.keys).filter(([name, c]) => c === code && (context.includes(name) || !other.includes(name))).map(([name]) => name);
  };
  function fire(name) {
    if (name === 'shiftUp') queued.push(1); else if (name === 'shiftDown') queued.push(-1);
    else if (name === 'jump') queued.jump = true;
    else if (name === 'run') return;
    else actions[name]?.();
  }
  addEventListener('keydown', e => {
    if (capture) { e.preventDefault(); const c = capture; capture = null; return c(e.code); }
    if (e.target.matches('input, textarea, select')) return;
    if (/Arrow|Space/.test(e.code)) e.preventDefault();
    down.add(e.code);
    if (e.repeat) return;
    if (e.code === 'Escape') return actions.menu();
    for (const name of actionFor(e.code)) { e.preventDefault(); fire(name); }
  });
  addEventListener('keyup', e => down.delete(e.code));
  addEventListener('blur', () => { down.clear(); held.clear(); joy.x = joy.y = 0; });

  const showKnob = () => { const r = 34 * save.touch.joySize; knob.style.transform = `translate(${joy.x * r}px, ${joy.y * r}px)`; };
  function placeJoy() {
    const t = save.touch, size = 120 * t.joySize;
    Object.assign(pad.style, { width: size + 'px', height: size + 'px', margin: -size / 2 + 'px', opacity: t.opacity });
    Object.assign(knob.style, { width: size * 0.43 + 'px', height: size * 0.43 + 'px' });
    const fixed = t.joyMode === 'fixed' && coarse && !editing;
    pad.classList.toggle('fixed', fixed);
    if (fixed) { const [x, y] = joyHome(save, mode); pad.style.left = x + 'px'; pad.style.top = y + 'px'; }
  }
  canvas.addEventListener('pointerdown', e => {
    canvas.setPointerCapture(e.pointerId);
    const t = save.touch;
    let claim = false;
    if (e.pointerType !== 'mouse' && joy.id === null) {
      if (t.joyMode === 'fixed') { const [x, y] = joyHome(save, mode); claim = Math.hypot(e.clientX - x, e.clientY - y) < 90 * t.joySize; if (claim) { joy.ox = x; joy.oy = y; } }
      else { claim = t.hand === 'left' ? e.clientX > innerWidth * 0.55 : e.clientX < innerWidth * 0.45; if (claim) { joy.ox = e.clientX; joy.oy = e.clientY; } }
    }
    if (claim) { joy.id = e.pointerId; pad.style.left = joy.ox + 'px'; pad.style.top = joy.oy + 'px'; pad.classList.add('on'); move(e); }
    else look.id = e.pointerId;
    look.px = e.clientX; look.py = e.clientY;
  });
  function move(e) {
    if (e.pointerId === joy.id) {
      const r = save.touch.range;
      joy.x = clamp((e.clientX - joy.ox) / r, -1, 1); joy.y = clamp((e.clientY - joy.oy) / r, -1, 1); showKnob();
    } else if (e.pointerId === look.id) {
      look.x += (e.clientX - look.px) * 0.005 * save.camSens; look.y += (e.clientY - look.py) * 0.004 * save.camSens * (save.invertY ? -1 : 1);
      look.px = e.clientX; look.py = e.clientY;
    }
  }
  canvas.addEventListener('pointermove', move);
  const end = e => {
    if (e.pointerId === joy.id) { joy.id = null; joy.x = joy.y = 0; pad.classList.remove('on'); knob.style.transform = ''; }
    if (e.pointerId === look.id) look.id = null;
  };
  canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('wheel', e => { e.preventDefault(); save.camDist = clamp(save.camDist + Math.sign(e.deltaY) * 0.08, 0.6, 1.8); }, { passive: false });

  function layout() {
    held.clear(); runLatch = false;
    const names = buttonList(save, mode), places = placeButtons(save, mode);
    touchUI.replaceChildren(...names.map(name => {
      const b = document.createElement('button'), p = places[name];
      b.className = 'tb'; b.type = 'button'; b.dataset.n = name; b.setAttribute('aria-label', BUTTONS[name][1]);
      b.innerHTML = `<b>${BUTTONS[name][0]}</b><small>${BUTTONS[name][1]}</small>`;
      Object.assign(b.style, { width: p.size + 'px', height: p.size + 'px', opacity: save.touch.opacity, left: p.x - p.size / 2 + 'px', top: p.y - p.size / 2 + 'px' });
      b.onpointerdown = e => {
        e.preventDefault(); b.setPointerCapture(e.pointerId);
        if (name === 'run') { runLatch = !runLatch; b.classList.toggle('held', runLatch); return; }
        held.add(name); b.classList.add('held');
        if (!['throttle', 'brake', 'drift', 'frontBrake', 'rearBrake', 'clutch', 'wheelie'].includes(name)) fire(name);
      };
      b.onpointerup = b.onpointercancel = () => { if (name === 'run') return; held.delete(name); b.classList.remove('held'); };
      return b;
    }));
    placeJoy();
  }
  addEventListener('resize', () => layout());
  layout();

  // Gamepad: polled once a frame. Buttons fire on press.
  function gamepad() {
    let g; try { g = [...(navigator.getGamepads?.() || [])].find(Boolean); } catch { /* blocked inside some embeds */ }
    if (!g) return null;
    const pressed = g.buttons.map(b => b.pressed);
    const fresh = pressed.map((p, i) => p && !padPrev[i]);
    padPrev = pressed;
    if (padCapture) { const i = fresh.indexOf(true); if (i >= 0) { const c = padCapture; padCapture = null; c(i); } return null; }
    const names = mode === 'walk' ? ['jump', 'use', 'foot', 'camera', 'menu'] : ['horn', 'camera', 'foot', 'shiftUp', 'shiftDown', 'reset', 'menu'];
    for (const n of names) if (fresh[save.pad[n]]) n === 'menu' ? actions.menu() : fire(n);
    const axis = i => Math.abs(g.axes[i] || 0) > save.pad.deadzone ? g.axes[i] : 0;
    look.x += axis(2) * 0.04 * save.camSens; look.y += axis(3) * 0.03 * save.camSens * (save.invertY ? -1 : 1);
    return { g, x: axis(0), y: axis(1), value: n => g.buttons[save.pad[n]]?.value || 0, held: n => !!g.buttons[save.pad[n]]?.pressed };
  }

  const on = name => down.has(save.keys[name]) || held.has(name);
  return {
    look, joy, layout,
    captureKey: fn => { capture = fn; }, capturePad: fn => { padCapture = fn; },
    key: code => down.has(code),
    setMode(m) { if (m !== mode) { mode = m; queued.length = 0; queued.jump = false; layout(); } },
    setEditing(v) { editing = v; placeJoy(); },
    read() {
      const p = gamepad(), t = save.touch;
      let steer = (on('right') || down.has('ArrowRight') ? 1 : 0) - (on('left') || down.has('ArrowLeft') ? 1 : 0);
      if (joy.id !== null) steer = shapeAxis(joy.x, t.deadzone, t.sensitivity);
      if (p && p.x) steer = shapeAxis(p.g.axes[0], save.pad.deadzone, t.sensitivity);
      const advanced = save.controls === 'advanced';
      const throttle = Math.max(on('throttle') || down.has('ArrowUp') ? 1 : 0, p?.value('throttle') || 0);
      const brake = Math.max(on('brake') || down.has('ArrowDown') ? 1 : 0, p?.value('brake') || 0);
      return {
        steer, throttle, manual: advanced,
        front: Math.max(brake, advanced && on('frontBrake') ? 1 : 0) * 0.9,
        rear: Math.max(brake * 0.6, advanced && on('rearBrake') ? 1 : 0),
        drift: on('drift') || !!p?.held('drift'), clutch: advanced && on('clutch'), wheelie: on('wheelie') || !!p?.held('wheelie'),
        shift: queued.shift() || 0,
      };
    },
    // Walking: x is right, y is forward, relative to the camera. Call after read().
    walk() {
      const t = save.touch;
      let p; try { p = [...(navigator.getGamepads?.() || [])].find(Boolean); } catch { /* blocked */ }
      let x = (down.has(save.keys.right) || down.has('ArrowRight') ? 1 : 0) - (down.has(save.keys.left) || down.has('ArrowLeft') ? 1 : 0);
      let y = (down.has(save.keys.throttle) || down.has('ArrowUp') ? 1 : 0) - (down.has(save.keys.brake) || down.has('ArrowDown') ? 1 : 0);
      let run = down.has(save.keys.run) || runLatch;
      for (const [sx, sy, dead] of [[joy.id !== null ? joy.x : 0, joy.id !== null ? joy.y : 0, t.deadzone], [p?.axes[0] || 0, p?.axes[1] || 0, save.pad.deadzone]]) {
        const m = Math.hypot(sx, sy);
        if (m > dead) { const k = Math.min(1, (m - dead) / (0.85 - dead)) / m; x = sx * k; y = -sy * k; if (m > 0.97) run = true; }
      }
      if (p?.buttons[save.pad.run]?.pressed) run = true;
      const jump = !!queued.jump; queued.jump = false;
      return { x, y, run, jump };
    },
  };
}

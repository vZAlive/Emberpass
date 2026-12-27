const $ = s => document.querySelector(s);
const BUTTONS = {
  throttle: ['▲', 'Gas'], brake: ['▼', 'Brake'], drift: ['⟲', 'Drift'],
  frontBrake: ['F', 'Front'], rearBrake: ['R', 'Rear'], clutch: ['C', 'Clutch'], shiftUp: ['+', 'Gear'], shiftDown: ['−', 'Gear'], wheelie: ['⤒', 'Wheelie'],
};
// [right, bottom] in pixels for the default right-thumb layout
const PLACES = { throttle: [18, 34], brake: [112, 18], drift: [22, 132], frontBrake: [112, 18], rearBrake: [200, 18], clutch: [200, 100], shiftUp: [18, 220], shiftDown: [96, 220], wheelie: [112, 118] };
const SIMPLE = ['throttle', 'brake', 'drift'], ADVANCED = ['throttle', 'frontBrake', 'rearBrake', 'drift', 'clutch', 'shiftUp', 'shiftDown', 'wheelie'];

export function createInput(save, actions) {
  const down = new Set(), held = new Set(), queued = [];
  const joy = { x: 0, y: 0, id: null, ox: 0, oy: 0 };
  const look = { x: 0, y: 0, id: null };
  let editing = false, capture = null;
  const touchUI = $('#touch'), pad = $('#joy'), knob = $('#knob');

  addEventListener('keydown', e => {
    if (capture) { e.preventDefault(); const c = capture; capture = null; return c(e.code); }
    if (e.target.matches('input, textarea, select')) return;
    if (/Arrow|Space/.test(e.code)) e.preventDefault();
    down.add(e.code);
    if (e.repeat) return;
    if (e.code === 'Escape') return actions.menu();
    for (const [name, code] of Object.entries(save.keys)) if (code === e.code) {
      if (name === 'shiftUp') queued.push(1); else if (name === 'shiftDown') queued.push(-1);
      else if (actions[name]) { e.preventDefault(); actions[name](); }
    }
  });
  addEventListener('keyup', e => down.delete(e.code));
  addEventListener('blur', () => { down.clear(); held.clear(); joy.x = joy.y = 0; });

  const canvas = $('#view');
  canvas.addEventListener('pointerdown', e => {
    canvas.setPointerCapture(e.pointerId);
    if (e.pointerType !== 'mouse' && e.clientX < innerWidth * 0.45 && joy.id === null) {
      joy.id = e.pointerId; joy.ox = e.clientX; joy.oy = e.clientY;
      pad.style.left = e.clientX + 'px'; pad.style.top = e.clientY + 'px'; pad.classList.add('on');
    } else look.id = e.pointerId;
    look.px = e.clientX; look.py = e.clientY;
  });
  canvas.addEventListener('pointermove', e => {
    if (e.pointerId === joy.id) {
      const r = save.touch.range;
      joy.x = Math.max(-1, Math.min(1, (e.clientX - joy.ox) / r)); joy.y = Math.max(-1, Math.min(1, (e.clientY - joy.oy) / r));
      knob.style.transform = `translate(${joy.x * 34}px, ${joy.y * 34}px)`;
    } else if (e.pointerId === look.id) {
      look.x += (e.clientX - look.px) * 0.005 * save.camSens; look.y += (e.clientY - look.py) * 0.004 * save.camSens;
      look.px = e.clientX; look.py = e.clientY;
    }
  });
  const end = e => {
    if (e.pointerId === joy.id) { joy.id = null; joy.x = joy.y = 0; pad.classList.remove('on'); knob.style.transform = ''; }
    if (e.pointerId === look.id) look.id = null;
  };
  canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);

  function layout() {
    const t = save.touch, names = save.controls === 'advanced' ? ADVANCED : SIMPLE;
    touchUI.replaceChildren(...names.map(name => {
      const b = document.createElement('button');
      b.className = 'tb'; b.innerHTML = `<b>${BUTTONS[name][0]}</b><small>${BUTTONS[name][1]}</small>`; b.setAttribute('aria-label', BUTTONS[name][1]);
      const size = (name === 'throttle' ? 84 : 68) * t.size;
      const [r, y] = t.pos[name] || [PLACES[name][0] * t.size, PLACES[name][1] * t.size];
      Object.assign(b.style, { width: size + 'px', height: size + 'px', opacity: t.opacity, bottom: y + 'px', [t.preset === 'left' ? 'left' : 'right']: r + 'px' });
      b.onpointerdown = e => {
        e.preventDefault(); b.setPointerCapture(e.pointerId);
        if (editing) { b.drag = { x: e.clientX, y: e.clientY, r, b: y }; return; }
        held.add(name); b.classList.add('held');
        if (name === 'shiftUp') queued.push(1); if (name === 'shiftDown') queued.push(-1);
      };
      b.onpointermove = e => {
        if (!editing || !b.drag) return;
        const nr = b.drag.r + (e.clientX - b.drag.x) * (t.preset === 'left' ? 1 : -1), nb = b.drag.b - (e.clientY - b.drag.y);
        t.pos[name] = [Math.max(0, nr), Math.max(0, nb)];
        b.style[t.preset === 'left' ? 'left' : 'right'] = t.pos[name][0] + 'px'; b.style.bottom = t.pos[name][1] + 'px';
      };
      b.onpointerup = b.onpointercancel = () => { held.delete(name); b.classList.remove('held'); b.drag = null; };
      return b;
    }));
  }
  layout();

  const on = name => down.has(save.keys[name]) || held.has(name);
  return {
    look, joy, layout,
    captureKey: fn => { capture = fn; },
    setEditing(v) { editing = v; touchUI.classList.toggle('editing', v); held.clear(); },
    key: code => down.has(code),
    read() {
      let pad0; try { pad0 = navigator.getGamepads?.()[0]; } catch { /* blocked inside some embeds */ }
      let steer = (on('right') || down.has('ArrowRight') ? 1 : 0) - (on('left') || down.has('ArrowLeft') ? 1 : 0);
      if (joy.id !== null) steer = Math.max(-1, Math.min(1, joy.x * save.touch.sensitivity));
      if (pad0 && Math.abs(pad0.axes[0]) > 0.12) steer = pad0.axes[0];
      const advanced = save.controls === 'advanced';
      const throttle = Math.max(on('throttle') || down.has('ArrowUp') ? 1 : 0, pad0?.buttons[7]?.value || 0);
      const brake = Math.max(on('brake') || down.has('ArrowDown') ? 1 : 0, pad0?.buttons[6]?.value || 0);
      return {
        steer, throttle, manual: advanced,
        front: Math.max(brake, advanced && on('frontBrake') ? 1 : 0) * 0.9,
        rear: Math.max(brake * 0.6, advanced && on('rearBrake') ? 1 : 0),
        drift: on('drift'), clutch: advanced && on('clutch'), wheelie: on('wheelie'),
        shift: queued.shift() || 0,
      };
    },
  };
}

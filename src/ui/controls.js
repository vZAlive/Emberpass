// The drag-and-drop touch layout editor. Changes are live in the real input system once saved.
import { BUTTONS, ALL, buttonList, placeButtons, joyHome, unOverlap } from '../game/layout.js';
import { persist } from '../game/settings.js';
import { h } from './panels.js';

export function openLayoutEditor(game, onClose) {
  const { save, input } = game, before = structuredClone(save.touch), beforeControls = save.controls;
  let mode = 'drive', selected = null, names, pos, joy, more = innerHeight > 620, low = false;
  const root = h('div', { id: 'layout' }), stage = h('div', { class: 'stage' }), bar = h('div', { class: 'bar-top' });
  root.append(stage, bar); document.body.append(root);
  input.setEditing(true);
  game.editing(true);

  const load = () => { names = [...buttonList(save, mode)]; pos = placeButtons(save, mode); const [x, y] = joyHome(save, mode); joy = { x, y }; selected = null; };
  // Areas of the screen that hold other controls.
  const reserved = () => ['#quick', '#map', '#speedo'].map(s => document.querySelector(s)).filter(e => e && !e.hidden).map(e => e.getBoundingClientRect()).filter(r => r.width);
  const others = skip => [...names.filter(n => n !== skip).map(n => pos[n]), ...(skip === 'joy' ? [] : [{ ...joy, size: 120 * save.touch.joySize }])]
    .map(p => ({ left: p.x - p.size / 2, right: p.x + p.size / 2, top: p.y - p.size / 2, bottom: p.y + p.size / 2 }));

  // Any manual change turns the current arrangement into the player's own.
  function store() {
    const t = save.touch;
    if (t.preset !== 'custom') {
      t.custom = t.custom || {};
      for (const m of ['drive', 'walk']) if (m !== mode) { const keep = placeButtons(save, m), [jx, jy] = joyHome(save, m); t.custom[m] = { names: [...buttonList(save, m)], pos: Object.fromEntries(Object.entries(keep).map(([n, p]) => [n, { x: p.x / innerWidth, y: p.y / innerHeight, s: 1 }])), joy: { x: jx / innerWidth, y: jy / innerHeight } }; }
      t.preset = 'custom';
    }
    t.custom = t.custom || {};
    const old = t.custom[mode]?.pos || {};
    t.custom[mode] = { names: [...names], pos: Object.fromEntries(names.map(n => [n, { x: pos[n].x / innerWidth, y: pos[n].y / innerHeight, s: pos[n].s || old[n]?.s || 1 }])), joy: { x: joy.x / innerWidth, y: joy.y / innerHeight } };
  }

  function draggable(el, get, set, name) {
    el.onpointerdown = e => {
      e.preventDefault(); el.setPointerCapture(e.pointerId);
      const start = get(), ox = e.clientX - start.x, oy = e.clientY - start.y;
      selected = name; stage.querySelectorAll('.sel').forEach(x => x.classList.remove('sel')); el.classList.add('sel');
      el.onpointermove = ev => { const p = { x: ev.clientX - ox, y: ev.clientY - oy }; set(p); el.style.left = p.x - start.size / 2 + 'px'; el.style.top = p.y - start.size / 2 + 'px'; };
      el.onpointerup = el.onpointercancel = () => {
        el.onpointermove = null;
        const free = unOverlap(get(), start.size, [...reserved(), ...others(name)]);
        set(free); store(); draw();
      };
    };
  }

  function draw() {
    const t = save.touch;
    stage.replaceChildren(...names.map(n => {
      const p = pos[n], el = h('button', { class: 'tb' + (selected === n ? ' sel' : ''), type: 'button', 'data-n': n });
      el.innerHTML = `<b>${BUTTONS[n][0]}</b><small>${BUTTONS[n][1]}</small>`;
      Object.assign(el.style, { width: p.size + 'px', height: p.size + 'px', left: p.x - p.size / 2 + 'px', top: p.y - p.size / 2 + 'px', opacity: t.opacity });
      draggable(el, () => pos[n], q => Object.assign(pos[n], q), n);
      return el;
    }));
    const size = 120 * t.joySize, j = h('button', { class: 'tb joy' + (selected === 'joy' ? ' sel' : ''), type: 'button', 'aria-label': 'Joystick' });
    j.innerHTML = `<b>✥</b><small>${t.joyMode === 'fixed' ? 'Stick' : 'Stick (floats)'}</small>`;
    Object.assign(j.style, { width: size + 'px', height: size + 'px', left: joy.x - size / 2 + 'px', top: joy.y - size / 2 + 'px', opacity: t.opacity });
    draggable(j, () => ({ ...joy, size }), q => { joy.x = q.x; joy.y = q.y; if (t.joyMode !== 'fixed') { t.joyMode = 'fixed'; } }, 'joy');
    stage.append(j);
    toolbar();
  }

  const slider = (label, min, max, step, value, fn) => h('label', {}, h('span', {}, label), h('input', { type: 'range', min, max, step, value, oninput: e => fn(+e.target.value) }));
  function toolbar() {
    const t = save.touch;
    const redraw = () => { pos = placeButtons(save, mode); const [x, y] = joyHome(save, mode); joy = { x, y }; names = [...buttonList(save, mode)]; draw(); };
    const tab = (m, label) => h('button', { type: 'button', class: mode === m ? 'on' : '', onclick: () => { mode = m; load(); draw(); } }, label);
    const preset = h('select', { 'aria-label': 'Layout preset', onchange: e => { t.preset = e.target.value; if (t.preset === 'advanced') save.controls = 'advanced'; else if (t.preset !== 'custom') save.controls = 'simple'; load(); draw(); } },
      [['default', 'Default'], ['simple', 'Simple'], ['advanced', 'Advanced'], ['custom', 'Custom']].map(([v, l]) => h('option', { value: v }, l)));
    preset.value = t.preset;
    const hidden = ALL[mode].filter(n => !names.includes(n));
    const add = h('select', { 'aria-label': 'Add a button', onchange: e => { const n = e.target.value; if (!n) return; names.push(n); pos[n] = { x: innerWidth / 2, y: innerHeight / 2, size: 66 * t.size }; Object.assign(pos[n], unOverlap(pos[n], pos[n].size, [...reserved(), ...others(n)])); selected = n; store(); draw(); } },
      h('option', { value: '' }, '+ Add button'), hidden.map(n => h('option', { value: n }, BUTTONS[n][1])));
    const sel = selected && selected !== 'joy' && pos[selected];
    bar.replaceChildren(
      h('div', { class: 'row' }, tab('drive', 'Riding'), tab('walk', 'Walking'), preset, add,
        sel && !['throttle', 'jump'].includes(selected) ? h('button', { type: 'button', onclick: () => { names = names.filter(n => n !== selected); selected = null; store(); draw(); } }, 'Remove') : null),
      !more ? null : h('div', { class: 'sliders' },
        sel ? slider(`${BUTTONS[selected][1]} size`, 0.6, 1.8, 0.05, pos[selected].s || save.touch.custom?.[mode]?.pos[selected]?.s || 1, v => { const d = pos[selected], base = d.size / (d.s || save.touch.custom?.[mode]?.pos[selected]?.s || 1); d.s = v; d.size = base * v; const el = stage.querySelector(`[data-n="${selected}"]`); Object.assign(el.style, { width: d.size + 'px', height: d.size + 'px', left: d.x - d.size / 2 + 'px', top: d.y - d.size / 2 + 'px' }); store(); }) : null,
        slider('All button size', 0.7, 1.4, 0.05, t.size, v => { t.size = v; redraw(); }),
        slider('Opacity', 0.25, 1, 0.05, t.opacity, v => { t.opacity = v; stage.querySelectorAll('.tb').forEach(e => { e.style.opacity = v; }); }),
        slider('Stick size', 0.7, 1.6, 0.05, t.joySize, v => { t.joySize = v; redraw(); }),
        slider('Stick travel', 35, 110, 5, t.range, v => { t.range = v; }),
        slider('Dead zone', 0, 0.3, 0.01, t.deadzone, v => { t.deadzone = v; }),
        slider('Steering sensitivity', 0.5, 2, 0.05, t.sensitivity, v => { t.sensitivity = v; })),
      h('div', { class: 'row' },
        h('button', { type: 'button', onclick: () => { t.joyMode = t.joyMode === 'fixed' ? 'float' : 'fixed'; draw(); } }, t.joyMode === 'fixed' ? 'Stick: fixed' : 'Stick: floating'),
        h('button', { type: 'button', onclick: () => { t.hand = t.hand === 'left' ? 'right' : 'left'; if (t.preset === 'custom') { for (const m of Object.values(t.custom || {})) { for (const p of Object.values(m.pos)) p.x = 1 - p.x; if (m.joy) m.joy.x = 1 - m.joy.x; } } load(); draw(); } }, 'Mirror'),
        h('button', { type: 'button', onclick: () => { Object.assign(t, structuredClone(game.defaultTouch), { custom: {} }); save.controls = 'simple'; load(); draw(); } }, 'Reset'),
        h('button', { type: 'button', onclick: () => { more = !more; toolbar(); } }, more ? 'Fewer options' : 'Sizes…'),
        h('button', { type: 'button', onclick: () => { low = !low; bar.classList.toggle('low', low); } }, 'Move panel'),
        h('button', { type: 'button', onclick: () => close(false) }, 'Cancel'),
        h('button', { type: 'button', class: 'go', onclick: () => close(true) }, 'Save')));
  }

  function close(keep) {
    if (!keep) { save.touch = before; save.controls = beforeControls; }
    persist(save); root.remove(); input.setEditing(false); input.layout(); game.editing(false); onClose();
  }
  load(); draw();
}

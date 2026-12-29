// Menu screens. Each is a small render function; all text from players is set with textContent.
import { BIKES } from '../bike/specs.js';
import { PRESETS, DEFAULT_KEYS, DEFAULT_PAD, persist, DRIVE_KEYS, WALK_KEYS } from '../game/settings.js';
import { TRACKS } from '../game/audio.js';
import { WEATHER } from '../world/sky.js';
import { places } from '../world/terrain.js';
import { MAP, MAPS, switchMap } from '../world/mapid.js';

const panel = document.querySelector('#panel');
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (k === 'class') el.className = v; else if (k in el) el[k] = v; else el.setAttribute(k, v);
  el.append(...kids.flat().filter(x => x !== null && x !== false && x !== undefined));
  return el;
}
const btn = (label, onclick, cls = '') => h('button', { onclick, class: cls, type: 'button' }, label);
const field = (label, control) => h('label', { class: 'field' }, h('span', {}, label), control);
const range = (min, max, step, value, oninput) => h('input', { type: 'range', min, max, step, value, oninput: e => oninput(+e.target.value) });
const select = (options, value, onchange) => { const s = h('select', { onchange: e => onchange(e.target.value) }, options.map(([v, l]) => h('option', { value: v }, l))); s.value = value; return s; };
const check = (value, onchange) => h('input', { type: 'checkbox', checked: value, onchange: e => onchange(e.target.checked) });
const PAINTS = [0xc8452c, 0xe8a12f, 0x1f7a8c, 0x2456a6, 0x3d7a46, 0x6b3fa0, 0xece7dc, 0x15161a];

export function createPanels(game) {
  const { save, audio, net, input } = game;
  let current = null;
  const show = (name, arg) => {
    current = name; panel.hidden = false; panel.className = name === 'title' ? 'title' : '';
    const back = name === 'shop' ? btn('← Done', hide) : name !== 'title' ? btn('← Back', () => show(name === 'controls' ? 'settings' : game.started ? 'pause' : 'title')) : null;
    panel.replaceChildren(...[screens[name](arg)].flat(Infinity), name === 'title' || name === 'pause' ? '' : back);
    game.onPanel(name);
  };
  const hide = () => { current = null; panel.hidden = true; input.setEditing(false); persist(save); game.onPanel(null); };
  const done = () => persist(save);
  const nameBox = () => h('input', { value: save.look.name, maxLength: 16, 'aria-label': 'Your name', oninput: e => { save.look.name = e.target.value; done(); } });

  const screens = {
    title: () => [h('h1', {}, 'Ember', h('br'), 'pass'), h('p', { class: 'muted' }, 'Ride somewhere beautiful with your friends.'), h('br'),
      h('div', { class: 'stack' }, btn('Play solo', () => game.solo(), 'go'), h('div', { class: 'grid2' }, btn('Create room', () => show('create')), btn('Join room', () => show('join')),
        btn('Garage', () => show('garage')), btn('Maps', () => show('maps')), btn('Settings', () => show('settings')), btn('Profile', () => show('profile'))), btn('⛶ Full screen', () => game.fullscreen()))],
    create: () => {
      let max = 8;
      return [h('h2', {}, 'Create a private room'), field('Your name', nameBox()), field('Riders allowed', select([2, 4, 8, 12, 16].map(n => [n, n]), 8, v => { max = +v; })),
        h('p', { class: 'muted' }, 'You get a 6-letter code to share. As host you control weather, time, locking and removals.'), h('br'),
        btn('Create room', () => game.create(max), 'go'), ' '];
    },
    join: () => {
      const code = h('input', { maxLength: 6, placeholder: 'ABC123', 'aria-label': 'Room code', value: new URLSearchParams(location.search).get('room') || '', style: 'text-transform:uppercase;letter-spacing:.3em;width:100%;font-size:22px' });
      const go = () => code.value.trim().length === 6 ? game.join(code.value.trim()) : game.toast('Room codes are 6 characters.');
      code.onkeydown = e => { if (e.key === 'Enter') go(); };
      return [h('h2', {}, 'Join a room'), field('Your name', nameBox()), code, h('br'), h('br'), btn('Join', go, 'go'), ' '];
    },
    pause: () => {
      const env = game.env, host = net.online && net.id === game.room?.host, control = !net.online || host;
      const list = net.online ? [...net.players.values()].map(p => h('div', { class: 'row' }, h('span', { class: 'grow' }, `${p.name}${p.id === game.room.host ? ' ★' : ''}${p.away ? ' (away)' : ''}`),
        btn(game.follow === p.id ? 'Unfollow' : 'Follow', () => { game.follow = game.follow === p.id ? null : p.id; show('pause'); }),
        btn(game.muted.has(p.id) ? 'Unmute' : 'Mute', () => { game.muted.has(p.id) ? game.muted.delete(p.id) : game.muted.add(p.id); show('pause'); }),
        btn(game.blocked.has(p.id) ? 'Unblock' : 'Block', () => { game.blocked.has(p.id) ? game.blocked.delete(p.id) : game.blocked.add(p.id); show('pause'); }),
        host ? btn('Kick', () => net.send({ t: 'kick', id: p.id })) : null)) : [];
      return [h('h2', {}, 'Pit stop'),
        net.online ? h('div', { class: 'stack' }, h('div', { class: 'row' }, h('span', { class: 'code grow' }, game.room.code), btn('Copy', () => game.copyCode())),
          h('p', { class: 'muted' }, `${net.players.size + 1} of ${game.room.max} riders · ${net.ping} ms${game.room.locked ? ' · locked' : ''}`), list,
          host ? field('Lock room (no new riders)', check(game.room.locked, v => net.send({ t: 'lock', locked: v }))) : null) : h('p', { class: 'muted' }, 'Riding solo.'),
        h('h2', {}, 'Sky'),
        control ? h('div', {}, field('Weather', select(Object.entries(WEATHER).map(([k, w]) => [k, `${w.icon} ${w.label}`]), env.weather, v => game.setEnv({ weather: v, auto: false }))),
          field('Time of day', range(0, 24, 0.1, env.time, v => game.setEnv({ time: v }))),
          h('div', { class: 'row' }, [['Sunrise', 6.3], ['Noon', 12], ['Golden', 17.3], ['Sunset', 18], ['Night', 22]].map(([l, t]) => btn(l, () => game.setEnv({ time: t })))),
          field('Change on its own', check(env.auto, v => game.setEnv({ auto: v })))) : h('p', { class: 'muted' }, 'The host controls time and weather.'),
        h('br'), h('div', { class: 'grid2' }, btn('Ride', hide, 'go'), btn('Music', () => show('music')), btn('Garage', () => show('garage')), btn('Map', () => show('maps')), btn('Settings', () => show('settings')), btn('Profile', () => show('profile')),
          btn('⛶ Full screen', () => game.fullscreen()), btn(net.online ? 'Leave room' : 'Main menu', () => game.leave()))];
    },
    garage: () => {
      const L = save.look, apply = () => { game.setLook(); show('garage'); };
      const s = BIKES[L.bike], stat = (label, v) => h('div', { class: 'field' }, h('span', { class: 'muted' }, label), h('div', { class: 'bar' }, h('i', { style: `width:${Math.round(v * 100)}%` })));
      const swatches = (key, colors) => h('div', { class: 'row swatches' }, colors.map(c => h('button', { class: L[key] === c ? 'on' : '', style: `background:#${c.toString(16).padStart(6, '0')}`, 'aria-label': key + ' colour', onclick: () => { L[key] = c; apply(); } })));
      return [h('h2', {}, 'Garage'),
        h('div', { class: 'row' }, BIKES.map((b, i) => { const locked = save.found.length < b.unlock; return btn(locked ? `🔒 ${b.type}` : b.type, () => locked ? game.toast(`Discover ${b.unlock} places to unlock the ${b.name}.`) : (L.bike = i, apply()), L.bike === i ? 'on' : ''); })),
        h('h2', { style: 'margin-top:14px' }, s.name), h('p', { class: 'muted' }, s.perk),
        stat('Top speed', s.top / 72), stat('Power to weight', s.power / s.mass / 0.31), stat('Handling', s.turn / 1.3), stat('Braking', s.brake / 1.15), stat('Road grip', s.grip / 1.15), stat('Off-road', s.offroad), stat('Suspension travel', s.travel / 0.28), stat('Weight', s.mass / 410), stat('Fuel tank', s.fuel / 28),
        h('p', { class: 'muted' }, 'Paint'), swatches('paint', PAINTS), h('p', { class: 'muted' }, 'Rims'), swatches('rim', [0x2a2c31, 0xc9ccd2, 0xb8862f, 0xb5352a]),
        h('h2', { style: 'margin-top:14px' }, 'Rider'),
        h('div', { class: 'row' }, ['Full face', 'Adventure', 'Open'].map((n, i) => btn(n, () => { L.helmet = i; apply(); }, L.helmet === i ? 'on' : ''))),
        h('p', { class: 'muted' }, 'Helmet'), swatches('helmetColor', [0xe9e9ee, 0x17181c, 0xc8301f, 0xc9e02a, 0x1f63c4, 0xf07b16]),
        h('p', { class: 'muted' }, 'Jacket'), swatches('suit', [0x26303c, 0x1d4fb8, 0xa8231d, 0x2f4a38, 0x9a7b4f, 0x141519]),
        h('p', { class: 'muted' }, 'Pants'), swatches('pants', [0x1c1f26, 0x3a3f4a, 0x4a3b2a, 0x27364f]),
        h('p', { class: 'muted' }, 'Gloves'), swatches('gloves', [0x17181b, 0x5a3720, 0xb32a1e, 0xd8d8d8]),
        h('p', { class: 'muted' }, 'Boots'), swatches('boots', [0x14110f, 0x4a2c1a, 0x6b6f75]),
        field('Backpack', check(L.backpack, v => { L.backpack = v; apply(); })),
        field('Racing stripes', check(L.decal, v => { L.decal = v; apply(); })), field('Luggage', check(L.acc, v => { L.acc = v; apply(); })),
        h('p', { class: 'muted' }, 'Drag the scene to look around your bike.')];
    },
    maps: () => [h('h2', {}, 'Maps'), h('div', { class: 'grid2' }, Object.entries(MAPS).map(([id, name]) => btn(name, () => {
        if (id === MAP) return;
        if (net.online) return game.toast('Leave the room to change map. A room keeps the map it was created on.');
        done(); switchMap(id);
      }, id === MAP ? 'on' : ''))), h('p', { class: 'muted' }, `Places on ${MAPS[MAP]}. Tap one to set a shared waypoint.`), h('br'),
      h('div', { class: 'stack' }, places.map(p => btn(`${save.found.includes(p.id) ? '✓' : '○'}  ${save.found.includes(p.id) ? p.name : 'Undiscovered place'}`, () => { game.setMark(p.x, p.z); hide(); })), btn('Clear waypoint', () => { game.setMark(); hide(); }))],
    profile: () => {
      const s = save.stats;
      return [h('h2', {}, 'Profile'), field('Name', nameBox()), ...[['Distance ridden', `${(s.distance / 1000).toFixed(1)} km`], ['Places discovered', `${save.found.length} / ${places.length}`], ['Longest drift', `${s.drift.toFixed(1)} s`], ['Longest jump', `${s.jump.toFixed(1)} s`], ['Longest wheelie', `${s.wheelie.toFixed(1)} s`], ['Viewpoint photos', s.photos], ['Best pass climb', s.best ? `${s.best.toFixed(1)} s` : '—']].map(([a, b]) => h('div', { class: 'field' }, h('span', {}, a), h('b', {}, String(b)))),
        h('p', { class: 'muted' }, 'Mountain challenge: stop at the fuel station, then ride to Cloud Pass. Photo challenge: take a picture at a discovered place.')];
    },
    music: () => {
      const a = audio.state, files = h('input', { type: 'file', accept: 'audio/*', multiple: true, onchange: e => { game.addFiles(e.target.files); show('music'); } });
      const me = game.player;
      return [h('h2', {}, 'Music'), h('p', { class: 'muted' }, `${TRACKS[a.track].mood} · ${TRACKS[a.track].name}`),
        h('div', { class: 'row' }, btn('⏮', () => { audio.prev(); show('music'); }), btn(a.playing ? '⏸ Pause' : '▶ Play', () => { save.music = !a.playing; audio.play(save.music); show('music'); }, 'go'), btn('⏭', () => { audio.next(); show('music'); }),
          btn('Shuffle', () => { a.shuffle = !a.shuffle; show('music'); }, a.shuffle ? 'on' : ''), btn('Repeat', () => { a.repeat = !a.repeat; show('music'); }, a.repeat ? 'on' : '')),
        h('br'), h('div', { class: 'stack' }, TRACKS.map((t, i) => btn(`${t.mood} · ${t.name}`, () => { me.el.pause(); audio.select(i); audio.play(save.music = true); show('music'); }, i === a.track ? 'on' : ''))),
        field('Music volume', range(0, 1, 0.01, save.musicVol, v => { save.musicVol = v; audio.setVolumes(v, save.sfxVol); me.el.volume = v; done(); })),
        h('h2', { style: 'margin-top:14px' }, 'Your own music'), h('p', { class: 'muted' }, 'Files stay on this device and are never uploaded.'), files,
        me.list.length ? h('div', { class: 'stack' }, me.list.map((f, i) => h('div', { class: 'row' }, h('span', { class: 'grow' }, f.name), btn(i === me.index && !me.el.paused ? '⏸' : '▶', () => { game.playFile(i); show('music'); }), btn('✕', () => { game.removeFile(i); show('music'); }))),
          h('input', { id: 'progress', type: 'range', min: 0, max: 1, step: 0.001, value: 0, oninput: e => { if (me.el.duration) me.el.currentTime = +e.target.value * me.el.duration; } })) : null];
    },
    controls: () => {
      const label = { throttle: 'Accelerate / walk forward', brake: 'Brake / walk back', left: 'Left', right: 'Right', drift: 'Drift', frontBrake: 'Front brake', rearBrake: 'Rear brake', clutch: 'Clutch', shiftUp: 'Gear up', shiftDown: 'Gear down', wheelie: 'Wheelie', camera: 'Camera view', horn: 'Horn', reset: 'Back to road', chat: 'Chat', photo: 'Photo mode', hud: 'Hide HUD', map: 'Map', foot: 'Get off / on', fullscreen: 'Full screen', run: 'Run', jump: 'Jump', use: 'Interact' };
      const pretty = c => c.replace(/^Key|^Digit/, '').replace('Left', ' (left)').replace('Right', ' (right)').replace('Arrow', 'Arrow ');
      // A key already used in the same situation is handed to the action that loses it.
      const bind = (name, code) => {
        const clash = Object.keys(save.keys).find(k => k !== name && save.keys[k] === code && !(DRIVE_KEYS.includes(k) && WALK_KEYS.includes(name)) && !(WALK_KEYS.includes(k) && DRIVE_KEYS.includes(name)));
        if (clash) { save.keys[clash] = save.keys[name]; game.toast(`${label[clash]} moved to ${pretty(save.keys[clash])}.`); }
        save.keys[name] = code; done();
      };
      const padNames = { throttle: 'Accelerate', brake: 'Brake', drift: 'Drift', wheelie: 'Wheelie', shiftUp: 'Gear up', shiftDown: 'Gear down', horn: 'Horn', camera: 'Camera', reset: 'Back to road', menu: 'Menu', foot: 'Get off / on', jump: 'Jump', use: 'Interact', run: 'Run' };
      return [h('h2', {}, 'Customize controls'),
        h('p', { class: 'muted' }, 'Touch'),
        btn('Edit on-screen layout', () => game.customizeControls('controls'), 'go'),
        field('Control mode', select([['simple', 'Simple'], ['advanced', 'Manual gears, two brakes']], save.controls, v => { save.controls = v; save.touch.preset = v === 'advanced' ? 'advanced' : 'default'; done(); input.layout(); })),
        h('p', { class: 'muted', style: 'margin-top:14px' }, 'Camera and mouse'),
        field('Mouse / drag sensitivity', range(0.3, 2.5, 0.1, save.camSens, v => { save.camSens = v; done(); })),
        field('Invert vertical look', check(save.invertY, v => { save.invertY = v; done(); })),
        field('Camera distance (or scroll)', range(0.6, 1.8, 0.05, save.camDist, v => { save.camDist = v; done(); })),
        h('p', { class: 'muted', style: 'margin-top:14px' }, 'Keyboard. Tap an action, then press the new key. Arrow keys always steer and accelerate.'),
        h('div', { class: 'stack' }, Object.entries(save.keys).map(([k, code]) => h('button', { type: 'button', class: 'keyrow', 'data-k': k, onclick: e => { e.currentTarget.lastChild.textContent = 'press a key (Esc cancels)'; input.captureKey(c => { if (c !== 'Escape') bind(k, c); show('controls'); }); } }, h('span', {}, label[k] || k), h('b', {}, pretty(code))))),
        h('p', { class: 'muted', style: 'margin-top:14px' }, 'Game controller. Left stick steers or walks, right stick looks. Tap an action, then press a controller button.'),
        h('div', { class: 'stack' }, Object.entries(padNames).map(([k, n]) => h('button', { type: 'button', class: 'keyrow', onclick: e => { e.currentTarget.lastChild.textContent = 'press a button'; input.capturePad(i => { save.pad[k] = i; done(); show('controls'); }); } }, h('span', {}, n), h('b', {}, `Button ${save.pad[k]}`)))),
        field('Stick dead zone', range(0.02, 0.35, 0.01, save.pad.deadzone, v => { save.pad.deadzone = v; done(); })),
        h('br'), btn('Restore default keys and controller', () => { Object.assign(save.keys, DEFAULT_KEYS); Object.assign(save.pad, DEFAULT_PAD); save.camSens = 1; save.camDist = 1; save.invertY = false; done(); show('controls'); })];
    },
    shop: spot => {
      const L = save.look, wear = (key, value, name) => { L[key] = value; game.setLook(); game.toast(`${name} is yours.`); show('shop', spot); };
      const rack = (title, key, items) => [h('p', { class: 'muted' }, title), h('div', { class: 'grid2' }, items.map(([v, name, dot]) => h('button', { type: 'button', class: L[key] === v ? 'on' : '', onclick: () => wear(key, v, name) }, dot !== undefined ? h('i', { class: 'dot', style: `background:#${dot.toString(16).padStart(6, '0')}` }) : null, name)))];
      const colours = list => list.map(([v, name]) => [v, name, v]);
      const body = spot.menu === 'food' ? [h('div', { class: 'stack' }, [['☕ Masala chai', 1], ['🍜 Noodle soup', 2], ['🧃 Apricot juice', 1], ['🥟 Momos', 2]].map(([n, item]) => btn(n, () => { game.give(item); hide(); })))]
        : spot.menu === 'gear' ? [h('p', { class: 'muted' }, 'Helmets'), h('div', { class: 'grid2' }, ['Full face', 'Adventure', 'Open'].map((n, i) => btn(n, () => wear('helmet', i, `${n} helmet`), L.helmet === i ? 'on' : ''))),
          rack('Helmet paint', 'helmetColor', colours([[0xd4a017, 'Marigold'], [0x6b3fa0, 'Plum'], [0x1f9a8a, 'Glacier'], [0xf2f2f2, 'Snow']])),
          rack('Jackets', 'suit', colours([[0x8a4b1f, 'Saddle tan'], [0xd9772b, 'Rally orange'], [0x3e5c76, 'Storm blue'], [0x5b6b3a, 'Trail olive']])),
          rack('Gloves', 'gloves', colours([[0x8a5a2b, 'Deerskin'], [0x1c4f8f, 'Blue mesh']])), rack('Boots', 'boots', colours([[0x6a3f20, 'Trail boots'], [0x2b2f36, 'Road boots']])),
          rack('Bags', 'backpack', [[true, 'Day pack'], [false, 'No pack']]),
          h('br'), h('div', { class: 'grid2' }, btn('🥜 Trail snack', () => { game.give(2); hide(); }), btn('💧 Water', () => { game.give(1); hide(); }))]
        : [h('p', { class: 'muted' }, `Bike condition ${Math.round(save.condition * 100)}% · fuel ${Math.round(game.fuel * 100)}%`),
          h('div', { class: 'stack' }, btn('🔧 Repair the bike', () => { game.repair(); show('shop', spot); }, save.condition < 1 ? 'go' : ''), btn('⛽ Fill from a jerrycan', () => { game.refuel(); show('shop', spot); })),
          rack('Luggage', 'acc', [[true, 'Fit luggage'], [false, 'Remove luggage']]),
          rack('Rims', 'rim', colours([[0x2a2c31, 'Black'], [0xc9ccd2, 'Silver'], [0xb8862f, 'Gold'], [0x1f63c4, 'Blue']])),
          rack('Respray', 'paint', colours([[0xc8452c, 'Ember red'], [0x1f7a8c, 'Teal'], [0xc9e02a, 'Lime'], [0xece7dc, 'Ivory']]))];
      return [h('h2', {}, spot.site.name), ...body];
    },
    settings: () => {
      const g = save.graphics;
      const apply = () => { done(); game.applyGraphics(); };
      const tune = (key, label, opts) => field(label, select(opts, g[key], v => { g[key] = opts.find(o => String(o[0]) === v)[0]; apply(); }));
      const levels = vals => ['Off', 'Low', 'High', 'Ultra'].map((l, i) => [vals?.[i] ?? i, l]);
      return [h('h2', {}, 'Settings'),
        field('Graphics preset', select([['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra']], save.preset, v => { save.preset = v; Object.assign(g, PRESETS[v]); apply(); show('settings'); })),
        tune('shadows', 'Shadows', levels()), tune('texture', 'Resolution / textures', [[0.6, 'Low'], [0.85, 'Medium'], [1, 'High'], [1.5, 'Ultra']]),
        tune('view', 'View distance', [[0.6, 'Low'], [0.8, 'Medium'], [1, 'High'], [1.5, 'Ultra']]), tune('foliage', 'Foliage density', [[0.15, 'Low'], [0.5, 'Medium'], [1, 'High'], [1.4, 'Ultra']]),
        tune('volumetric', 'Fog and light shafts', levels()), tune('reflections', 'Reflections', levels()), tune('aa', 'Anti-aliasing', [['none', 'Off'], ['smaa', 'SMAA'], ['msaa', 'MSAA 4×']]),
        tune('ao', 'Ambient occlusion', [[0, 'Off'], [1, 'On'], [2, 'High']]), field('Bloom and colour grade', check(g.post, v => { g.post = v; apply(); })), field('Motion blur', check(g.motionBlur, v => { g.motionBlur = v; apply(); })),
        tune('fps', 'Frame rate limit', [[30, '30'], [60, '60'], [0, 'Unlimited']]),
        h('p', { class: 'muted' }, `Now drawing ${game.fps.toFixed(0)} frames a second.`),
        h('h2', { style: 'margin-top:14px' }, 'Controls'),
        btn('Customize controls', () => show('controls'), 'go'),
        field('First-person field of view', range(60, 100, 1, save.fpFov, v => { save.fpFov = v; done(); })),
        field('Head movement', range(0, 1.5, 0.1, save.headMotion, v => { save.headMotion = v; done(); })),
        field('Speed vibration', check(save.vibration, v => { save.vibration = v; done(); })),
        field('Live mirrors (High and Ultra)', check(save.mirrors, v => { save.mirrors = v; done(); })),
        field('Effects volume', range(0, 1, 0.01, save.sfxVol, v => { save.sfxVol = v; audio.setVolumes(save.musicVol, v); done(); })),
        field('Show HUD', check(save.hud, v => { save.hud = v; done(); game.applyHud(); })), field('Show chat', check(save.chatVisible, v => { save.chatVisible = v; done(); game.applyHud(); }))];
    },
  };
  return { show, hide, get current() { return current; }, refresh() { if (current === 'pause' && !panel.contains(document.activeElement)) show('pause'); } };
}

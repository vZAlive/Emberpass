import * as THREE from 'three';
import './ui/style.css';
import * as T from './world/terrain.js';
import { U, noiseTexture, setupShadows } from './world/materials.js';
import { buildScenery } from './world/scenery.js';
import { loadAssets } from './world/assets.js';
import { createSky, createPrecipitation, WEATHER } from './world/sky.js';
import { createPost } from './world/post.js';
import { BIKES } from './bike/specs.js';
import { createState, step } from './bike/physics.js';
import { createBike } from './bike/model.js';
import { createWalker, createBlender, seatedPose, gesture, POSTURE } from './walk/walker.js';
import { openLayoutEditor } from './ui/controls.js';
import { MAP, switchMap } from './world/mapid.js';
import { toggleFullscreen } from './ui/fullscreen.js';
import { createAudio } from './game/audio.js';
import { createNet } from './game/net.js';
import { createInput } from './game/input.js';
import { createWildlife } from './game/wildlife.js';
import { loadSave, persist, DEFAULT_TOUCH } from './game/settings.js';
import { createPanels, h } from './ui/panels.js';
import { createMinimap } from './ui/minimap.js';

const $ = s => document.querySelector(s);
const SOLO_ONLY = import.meta.env.MODE === 'solo';

async function boot() {
  const save = loadSave();
  const canvas = $('#view');
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' }); }
  catch { $('#loading p').textContent = 'This browser could not start WebGL2. Try an up-to-date Chrome, Safari, Edge or Firefox.'; return; }
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  await new Promise(r => setTimeout(r, 30)); // let the loading screen paint

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1, 0.08, 4000);
  U.noiseTex.value = noiseTexture();
  let csm = setupShadows(scene, camera, save.graphics.shadows);
  const hemi = new THREE.HemisphereLight(0xbfd8ff, 0x4a3f2a, 0.4); scene.add(hemi);
  const sky = createSky(); scene.add(sky.mesh);
  const note = $('#loading p'), before = note.textContent;
  const assets = SOLO_ONLY ? null : await loadAssets({
    groundSize: save.graphics.shadows >= 2 ? 1024 : 512,
    progress: pct => { note.textContent = `Loading scenery ${pct}%`; },
  }).catch(e => { console.warn('Scenery assets unavailable, using simple shapes', e); return null; });
  note.textContent = before;
  await new Promise(r => setTimeout(r, 30));
  const scenery = buildScenery(scene, assets);
  const precip = createPrecipitation(scene);
  let wildlife = createWildlife(scene, 1907);
  const post = createPost(renderer, scene, camera);
  const headlight = new THREE.SpotLight(0xfff0d0, 0, 90, 0.5, 0.6, 1.4); scene.add(headlight, headlight.target);

  const audio = createAudio();
  audio.state.musicVol = save.musicVol; audio.state.sfxVol = save.sfxVol;
  const env = { time: 17.4, weather: 'clear', auto: true, nextWeather: 160 };
  const wx = { ...WEATHER.clear };
  const spawn = T.spawnPoint(0);
  let state = createState(spawn.x, spawn.z, spawn.yaw, T.ground(spawn.x, spawn.z).y);
  const VIEWS = ['First person', 'Chase camera', 'Close camera', 'Cinematic'], MOUNT_TIME = 1.3;
  // foot: null while riding; otherwise the rider walking about. u: 0 beside the bike .. 1 seated.
  let foot = null, standing = 0, bumpiness = 0, footView = 0, wasCrash = false, holdItem = 0, holdUntil = 0, warmUntil = 0, layoutOpen = false;
  let model = null, started = false, camMode = save.view, photo = false, flashT = 0, emote = null, emoteUntil = 0;
  let fps = 60, clock = 0, flash = 0, nextBolt = 8, envBake = 0, fuel = 1, challenge = null, revUntil = 0;
  const remotes = new Map();
  let mark = null;

  // ---------- messages ----------
  function toast(text) {
    const d = h('div', {}, text); $('#toasts').append(d);
    while ($('#toasts').children.length > 3) $('#toasts').firstChild.remove();
    setTimeout(() => d.remove(), 3800);
  }
  function logChat(name, text, at = Date.now()) {
    $('#log').append(h('li', {}, h('time', {}, new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })), h('b', {}, name + ': '), text));
    while ($('#log').children.length > 8) $('#log').firstChild.remove();
  }

  // ---------- multiplayer ----------
  const net = createNet({
    joined(m) {
      if (m.room.map && m.room.map !== MAP) { // the room is on another map: give up the seat, reload, rejoin
        net.leave(); return switchMap(m.room.map, m.room.code);
      }
      for (const id of [...remotes.keys()]) dropRemote(id);
      game.room = m.room; mark = m.mark; Object.assign(env, m.env);
      if (wildlife.seed !== m.seed) { scene.remove(wildlife.group); wildlife = createWildlife(scene, m.seed); wildlife.seed = m.seed; }
      if (!m.resumed) { const s = T.spawnPoint(m.id - 1); resetBike(s); }
      begin();
      toast(m.resumed ? 'Reconnected.' : `Room ${m.room.code}. ${net.players.size ? 'Your friends are on the road.' : 'Share the code with friends.'}`);
      if (!m.resumed) panels.show('pause');
    },
    enter(p, silent) { dropRemote(p.id); if (!silent) toast(`${p.name} joined.`); panels.refresh(); },
    exit(id, p) { dropRemote(id); if (p) toast(`${p.name} left.`); if (game.follow === id) game.follow = null; panels.refresh(); },
    players() { panels.refresh(); },
    room(m) { game.room = m.room; panels.refresh(); },
    env(m) { const local = Math.abs(env.time - m.env.time); if (local > 0.15 || env.auto !== m.env.auto) env.time = m.env.time; env.weather = m.env.weather; env.auto = m.env.auto; },
    chat(m) {
      if (game.muted.has(m.id) || game.blocked.has(m.id)) return;
      logChat(m.name, m.text, m.at);
      const r = remotes.get(m.id); if (r) { r.say = m.text; r.sayUntil = clock + 5; }
    },
    emote(m) { const r = remotes.get(m.id); if (r && !game.blocked.has(m.id)) playEmote(r, m.e); },
    mark(m) { mark = m.mark; if (m.mark) toast(`${m.mark.by} set a waypoint.`); },
    correct(m) { [state.x, state.y, state.z] = m.s; state.vx = state.vz = 0; },
    error: m => toast(m.msg || m),
    status: toast,
    gone() { game.room = null; for (const id of [...remotes.keys()]) dropRemote(id); panels.refresh(); },
  });

  function playEmote(r, e) {
    if (e === 'horn') return audio.horn(r.pos);
    if (e === 'rev') return audio.revBurst(r.pos);
    if (e === 'warm') { r.warmUntil = clock + 5; return; }
    if (e === 'flash') { r.flashUntil = clock + 1.6; return; }
    r.emote = e; r.until = clock + (e === 'sit' ? 1e9 : 3);
  }
  function doEmote(e) {
    $('#emotes').hidden = true;
    if (e === 'sit') { if (!foot) { actions.foot(); if (!foot) return; } foot.seat = foot.seat ? null : { type: 'ground', here: true }; return; }
    else if (e === 'horn') audio.horn(); else if (e === 'rev') { audio.revBurst(); revUntil = clock + 0.7; } else if (e === 'flash') flashT = 1.6;
    else { emote = e; emoteUntil = clock + 3; }
    net.send({ t: 'emote', e });
  }
  function dropRemote(id) {
    const r = remotes.get(id); if (!r) return;
    if (r.model.rider.root.parent === scene) scene.remove(r.model.rider.root);
    r.walker = null;
    r.model.dispose(); r.label.remove(); audio.dropOther(id); remotes.delete(id);
  }

  // ---------- game actions ----------
  function setLook() {
    model?.dispose();
    model = createBike(save.look); scene.add(model.root);
    if (foot) { if (foot.phase === 'walk' || foot.phase === 'approach') scene.add(model.rider.root); else foot = null; }
    wireMirrors();
    persist(save);
    net.send({ t: 'profile', ...save.look });
  }
  function resetBike(s) {
    state = createState(s.x, s.z, s.yaw, T.ground(s.x, s.z).y);
    state.reset = 3; emote = null;
    if (foot && model) { model.body.add(model.rider.root); model.rider.root.position.set(0, 0, 0); model.rider.root.rotation.set(0, 0, 0); }
    foot = null;
  }
  function backToRoad() {
    let best = 0, d = Infinity;
    T.road.forEach((p, i) => { const e = Math.hypot(p.x - state.x, p.z - state.z); if (e < d) { d = e; best = i; } });
    const a = T.road[best], b = T.road[(best + 1) % T.road.length];
    resetBike({ x: a.x, z: a.z, yaw: Math.atan2(b.x - a.x, b.z - a.z) });
  }
  function begin() {
    started = true; game.started = true; audio.start(); audio.play(save.music);
    panels.hide(); applyHud();
  }
  function applyHud() {
    $('#hud').hidden = !layoutOpen && (!started || photo || !!panels.current);
    $('#touch').hidden = layoutOpen || !started || photo || !!panels.current;
    $('#speedo').hidden = $('#map').hidden = $('#riders').hidden = $('#top').hidden = !save.hud;
    $('#chat').hidden = !save.chatVisible;
  }
  const player = { el: new Audio(), list: [], index: -1 };
  player.el.volume = save.musicVol;
  player.el.onended = () => game.playFile((player.index + 1) % player.list.length);
  player.el.ontimeupdate = () => { const p = $('#progress'); if (p && document.activeElement !== p) p.value = player.el.currentTime / (player.el.duration || 1); };

  const game = {
    save, audio, net, env, player, muted: new Set(), blocked: new Set(), follow: null, room: null, started: false,
    get fps() { return fps; }, toast, setLook, applyHud, applyGraphics,
    solo() { net.leave(); game.room = null; begin(); toast('Find the places hidden around the mountain.'); },
    create(max) { if (SOLO_ONLY) return toast('This preview is solo only. Run the server from the project zip for rooms.'); audio.start(); toast('Creating room…'); net.connect({ t: 'create', map: MAP, max, time: env.time, ...save.look }); },
    join(code) { if (SOLO_ONLY) return toast('This preview is solo only. Run the server from the project zip for rooms.'); audio.start(); toast('Joining…'); net.connect({ t: 'join', code, ...save.look }); },
    leave() { net.leave(); for (const id of [...remotes.keys()]) dropRemote(id); game.room = null; started = game.started = false; $('#log').replaceChildren(); panels.show('title'); applyHud(); },
    copyCode() { const code = game.room.code; navigator.clipboard?.writeText(code).then(() => toast('Code copied.'), () => toast(`Code: ${code}`)) ?? toast(`Code: ${code}`); },
    fullscreen() { toggleFullscreen(toast); },
    defaultTouch: DEFAULT_TOUCH,
    customizeControls(back) { panels.hide(); layoutOpen = true; openLayoutEditor(game, () => { layoutOpen = false; panels.show(back || 'settings'); }); },
    editing(on) { layoutOpen = on; applyHud(); },
    give(item) { holdItem = item; holdUntil = clock + 45; audio.chime(); toast(item === 1 ? 'Enjoy your drink.' : 'Enjoy your food.'); },
    repair() { save.condition = 1; persist(save); audio.shift(); toast('Your bike is as good as new.'); },
    refuel() { fuel = 1; audio.shift(); toast('Tank filled.'); },
    get fuel() { return fuel; },
    setEnv(change) { if (net.online) net.send({ t: 'env', ...change }); Object.assign(env, change); },
    setMark(x, z) { mark = x === undefined ? null : { x, z }; net.send(mark ? { t: 'mark', x, z } : { t: 'mark', clear: true }); },
    onPanel() { applyHud(); },
    addFiles(files) { for (const f of files) player.list.push({ name: f.name, url: URL.createObjectURL(f) }); },
    playFile(i) {
      if (!player.list[i]) return;
      if (i === player.index && !player.el.paused) return player.el.pause();
      if (i !== player.index) { player.el.src = player.list[i].url; player.index = i; }
      audio.play(false); player.el.play().catch(() => toast('That file could not be played.'));
    },
    removeFile(i) { const [f] = player.list.splice(i, 1); URL.revokeObjectURL(f.url); if (i === player.index) { player.el.pause(); player.index = -1; } else if (i < player.index) player.index--; },
  };

  const actions = {
    menu() { if (photo) return setPhoto(false); if (!started) return panels.show('title'); panels.current ? panels.hide() : panels.show('pause'); },
    camera() {
      if (foot) { footView = 1 - footView; return toast(footView ? 'First person on foot' : 'Follow camera'); }
      camMode = (camMode + 1) % 4; save.view = camMode; persist(save); toast(VIEWS[camMode]);
    },
    fullscreen() { toggleFullscreen(toast); },
    foot() {
      if (!started || photo) return;
      if (!foot) {
        if (Math.abs(state.speed) > 0.8 || state.air) return toast('Stop the bike before getting off.');
        state.vx = state.vz = 0; emote = null;
        foot = { phase: 'off', u: 1, walker: null, blend: createBlender(), seat: null, camYaw: state.yaw, camPitch: 0.12, idle: 9 };
      } else if (foot.phase === 'walk') {
        const side = bikeSide();
        if (Math.hypot(foot.walker.x - side.x, foot.walker.z - side.z) > 4) return toast('Walk back to your bike first.');
        foot.seat = null; foot.phase = 'approach'; foot.wait = 0;
      }
    },
    use() {
      if (!started || photo || panels.current || !foot || foot.phase !== 'walk') return;
      if (foot.seat) { foot.seat = null; return; }
      const w = foot.walker, spot = scenery.rest.nearest(w.x, w.z);
      if (!spot) return;
      if (spot.type === 'seat' || spot.type === 'ground' || spot.type === 'lie') { foot.seat = spot; audio.shift(); }
      else if (spot.type === 'shop') panels.show('shop', spot);
      else if (spot.type === 'food') game.give(1);
      else if (spot.type === 'fire') { warmUntil = clock + 5; w.yaw = Math.atan2(spot.x - w.x, spot.z - w.z); net.send({ t: 'emote', e: 'warm' }); }
      else if (spot.type === 'view') { w.yaw = spot.yaw; setPhoto(true); free.pos.set(w.x, w.y + 1.7, w.z); free.yaw = spot.yaw; free.pitch = -0.08; }
    },
    wave() { doEmote('wave'); },
    horn() { doEmote('horn'); }, reset: () => { backToRoad(); },
    chat() { if (!net.online) return toast('Chat opens once you are in a room.'); save.chatVisible = true; $('#chat').hidden = false; $('#say').classList.add('open'); $('#say input').focus(); },
    photo() { setPhoto(!photo); }, hud() { save.hud = !save.hud; applyHud(); }, map() { panels.show('maps'); },
    emotes() { $('#emotes').hidden = !$('#emotes').hidden; },
  };
  const input = createInput(save, actions);
  game.input = input;
  const panels = createPanels(game);
  const minimap = createMinimap($('#map'), (x, z) => { game.setMark(x, z); toast('Waypoint set.'); });

  $('#use').onclick = () => actions.use();
  $('#quick').onclick = e => { const a = e.target.closest('button')?.dataset.a; if (a) actions[a](); };
  for (const [e, label] of [['wave', '👋 Wave'], ['thumbs', '👍 Nice'], ['laugh', '😂 Laugh'], ['sit', '🧘 Sit'], ['rev', '🔥 Rev'], ['flash', '💡 Flash'], ['horn', '📣 Horn']]) $('#emotes').append(h('button', { type: 'button', onclick: () => doEmote(e) }, label));
  $('#say').onsubmit = e => {
    e.preventDefault();
    const box = $('#say input'), text = box.value.trim();
    if (text) net.send({ t: 'chat', text }); // the server echoes it back, so the log shows only what was delivered
    box.value = ''; box.blur(); $('#say').classList.remove('open');
  };

  // ---------- photo mode ----------
  const free = { pos: new THREE.Vector3(), yaw: 0, pitch: 0, fov: 55 };
  function setPhoto(on) {
    if (!started) return;
    photo = on; $('#photo').hidden = !on; document.body.classList.remove('clean');
    if (on) {
      panels.hide(); free.pos.copy(camera.position);
      const d = camera.getWorldDirection(new THREE.Vector3());
      free.yaw = Math.atan2(d.x, d.z); free.pitch = Math.asin(d.y);
      $('#p-time').value = env.time; $('#p-time').disabled = net.online && net.id !== game.room?.host;
    } else if (post.passes.bokeh) { post.passes.bokeh.enabled = false; $('#p-dof').checked = false; }
    applyHud();
  }
  $('#p-fov').oninput = e => { free.fov = +e.target.value; };
  $('#p-time').oninput = e => game.setEnv({ time: +e.target.value, auto: false });
  $('#p-exit').onclick = () => setPhoto(false);
  $('#p-hide').onclick = () => { document.body.classList.add('clean'); canvas.addEventListener('pointerup', () => document.body.classList.remove('clean'), { once: true }); };
  $('#p-shot').onclick = () => {
    post.render(); // draw and read back in the same task
    if (SOLO_ONLY) { // the hosted preview cannot start downloads, so show the picture to save by hand
      const shade = h('div', { style: 'position:fixed;inset:0;z-index:40;background:#000d;display:grid;place-content:center;justify-items:center;gap:10px;padding:16px' },
        h('img', { src: canvas.toDataURL('image/png'), alt: 'Your screenshot', style: 'max-width:100%;max-height:75vh;-webkit-touch-callout:default' }),
        h('p', {}, 'Long-press or right-click the picture to save it.'), h('button', { type: 'button', onclick: () => shade.remove() }, 'Close'));
      document.body.append(shade);
    } else canvas.toBlob(blob => {
      const a = h('a', { href: URL.createObjectURL(blob), download: `emberpass-${Date.now()}.png` }); a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    });
    const spot = T.places.find(p => save.found.includes(p.id) && Math.hypot(p.x - state.x, p.z - state.z) < p.r + 20);
    if (spot) { save.stats.photos++; toast(`Photo challenge: ${spot.name} captured.`); persist(save); } else toast('Saved.');
  };

  // ---------- graphics ----------
  let shadowLevel = save.graphics.shadows;
  function resize() {
    const g = save.graphics;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2) * Math.min(1, g.texture) * (g.texture > 1 ? 1 : devicePixelRatio > 1.5 ? 0.75 : 1));
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
    post.build(g); csm.updateFrustums();
  }
  function applyGraphics() {
    const g = save.graphics;
    if (g.shadows !== shadowLevel) { shadowLevel = g.shadows; csm = setupShadows(scene, camera, g.shadows); }
    renderer.shadowMap.enabled = g.shadows > 0;
    scenery.setDetail(g.foliage, g.view);
    camera.far = 4000;
    envBake = 0; resize();
  }
  addEventListener('resize', resize);
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); toast('Graphics were reset. Reload the page.'); });


  // ---------- on foot ----------
  const bikeSide = () => ({ x: state.x + Math.cos(state.yaw) * 0.62, z: state.z - Math.sin(state.yaw) * 0.62 });
  const floor = (x, z) => T.ground(x, z).y;
  const obstacles = (x, z) => [...scenery.collidersNear(x, z), { x: state.x, z: state.z, r: 0.45 }, ...scenery.rest.keepers.map(k => ({ x: k.x, z: k.z, r: 0.3 }))];
  function seatPose(posture, seat) { return seatedPose(posture, clock, posture === POSTURE.chair ? seat?.seat ?? 0.46 : 0); }
  function updateFoot(dt) {
    const rider = model.rider;
    if (foot.phase === 'off' || foot.phase === 'on') {
      foot.u += dt / MOUNT_TIME * (foot.phase === 'on' ? 1 : -1);
      if (foot.phase === 'off' && foot.u <= 0) {
        const side = bikeSide();
        foot.phase = 'walk'; foot.u = 0; foot.walker = createWalker(side.x, side.z, state.yaw, floor);
        foot.vis = { x: side.x, z: side.z, yaw: state.yaw };
        scene.add(rider.root);
      } else if (foot.phase === 'on' && foot.u >= 1) foot = null;
      return;
    }
    const w = foot.walker, move = input.walk();
    let wx = 0, wz = 0;
    if (foot.phase === 'approach') {   // step up beside the bike before swinging a leg over
      const side = bikeSide(), d = Math.hypot(side.x - w.x, side.z - w.z);
      foot.wait += dt;
      if (d > 0.12 && foot.wait < 4) { const k = Math.min(1, d * 1.4 + 0.25) / d; wx = (side.x - w.x) * k; wz = (side.z - w.z) * k; }
      else {
        w.yaw += Math.atan2(Math.sin(state.yaw - w.yaw), Math.cos(state.yaw - w.yaw)) * Math.min(1, dt * 9);
        if (w.speed < 0.2 && Math.abs(Math.atan2(Math.sin(state.yaw - w.yaw), Math.cos(state.yaw - w.yaw))) < 0.08) {
          foot.phase = 'on'; model.body.add(rider.root); rider.root.position.set(0, 0, 0); rider.root.rotation.set(0, 0, 0); return;
        }
      }
    } else if (!panels.current && !photo) {
      const s = Math.sin(foot.camYaw), c = Math.cos(foot.camYaw);
      wx = s * move.y - c * move.x; wz = c * move.y + s * move.x;
    }
    if (foot.seat && (Math.hypot(wx, wz) > 0.4 || move.jump)) foot.seat = null;
    const posture = foot.seat ? (foot.seat.type === 'seat' ? POSTURE.chair : foot.seat.type === 'lie' ? POSTURE.lie : POSTURE.ground) : POSTURE.stand;
    foot.posture = posture;
    let pose;
    if (posture) {
      // glide onto the seat while the body lowers
      if (!foot.seat.here) { w.x += (foot.seat.x - w.x) * Math.min(1, dt * 5); w.z += (foot.seat.z - w.z) * Math.min(1, dt * 5); }
      const yaw = foot.seat.here ? w.yaw : foot.seat.yaw;
      w.yaw += Math.atan2(Math.sin(yaw - w.yaw), Math.cos(yaw - w.yaw)) * Math.min(1, dt * 6);
      w.update(dt, { x: 0, z: 0 }, { ground: floor }); w.vx = w.vz = 0;
      pose = seatPose(posture, foot.seat);
    } else {
      w.update(dt, { x: wx, z: wz }, { run: move.run && foot.phase === 'walk', jump: move.jump && foot.phase === 'walk', colliders: obstacles, ground: floor });
      // don't wander out of reach of the bike
      const far = Math.hypot(w.x - state.x, w.z - state.z);
      if (far > 210) { w.x = state.x + (w.x - state.x) * 210 / far; w.z = state.z + (w.z - state.z) * 210 / far; }
      pose = w.pose();
    }
    rider.root.position.set(w.x, w.y, w.z); rider.root.rotation.set(0, w.yaw, 0);
    const shown = foot.blend(posture, pose, dt, foot.wasPosture || posture ? 0.9 : 0.35);
    foot.wasPosture = posture;
    const act = emote === 'wave' || emote === 'thumbs' || emote === 'laugh' ? emote : holdItem ? (holdItem === 1 ? 'drink' : 'eat') : clock < warmUntil && !posture ? 'warm' : null;
    rider.pose(act ? gesture({ ...shown, chest: shown.chest.clone(), hands: [...shown.hands] }, act, clock) : shown);
    rider.hold(holdItem);
    rider.upper.visible = !(footView === 1);
  }

  // ---------- live mirrors ----------
  const mirrorTarget = new THREE.WebGLRenderTarget(320, 192, { type: THREE.HalfFloatType });
  const rearCam = new THREE.PerspectiveCamera(46, 320 / 192, 0.5, 500);
  let mirrorTick = 0, mirrorLive = false;
  mirrorTarget.texture.wrapS = THREE.RepeatWrapping; mirrorTarget.texture.repeat.x = -1;
  function wireMirrors(on = false) {
    mirrorLive = on;
    for (const m of model.mirrorMats) { m.map = on ? mirrorTarget.texture : null; m.color.set(on ? 0xffffff : 0x55606c); m.needsUpdate = true; }
  }
  function updateMirrors(firstPerson) {
    const want = firstPerson && save.mirrors && save.graphics.reflections >= 2;
    if (want !== mirrorLive) wireMirrors(want);
    if (!want || ++mirrorTick % 3) return;
    rearCam.position.set(state.x, state.y + 0.75, state.z);
    rearCam.lookAt(state.x - Math.sin(state.yaw) * 10, state.y + 0.4, state.z - Math.cos(state.yaw) * 10);
    model.root.visible = false;
    renderer.setRenderTarget(mirrorTarget); renderer.render(scene, rearCam); renderer.setRenderTarget(null);
    model.root.visible = true;
  }

  // ---------- camera ----------
  const head = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 }; // sprung offset of the rider's head
  let lastVy = 0;
  const camPos = new THREE.Vector3(), camAim = new THREE.Vector3(), v = new THREE.Vector3(), aim = new THREE.Vector3();
  let orbit = 0.4, orbitY = 0, shake = 0;
  camPos.set(state.x, state.y + 3, state.z);
  function moveCamera(dt) {
    const look = input.look, f = v.set(Math.sin(state.yaw), 0, Math.cos(state.yaw)).clone();
    if (photo) {
      free.yaw -= look.x; free.pitch = THREE.MathUtils.clamp(free.pitch - look.y, -1.4, 1.4); look.x = look.y = 0;
      const dir = new THREE.Vector3(Math.sin(free.yaw) * Math.cos(free.pitch), Math.sin(free.pitch), Math.cos(free.yaw) * Math.cos(free.pitch));
      const side = new THREE.Vector3(-Math.cos(free.yaw), 0, Math.sin(free.yaw));
      const k = input.key, ahead = (k('KeyW') ? 1 : 0) - (k('KeyS') ? 1 : 0) - input.joy.y, right = (k('KeyD') ? 1 : 0) - (k('KeyA') ? 1 : 0) + input.joy.x;
      free.pos.addScaledVector(dir, ahead * dt * 9).addScaledVector(side, right * dt * 9);
      free.pos.y += ((k('Space') ? 1 : 0) - (k('ShiftLeft') ? 1 : 0)) * dt * 6;
      free.pos.y = Math.max(free.pos.y, T.ground(free.pos.x, free.pos.z).y + 0.4);
      camera.position.copy(free.pos); camera.lookAt(aim.copy(free.pos).add(dir));
      if (camera.fov !== free.fov) { camera.fov = free.fov; camera.updateProjectionMatrix(); csm.updateFrustums(); }
      return;
    }
    const showcase = !started || panels.current === 'garage' || panels.current === 'title';
    if (foot && foot.walker && foot.phase !== 'on' && !showcase) {
      const w = foot.walker, dragging = look.id !== null || Math.abs(look.x) + Math.abs(look.y) > 0.002;
      foot.camYaw -= look.x; foot.camPitch = THREE.MathUtils.clamp(foot.camPitch + look.y, footView ? -1 : -0.25, 1.1); look.x = look.y = 0;
      foot.idle = dragging ? 0 : foot.idle + dt;
      // swing round behind the walker once they have been moving for a while without the player steering the view
      const turn = Math.atan2(Math.sin(w.yaw - foot.camYaw), Math.cos(w.yaw - foot.camYaw));
      if (foot.idle > 1.5 && w.speed > 0.5 && Math.abs(turn) < 2.4) foot.camYaw += turn * Math.min(1, dt * 1.1);
      const low = foot.posture ? (foot.posture === POSTURE.lie ? 0.35 : 0.85) : 1.35;
      foot.eye = (foot.eye ?? low) + (low - (foot.eye ?? low)) * Math.min(1, dt * 4);
      const fx = Math.sin(foot.camYaw), fz = Math.cos(foot.camYaw);
      if (footView === 1) {
        const y = w.y + (foot.posture ? foot.eye + 0.2 : 1.62 + w.hop);
        camera.position.set(w.x + fx * 0.12, y, w.z + fz * 0.12); camPos.copy(camera.position);
        camera.lookAt(camera.position.x + fx * 4, y - Math.sin(foot.camPitch) * 4, camera.position.z + fz * 4);
      } else {
        const tx = w.x, ty = w.y + foot.eye + w.hop * 0.5, tz = w.z;
        let dist = 3.3 * save.camDist;
        // pull in rather than looking through walls
        const walls = scenery.collidersNear(tx, tz);
        for (let d = 0.4; d < dist; d += 0.2) {
          const x = tx - fx * d * Math.cos(foot.camPitch), z = tz - fz * d * Math.cos(foot.camPitch);
          if (walls.some(c => c.r < 0.2 && Math.hypot(x - c.x, z - c.z) < c.r + 0.3)) { dist = Math.max(0.9, d - 0.25); break; }
        }
        v.set(tx - fx * dist * Math.cos(foot.camPitch), ty + 0.1 + dist * Math.sin(foot.camPitch), tz - fz * dist * Math.cos(foot.camPitch));
        v.y = Math.max(v.y, T.ground(v.x, v.z).y + 0.3);
        camPos.lerp(v, 1 - Math.exp(-dt * 10)); camera.position.copy(camPos);
        camera.lookAt(tx + fx * 0.6, ty, tz + fz * 0.6);
      }
      const want = footView ? 70 : 58;
      if (camera.fov !== want) { camera.fov = want; camera.updateProjectionMatrix(); csm.updateFrustums(); }
      return;
    }
    const speed = Math.abs(state.speed);
    let fov = 58 + Math.min(18, speed * 0.36);
    if (showcase) {
      if (look.id === null) orbit += dt * 0.12;
      orbit += look.x; orbitY = THREE.MathUtils.clamp(orbitY + look.y, -0.2, 0.8); look.x = look.y = 0;
      const a = state.yaw + orbit, wide = innerWidth > 600, d = wide ? 3.8 : 4.8;
      camera.position.set(state.x + Math.sin(a) * d, state.y + 0.7 + orbitY * 3, state.z + Math.cos(a) * d);
      camera.position.y = Math.max(camera.position.y, T.ground(camera.position.x, camera.position.z).y + 0.5);
      // aim beside or below the bike so the menu does not cover it
      aim.set(state.x - (wide ? Math.cos(a) * 1.0 : 0), state.y + (wide ? 0.55 : -0.6), state.z + (wide ? Math.sin(a) * 1.0 : 0));
      camera.lookAt(aim); camPos.copy(camera.position); fov = 48;
    } else {
      if (look.id === null) { look.x *= 1 - Math.min(1, dt * 1.6); look.y *= 1 - Math.min(1, dt * 1.6); }
      const yaw = state.yaw - look.x, back = v.set(Math.sin(yaw), 0, Math.cos(yaw));
      if (camMode === 0) {
        // Head on a damped spring: it lags under braking and acceleration and soaks up bumps.
        const k = save.headMotion, jolt = THREE.MathUtils.clamp((state.vy - lastVy) / Math.max(dt, 0.008), -30, 30);
        lastVy = state.vy;
        for (const [axis, push] of [['x', state.lean * 3.2], ['y', -jolt * 0.12], ['z', -state.accel * 0.22]]) {
          head['v' + axis] += (push - head[axis] * 90 - head['v' + axis] * 13) * Math.min(dt, 0.033);
          head[axis] += head['v' + axis] * Math.min(dt, 0.033);
        }
        model.root.updateMatrixWorld(true);
        const local = model.eye.clone();
        local.x -= THREE.MathUtils.clamp(head.x, -0.08, 0.08) * k;
        local.y += THREE.MathUtils.clamp(head.y, -0.07, 0.05) * k;
        local.z += THREE.MathUtils.clamp(head.z, -0.09, 0.07) * k;
        if (save.vibration && speed > 8) {
          const amp = Math.min(speed - 8, 40) * 0.000045 * k * (state.surface === 'asphalt' ? 1 : 2.4);
          local.x += Math.sin(clock * 83) * amp; local.y += Math.sin(clock * 97 + 1) * amp;
        }
        camPos.copy(local).applyMatrix4(model.body.matrixWorld);
        camera.position.copy(camPos);
        // look into the corner, a little down toward the instruments; drag to glance around
        const turn = yaw - state.lean * 0.18 * k;
        camera.lookAt(camPos.x + Math.sin(turn) * 10, camPos.y - 3.7 + state.pitch * 10 - look.y * 9, camPos.z + Math.cos(turn) * 10);
        camera.rotateZ(state.lean * 0.55 * k);
        fov = save.fpFov + Math.min(9, speed * 0.16);
      } else if (camMode === 3) {
        const t = clock * 0.13, side = new THREE.Vector3(-f.z, 0, f.x);
        const want = new THREE.Vector3(state.x, state.y + 1.2 + Math.sin(t * 1.7) * 0.8, state.z).addScaledVector(side, Math.sin(t) * 7).addScaledVector(f, Math.cos(t) * 8);
        want.y = Math.max(want.y, T.ground(want.x, want.z).y + 0.8);
        camPos.lerp(want, 1 - Math.exp(-dt * 2.5)); camera.position.copy(camPos);
        camera.lookAt(state.x, state.y + 0.4, state.z); fov = 45;
      } else {
        const dist = (camMode === 1 ? 5.0 : 3.1) * save.camDist * (1 + THREE.MathUtils.clamp(state.accel * 0.008, -0.08, 0.1)), up = camMode === 1 ? 1.8 : 1.25;
        const want = new THREE.Vector3(state.x - back.x * dist, state.y + up + look.y * 4, state.z - back.z * dist);
        camPos.lerp(want, 1 - Math.exp(-dt * 9));
        // lift above terrain between camera and bike
        for (let i = 1; i <= 4; i++) { const k = i / 4, x = state.x + (camPos.x - state.x) * k, z = state.z + (camPos.z - state.z) * k, g = T.ground(x, z).y + 0.5, y = state.y + 0.4 + (camPos.y - state.y - 0.4) * k; if (y < g) camPos.y += (g - y) / k; }
        camera.position.copy(camPos);
        aim.set(state.x + back.x * 2.5, state.y + 0.55, state.z + back.z * 2.5);
        camAim.lerp(aim, 1 - Math.exp(-dt * 18)); if (camAim.distanceTo(aim) > 8) camAim.copy(aim);
        camera.lookAt(camAim); camera.rotateZ(state.lean * 0.12);
      }
      shake = Math.max(state.crash * 0.08, shake - dt);
      if (shake > 0.001) camera.position.add(v.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(shake));
    }
    if (Math.abs(camera.fov - fov) > 0.05) { camera.fov += (fov - camera.fov) * Math.min(1, dt * 4); camera.updateProjectionMatrix(); csm.updateFrustums(); }
  }

  setLook();
  applyGraphics();

  // ---------- loop ----------
  let last = performance.now(), acc = 0, sendT = 0, hudT = 0, airTime = 0, driftTime = 0, wheelieTime = 0, lastGear = 1, lastSurface = '';
  const screen = new THREE.Vector3(), sunColor = new THREE.Color();
  function frame(now) {
    requestAnimationFrame(frame);
    const cap = save.graphics.fps;
    if (cap && now - last < 1000 / cap - 1.5) return;
    const dt = Math.min(0.1, (now - last) / 1000); last = now; clock += dt;
    fps += (1 / Math.max(dt, 1e-3) - fps) * 0.05;

    if (env.auto) {
      env.time = (env.time + dt * 24 / 1200) % 24;
      if (!net.online && (env.nextWeather -= dt) < 0) { const pool = ['clear', 'clear', 'cloudy', 'lightrain', 'heavyrain', 'fog', 'windy', 'storm']; env.weather = pool[(Math.random() * pool.length) | 0]; env.nextWeather = 90 + Math.random() * 120; }
    }
    const target = WEATHER[env.weather];
    for (const k of ['cover', 'fog', 'rain', 'snow', 'wind']) wx[k] += (target[k] - wx[k]) * Math.min(1, dt * 0.35);
    wx.wet += (target.wet - wx.wet) * Math.min(1, dt * (target.wet > wx.wet ? 0.18 : 0.03));
    U.time.value = clock; U.cloud.value = wx.cover; U.wind.value = wx.wind * (0.8 + 0.2 * Math.sin(clock * 0.7)); U.wet.value = wx.wet; U.snow.value += ((env.weather === 'snow' ? 0.75 : 0) - U.snow.value) * Math.min(1, dt * 0.05);

    // ---- physics ----
    const spec = BIKES[save.look.bike];
    const driving = started && !photo && !panels.current && !layoutOpen;
    input.setMode(foot && foot.phase !== 'on' ? 'walk' : 'drive');
    const raw = driving ? input.read() : { steer: 0, throttle: 0, front: 0, rear: state.speed > 0.5 ? 0.5 : 0, manual: false };
    const inp = foot ? { steer: 0, throttle: 0, front: 0, rear: 0, manual: raw.manual } : raw;
    const world = {
      wet: wx.wet, snow: U.snow.value, windX: env.weather === 'windy' || env.weather === 'storm' ? Math.sin(clock * 0.6) * (state.y > 30 ? 1.6 : 0.5) : 0,
      ground: T.ground, colliders: scenery.collidersNear, fuel: fuel > 0 ? 1 : 0,
    };
    // hard knocks wear the bike until a workshop fixes it
    const bike = save.condition < 1 ? { ...spec, power: spec.power * (0.65 + 0.35 * save.condition) } : spec;
    let shift = inp.shift;
    acc += dt;
    while (acc >= 1 / 120) {
      if (!foot) { step(state, { ...inp, shift }, bike, world, 1 / 120); if (state.impact > 4) state.crash = Math.max(state.crash, Math.min(1.2, state.impact * 0.12)); }
      shift = 0; acc -= 1 / 120;
    }
    if (foot) { state.speed = state.accel = state.slip = 0; state.rpm = 0; }
    if (state.crash > 0.5 && !wasCrash) { save.condition = Math.max(0, save.condition - 0.12); toast(save.condition < 0.5 ? 'The bike is battered. A workshop can repair it.' : 'That hurt the bike a little.'); }
    wasCrash = state.crash > 0.5;
    if (holdItem && clock > holdUntil) holdItem = 0;
    if (state.surface === 'water' && lastSurface !== 'water') audio.splash();
    lastSurface = state.surface;
    if (state.gear !== lastGear) { audio.shift(); lastGear = state.gear; }
    const sp = Math.abs(state.speed);
    if (started) {
      const s = save.stats;
      s.distance += sp * dt;
      driftTime = state.drift ? driftTime + dt : 0; airTime = state.air ? airTime + dt : 0; wheelieTime = state.wheelie > 0 ? wheelieTime + dt : 0;
      s.drift = Math.max(s.drift, driftTime); s.jump = Math.max(s.jump, airTime); s.wheelie = Math.max(s.wheelie, wheelieTime);
      fuel = Math.max(0, fuel - sp * dt / (spec.fuel * 1600) * (spec.type === 'Touring' ? 0.7 : 1) * (0.4 + inp.throttle));
      const atPump = Math.hypot(state.x - 264, state.z + 18) < 12;
      if (atPump && sp < 0.5) {
        if (fuel < 0.98) toast('Refuelled.'); fuel = 1;
        if (!challenge) { challenge = { start: null }; toast('Challenge ready: ride to Cloud Pass.'); }
      }
      if (challenge && challenge.start === null && !atPump) challenge.start = clock;
      if (challenge?.start != null && Math.hypot(state.x - 40, state.z + 390) < 25) {
        const time = clock - challenge.start; challenge = null;
        if (!s.best || time < s.best) s.best = time;
        toast(`Summit in ${time.toFixed(1)} s.`); audio.chime();
      }
      for (const p of T.places) if (!save.found.includes(p.id) && Math.hypot(state.x - p.x, state.z - p.z) < p.r) {
        save.found.push(p.id); persist(save); audio.chime(); toast(`Discovered ${p.name}`);
        const b = BIKES.find(b => b.unlock === save.found.length); if (b) toast(`${b.name} unlocked in the garage.`);
      }
    }
    if (clock > emoteUntil) emote = null;
    // Rider stands on the pegs over rough ground at speed, and in the air.
    const front = state.comp[0];
    bumpiness += (Math.min(1, Math.abs(front - (model.lastComp ?? front)) * 14) - bumpiness) * Math.min(1, dt * 1.5); model.lastComp = front;
    const rough = !['asphalt', 'water'].includes(state.surface) && Math.abs(state.speed) > 7 && BIKES[save.look.bike].offroad > 0.8;
    standing += ((state.air || (rough && bumpiness > 0.12) ? 1 : 0) - standing) * Math.min(1, dt * 4);
    state.stand = standing; state.throttle = inp.throttle; state.clutch = inp.clutch ? 1 : 0; state.brakeLever = inp.front;
    model.place({ ...state, front: inp.front }, emote, clock, foot ? foot.u : null);
    const firstPerson = camMode === 0 && started && !photo && (!foot || (foot.phase === 'on' && foot.u > 0.85)) && !['garage', 'title'].includes(panels.current);
    model.setFirstPerson(firstPerson);
    if (foot) updateFoot(dt);
    else model.rider.hold(0);
    flashT = Math.max(0, flashT - dt);

    // ---- other riders ----
    const riders = [state], others = [];
    const labels = $('#labels');
    for (const [id, p] of net.players) {
      const s = net.sample(p);
      if (!s) continue;
      let r = remotes.get(id);
      if (!r) {
        r = { model: createBike(p), label: h('span'), pos: new THREE.Vector3(), spin: 0, emote: null, until: 0, u: s.foot ? 0 : 1, step: 0 };
        scene.add(r.model.root); labels.append(r.label); remotes.set(id, r);
      }
      s.spin = r.spin += s.speed * dt / BIKES[p.bike].wheel;
      if (clock > r.until) r.emote = null;
            // getting on and off is animated locally whenever a friend's on-foot flag changes
      r.u = Math.max(0, Math.min(1, r.u + dt / MOUNT_TIME * (s.foot ? -1 : 1)));
      const walking = s.foot && r.u === 0, rider = r.model.rider;
      if (walking && rider.root.parent !== scene) { scene.add(rider.root); r.walker = createWalker(s.foot.x, s.foot.z, s.foot.yaw, floor); r.blend = createBlender(); }
      if (!walking && rider.root.parent === scene) { r.model.body.add(rider.root); rider.root.position.set(0, 0, 0); rider.root.rotation.set(0, 0, 0); r.walker = null; }
      r.model.place({ ...s, stand: s.flags & 4 ? 1 : 0, throttle: 0 }, r.emote, clock, r.u < 1 ? r.u : null);
      if (walking) {
        const posture = s.foot.act & 3, item = s.foot.act >> 2, w = r.walker;
        w.follow(dt, s.foot.x, s.foot.z, s.foot.yaw, s.foot.hop, floor);
        if (posture) w.vx = w.vz = 0;
        rider.root.position.set(w.x, w.y, w.z); rider.root.rotation.set(0, w.yaw, 0); rider.upper.visible = true;
        const seat = posture === POSTURE.chair ? scenery.rest.nearest(s.foot.x, s.foot.z, 0.6) : null;
        const shown = r.blend(posture, posture ? seatPose(posture, seat) : w.pose(), dt, posture || r.posture ? 0.9 : 0.35);
        r.posture = posture;
        const act = r.emote === 'wave' || r.emote === 'thumbs' || r.emote === 'laugh' ? r.emote : item ? (item === 1 ? 'drink' : 'eat') : r.warmUntil > clock && !posture ? 'warm' : null;
        rider.pose(act ? gesture({ ...shown, chest: shown.chest.clone(), hands: [...shown.hands] }, act, clock) : shown);
        rider.hold(item);
      } else rider.hold(0);
      r.model.setDetail(Math.hypot(s.x - camera.position.x, s.z - camera.position.z) < 40);
      const here = walking ? { x: rider.root.position.x, y: rider.root.position.y + 0.6, z: rider.root.position.z } : s;
      r.pos.set(s.x, s.y, s.z); r.state = s;
      const blink = r.flashUntil > clock && Math.sin(clock * 25) > 0;
      r.model.mats.head.emissiveIntensity = blink ? 6 : 0.3 + (1 - sky.state.day) * 2;
      r.model.mats.tail.emissiveIntensity = s.flags & 1 ? 3 : 0.6;
      audio.other(id, r.pos, 1400 + (Math.abs(s.speed) % 16) * 420, BIKES[p.bike].type);
      riders.push(s); others.push({ id, x: s.x, z: s.z, leader: id === game.room?.host });
      screen.set(here.x, here.y + 1.6, here.z).project(camera);
      const dist = Math.hypot(s.x - state.x, s.z - state.z);
      r.label.hidden = screen.z > 1 || dist > 180 || photo;
      r.label.style.left = `${(screen.x + 1) / 2 * innerWidth}px`; r.label.style.top = `${(1 - screen.y) / 2 * innerHeight}px`;
      const text = r.sayUntil > clock && save.chatVisible ? r.say : '';
      if (r.label.dataset.k !== p.name + text) { r.label.dataset.k = p.name + text; r.label.replaceChildren(...(text ? [h('em', {}, text)] : []), p.name); }
    }
    for (const id of [...remotes.keys()]) if (!net.players.has(id)) dropRemote(id);

    if (net.online && (sendT += dt) > 1 / 15) {
      sendT = 0;
      const away = foot && foot.phase !== 'on';
      const flags = (inp.front > 0 || inp.rear > 0 ? 1 : 0) | (standing > 0.5 ? 4 : 0) | (state.reset > 0 ? 8 : 0) | (away ? 16 : 0);
      const key = [state.x, state.y, state.z, state.yaw, state.lean, state.pitch, state.steer, state.speed].map(n => Math.round(n * 100) / 100);
      const w = foot?.walker;
      const walk = away ? (w ? [w.x, w.z, w.yaw, w.hop, (foot.posture || 0) + holdItem * 4] : [state.x, state.z, state.yaw, 0, 0]).map(n => Math.round(n * 100) / 100) : [];
      const sig = key.join() + flags + walk.join();
      if (sig !== net.lastSig || clock % 2 < 1 / 15) { net.lastSig = sig; net.send({ t: 's', s: [...key, flags, ...walk] }); }
    }
    state.reset = Math.max(0, (state.reset || 0) - dt);

    // ---- sky and light ----
    const S = sky.update(env.time, wx.cover);
    nextBolt -= dt;
    if (env.weather === 'storm' && nextBolt < 0) { flash = 1; nextBolt = 6 + Math.random() * 14; audio.thunder(); }
    flash = Math.max(0, flash - dt * 3.5);
    const bolt = flash * (Math.sin(clock * 45) > -0.4 ? 1 : 0.2);
    sky.uniforms.uFlash.value = bolt * 0.5;
    sky.uniforms.uSteps.value = [6, 8, 14, 22][save.graphics.volumetric];
    sky.mesh.position.copy(camera.position);
    csm.lightDirection.copy(S.lightDir).negate();
    for (const l of csm.lights) { l.color.copy(S.sunColor); l.intensity = S.intensity; }
    hemi.color.copy(S.zenith).lerp(S.horizon, 0.4).addScalar(0.15); hemi.intensity = 0.25 + S.day * 0.35 + bolt * 4;
    renderer.toneMappingExposure = 1.02 + (1 - S.day) * 0.35;
    if ((envBake -= dt) < 0) {
      envBake = [30, 8, 4, 2][save.graphics.reflections];
      scene.environment = sky.bake(renderer);
    }
    scene.environmentIntensity = (save.graphics.reflections ? 0.75 : 0.5) * (0.35 + S.day * 0.65);
    const night = 1 - S.day;
    const fwd = v.set(Math.sin(state.yaw), 0, Math.cos(state.yaw));
    headlight.intensity = night > 0.3 || wx.fog > 3 ? 220 : 0;
    headlight.position.set(state.x + fwd.x, state.y + 0.5, state.z + fwd.z);
    headlight.target.position.set(state.x + fwd.x * 20, state.y - 1.5, state.z + fwd.z * 20);
    model.mats.head.emissiveIntensity = flashT > 0 && Math.sin(clock * 25) > 0 ? 6 : 0.3 + night * 2.2;
    model.mats.tail.emissiveIntensity = inp.front > 0 || inp.rear > 0 ? 3.5 : 0.6;

    moveCamera(dt);
    camera.updateMatrixWorld();
    model.setDetail(true);
    if (camMode === 0 || firstPerson) model.drawDash({ speed: Math.round(sp * 3.6), gear: state.speed < -0.3 ? 'R' : String(state.gear), rpm: state.rpm, fuel, clock: `${String(Math.floor(env.time)).padStart(2, '0')}:${String(Math.floor(env.time % 1 * 60)).padStart(2, '0')}` });
    scenery.update(camera.position, clock, night);
    scenery.fallUniforms.uLight.value = 0.15 + S.day * 0.85;
    const shared = net.online ? net.now() / 1000 % 100000 : clock;
    wildlife.update(shared, dt, camera.position, riders, env.time, S.day, wx.rain);
    precip.update(camera.position, wx.rain, wx.snow, S.day, save.graphics.foliage > 0.3 ? 1 : 0.4);

    // ---- post ----
    const atm = post.passes.atmosphere.uniforms;
    atm.uProj.value.copy(camera.projectionMatrix); atm.uInvProj.value.copy(camera.projectionMatrixInverse); atm.uCamWorld.value.copy(camera.matrixWorld);
    atm.uCam.value.copy(camera.position); atm.uSunDir.value.copy(S.sunDir);
    atm.uSunColor.value.copy(sunColor.copy(S.sunColor).multiplyScalar(S.day * (1 - wx.cover * 0.8)));
    atm.uFogColor.value.copy(S.horizon).lerp(S.zenith, 0.28).multiplyScalar(0.92).addScalar(bolt * 0.3);
    const dawn = Math.max(0, 1 - Math.abs(S.sunDir.y - 0.12) * 4);
    atm.uDensity.value = wx.fog * (1 + dawn * 0.9); atm.uNoise.value = U.noiseTex.value; atm.uTime.value = clock;
    screen.copy(S.sunDir).multiplyScalar(1000).add(camera.position).project(camera);
    const facing = camera.getWorldDirection(fwd).dot(S.sunDir);
    atm.uSunScreen.value.set((screen.x + 1) / 2, (screen.y + 1) / 2);
    atm.uRays.value = save.graphics.volumetric && facing > 0.2 ? (facing - 0.2) * 1.3 * S.day * (1 - wx.cover * 0.85) * (0.6 + dawn) : 0;
    if (post.passes.grade) post.passes.grade.uniforms.uBlur.value = save.graphics.motionBlur && !photo ? Math.max(0, sp - 18) * 0.0022 : 0;
    if (post.passes.bokeh) {
      post.passes.bokeh.enabled = photo && $('#p-dof').checked;
      post.passes.bokeh.uniforms.focus.value = +$('#p-focus').value;
      post.passes.bokeh.uniforms.aspect.value = camera.aspect;
    }

    audio.update({
      fire: Math.max(0, 1 - scenery.rest.nearestFire(camera.position.x, camera.position.z) / 16),
      cam: camera.position, fwd, dt, rpm: clock < revUntil ? 8000 : state.rpm, throttle: inp.throttle, type: spec.type, riding: started && !foot,
      speed: state.speed, slip: state.slip, surface: state.surface, rain: wx.rain, windy: wx.wind, altitude: Math.min(1, Math.max(0, state.y) / 90),
      nearWater: Math.max(0, 1 - Math.hypot(state.x - T.FALLS.x, state.z - T.FALLS.z) / 70) * 2 + Math.max(0, 1 - T.nearRiver(state.x, state.z).d / 22),
      forest: state.y < 60 ? Math.min(1, scenery.collidersNear(state.x, state.z).length / 6) : 0, day: S.day, dawn,
    });
    updateMirrors(firstPerson);
    post.render();

    if ((hudT += dt) > 0.08 && started) {
      hudT = 0;
      $('#speed').textContent = Math.round(sp * 3.6);
      $('#gear').textContent = state.speed < -0.3 ? 'R' : state.gear;
      $('#speedo').classList.toggle('fp', firstPerson || !!foot);
      updatePrompt();
      $('#surface').textContent = foot ? (foot.phase === 'walk' ? 'On foot · G or 🚶 by the bike to ride' : foot.phase === 'off' ? 'Getting off' : 'Getting on') : `${state.air ? 'airborne' : state.drift ? 'sliding' : state.surface}${wx.wet > 0.4 ? ' · wet' : ''} · fuel ${Math.round(fuel * 100)}%${save.condition < 0.99 ? ` · bike ${Math.round(save.condition * 100)}%` : ''}`;
      const hr = Math.floor(env.time), min = String(Math.floor((env.time % 1) * 60)).padStart(2, '0');
      const lead = net.players.get(game.follow ?? -1);
      const goal = lead && remotes.get(game.follow)?.state ? { ...remotes.get(game.follow).state, label: lead.name } : mark ? { ...mark, label: 'Waypoint' } : null;
      let nav = '';
      if (goal) {
        const d = Math.hypot(goal.x - state.x, goal.z - state.z), rel = Math.atan2(goal.x - state.x, goal.z - state.z) - state.yaw;
        const arrow = ['↑', '↖', '←', '↙', '↓', '↘', '→', '↗'][((Math.round(rel / (Math.PI / 4)) % 8) + 8) % 8];
        nav = ` · ${arrow} ${goal.label} ${Math.round(d)} m`;
      }
      $('#status').textContent = `${WEATHER[env.weather].icon} ${hr}:${min}${net.online ? ` · ${game.room.code} · ${net.players.size + 1} rider${net.players.size ? 's' : ''}` : ''}${nav}`;
      $('#riders').replaceChildren(...others.map(o => h('li', {}, `${net.players.get(o.id)?.name} · ${Math.round(Math.hypot(o.x - state.x, o.z - state.z))} m`)));
      minimap(state, others, mark, save.found);
    }
  }
  // the one context button: what can be done right here
  function updatePrompt() {
    const b = $('#use');
    let text = '';
    if (!panels.current && !photo && !layoutOpen) {
      if (foot?.phase === 'walk') {
        if (foot.seat) text = foot.posture === POSTURE.lie ? 'Get up' : 'Stand up';
        else text = scenery.rest.nearest(foot.walker.x, foot.walker.z)?.label || '';
      } else if (!foot && Math.abs(state.speed) < 0.8) {
        const near = T.nearSite(state.x, state.z);
        if (near.d < T.PAD + 16) text = `${near.site.name} · get off with 🚶 or G`;
      }
    }
    b.hidden = !text;
    const key = foot && !matchMedia('(pointer: coarse)').matches ? save.keys.use.replace('Key', '') + ' · ' : '';
    if (b.dataset.t !== key + text) { b.dataset.t = key + text; b.textContent = key + text; }
    if (text) clearOfButtons(b);
  }
  // The prompt must never sit on top of a touch button the player has moved: lift it until it is clear.
  function clearOfButtons(el) {
    el.style.bottom = '';
    const buttons = [...document.querySelectorAll('#touch .tb')].map(t => t.getBoundingClientRect()).filter(r => r.width);
    for (let i = 0; i < 8; i++) {
      const a = el.getBoundingClientRect();
      const hit = buttons.find(r => a.left < r.right && a.right > r.left && a.top < r.bottom && a.bottom > r.top);
      if (!hit) return;
      el.style.bottom = `${innerHeight - hit.top + 8}px`;
    }
  }
  setInterval(() => persist(save), 8000);
  addEventListener('pagehide', () => persist(save));
  panels.show('title');
  requestAnimationFrame(frame);
  $('#loading').style.opacity = 0;
  setTimeout(() => $('#loading').remove(), 900);
  window.emberpass = { get state() { return state; }, get foot() { return foot; }, debugPeers: () => [...remotes.values()].map(r => ({ walking: !!r.walker, posture: r.posture || 0, speed: r.walker?.speed || 0, x: r.walker?.x, z: r.walker?.z })), input, actions, scenery, sites: T.sites, get fps() { return fps; }, renderer, net, game, env, teleport: (x, z, yaw = 0) => resetBike({ x, z, yaw }) };
}
boot().catch(e => { console.error(e); const p = $('#loading p'); if (p) p.textContent = 'Something went wrong while loading: ' + e.message; });

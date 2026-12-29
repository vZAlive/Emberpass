import * as THREE from 'three';
import './ui/style.css';
import * as T from './world/terrain.js';
import { U, noiseTexture, setupShadows } from './world/materials.js';
import { buildScenery } from './world/scenery.js';
import { createSky, createPrecipitation, WEATHER } from './world/sky.js';
import { createPost } from './world/post.js';
import { BIKES } from './bike/specs.js';
import { createState, step } from './bike/physics.js';
import { createBike, standPose, sitPose } from './bike/model.js';
import { mountPose } from './bike/rider.js';
import { MAP, switchMap } from './world/mapid.js';
import { toggleFullscreen } from './ui/fullscreen.js';
import { createAudio } from './game/audio.js';
import { createNet } from './game/net.js';
import { createInput } from './game/input.js';
import { createWildlife } from './game/wildlife.js';
import { loadSave, persist } from './game/settings.js';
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
  const scenery = buildScenery(scene);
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
  let foot = null, standing = 0, bumpiness = 0;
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
    if (e === 'flash') { r.flashUntil = clock + 1.6; return; }
    r.emote = e; r.until = clock + (e === 'sit' ? 1e9 : 3);
  }
  function doEmote(e) {
    $('#emotes').hidden = true;
    if (e === 'sit') { if (!foot) { actions.foot(); if (!foot) return; } emote = emote === 'sit' ? null : 'sit'; emoteUntil = 1e9; }
    else if (e === 'horn') audio.horn(); else if (e === 'rev') { audio.revBurst(); revUntil = clock + 0.7; } else if (e === 'flash') flashT = 1.6;
    else { emote = e; emoteUntil = clock + 3; }
    net.send({ t: 'emote', e });
  }
  function dropRemote(id) {
    const r = remotes.get(id); if (!r) return;
    if (r.model.rider.root.parent === scene) scene.remove(r.model.rider.root);
    r.model.dispose(); r.label.remove(); audio.dropOther(id); remotes.delete(id);
  }

  // ---------- game actions ----------
  function setLook() {
    model?.dispose();
    model = createBike(save.look); scene.add(model.root);
    foot = null;
    wireMirrors();
    fuel = 1; persist(save);
    net.send({ t: 'profile', ...save.look });
  }
  function resetBike(s) {
    state = createState(s.x, s.z, s.yaw, T.ground(s.x, s.z).y);
    state.reset = 3; emote = null; fuel = 1;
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
    $('#hud').hidden = !started || photo || !!panels.current;
    $('#touch').hidden = !started || photo || !!panels.current;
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
    camera() { camMode = (camMode + 1) % 4; save.view = camMode; persist(save); toast(VIEWS[camMode]); },
    fullscreen() { toggleFullscreen(toast); },
    foot() {
      if (!started || photo) return;
      if (!foot) {
        if (Math.abs(state.speed) > 0.8 || state.air) return toast('Stop the bike before getting off.');
        state.vx = state.vz = 0; emote = null;
        foot = { phase: 'off', u: 1, x: 0, z: 0, yaw: state.yaw, step: 0, stride: 0 };
      } else if (foot.phase === 'walk') {
        const side = { x: state.x + Math.cos(state.yaw) * 0.62, z: state.z - Math.sin(state.yaw) * 0.62 };
        if (Math.hypot(foot.x - side.x, foot.z - side.z) > 3) return toast('Walk back to your bike first.');
        foot.phase = 'on'; model.body.add(model.rider.root); model.rider.root.position.set(0, 0, 0); model.rider.root.rotation.set(0, 0, 0);
      }
    },
    horn() { doEmote('horn'); }, reset: () => { backToRoad(); },
    chat() { if (!net.online) return toast('Chat opens once you are in a room.'); save.chatVisible = true; $('#chat').hidden = false; $('#say').classList.add('open'); $('#say input').focus(); },
    photo() { setPhoto(!photo); }, hud() { save.hud = !save.hud; applyHud(); }, map() { panels.show('maps'); },
    emotes() { $('#emotes').hidden = !$('#emotes').hidden; },
  };
  const input = createInput(save, actions);
  game.input = input;
  const panels = createPanels(game);
  const minimap = createMinimap($('#map'), (x, z) => { game.setMark(x, z); toast('Waypoint set.'); });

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
  function updateFoot(dt, inp) {
    const rider = model.rider;
    if (foot.phase !== 'walk') {
      foot.u += dt / MOUNT_TIME * (foot.phase === 'on' ? 1 : -1);
      if (foot.phase === 'off' && foot.u <= 0) {
        foot.phase = 'walk'; foot.u = 0;
        foot.x = state.x + Math.cos(state.yaw) * 0.62; foot.z = state.z - Math.sin(state.yaw) * 0.62;
        scene.add(rider.root);
      } else if (foot.phase === 'on' && foot.u >= 1) foot = null;
      return;
    }
    const joyWalk = -input.joy.y, forward = THREE.MathUtils.clamp(inp.throttle - inp.front + (Math.abs(joyWalk) > 0.25 ? joyWalk : 0), -0.6, 1);
    const run = input.key('ShiftLeft') || Math.abs(joyWalk) > 0.92;
    const speed = forward * (run ? 4.6 : 1.9);
    foot.yaw -= inp.steer * dt * 2.6;
    let x = foot.x + Math.sin(foot.yaw) * speed * dt, z = foot.z + Math.cos(foot.yaw) * speed * dt;
    for (const c of [...scenery.collidersNear(x, z), { x: state.x, z: state.z, r: 0.45 }]) {
      const d = Math.hypot(x - c.x, z - c.z), min = c.r + 0.25;
      if (d < min && d > 1e-4) { x = c.x + (x - c.x) / d * min; z = c.z + (z - c.z) / d * min; }
    }
    // stay near the bike and out of deep water
    if (Math.hypot(x - state.x, z - state.z) < 60 && T.ground(x, z).y > -0.6) { foot.x = x; foot.z = z; }
    foot.stride += (Math.min(1, Math.abs(speed) / 1.9) - foot.stride) * Math.min(1, dt * 8);
    foot.step += speed * dt * 2.6;
    placeWalker(rider, foot.x, foot.z, foot.yaw);
    rider.pose(emote === 'sit' ? sitPose(clock) : standPose(clock, foot.step, foot.stride, emote));
  }
  function placeWalker(rider, x, z, yaw) {
    rider.root.position.set(x, T.ground(x, z).y, z); rider.root.rotation.set(0, yaw, 0); rider.upper.visible = true;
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
    if (foot && foot.phase === 'walk' && !showcase) {
      if (look.id === null) { look.x *= 1 - Math.min(1, dt * 0.8); look.y *= 1 - Math.min(1, dt * 0.8); }
      const yaw = foot.yaw - look.x, y = model.rider.root.position.y, d = emote === 'sit' ? 2.8 : 3.4;
      const want = v.set(foot.x - Math.sin(yaw) * d, y + 1.75 + look.y * 3, foot.z - Math.cos(yaw) * d);
      want.y = Math.max(want.y, T.ground(want.x, want.z).y + 0.4);
      camPos.lerp(want, 1 - Math.exp(-dt * 8)); camera.position.copy(camPos);
      camera.lookAt(foot.x + Math.sin(yaw) * 1.5, y + (emote === 'sit' ? 0.7 : 1.3), foot.z + Math.cos(yaw) * 1.5);
      if (camera.fov !== 58) { camera.fov = 58; camera.updateProjectionMatrix(); csm.updateFrustums(); }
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
        const dist = (camMode === 1 ? 5.0 : 3.1) * (1 + THREE.MathUtils.clamp(state.accel * 0.008, -0.08, 0.1)), up = camMode === 1 ? 1.8 : 1.25;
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
    const driving = started && !photo && !panels.current;
    const raw = driving ? input.read() : { steer: 0, throttle: 0, front: 0, rear: state.speed > 0.5 ? 0.5 : 0, manual: false };
    const inp = foot ? { steer: 0, throttle: 0, front: 0, rear: 0, manual: raw.manual } : raw;
    if (foot && (raw.throttle > 0.1 || Math.abs(raw.steer) > 0.3) && emote === 'sit') emote = null;
    const world = {
      wet: wx.wet, snow: U.snow.value, windX: env.weather === 'windy' || env.weather === 'storm' ? Math.sin(clock * 0.6) * (state.y > 30 ? 1.6 : 0.5) : 0,
      ground: T.ground, colliders: scenery.collidersNear, fuel: fuel > 0 ? 1 : 0,
    };
    let shift = inp.shift;
    acc += dt;
    while (acc >= 1 / 120) {
      if (!foot) { step(state, { ...inp, shift }, spec, world, 1 / 120); if (state.impact > 4) state.crash = Math.max(state.crash, Math.min(1.2, state.impact * 0.12)); }
      shift = 0; acc -= 1 / 120;
    }
    if (foot) { state.speed = state.accel = state.slip = 0; state.rpm = 0; }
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
    const firstPerson = camMode === 0 && started && !photo && !foot && !['garage', 'title'].includes(panels.current);
    model.setFirstPerson(firstPerson);
    if (foot) updateFoot(dt, raw);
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
      if (s.flags & 2) r.emote = 'sit'; else if (r.emote === 'sit') r.emote = null;
      // getting on and off is animated locally whenever a friend's on-foot flag changes
      r.u = Math.max(0, Math.min(1, r.u + dt / MOUNT_TIME * (s.foot ? -1 : 1)));
      const walking = s.foot && r.u === 0, rider = r.model.rider;
      if (walking && rider.root.parent !== scene) scene.add(rider.root);
      if (!walking && rider.root.parent === scene) { r.model.body.add(rider.root); rider.root.position.set(0, 0, 0); rider.root.rotation.set(0, 0, 0); }
      r.model.place({ ...s, stand: s.flags & 4 ? 1 : 0, throttle: 0 }, r.emote, clock, r.u < 1 ? r.u : null);
      if (walking) {
        const moved = r.foot ? Math.hypot(s.foot.x - r.foot.x, s.foot.z - r.foot.z) : 0;
        r.step += moved * 2.6; r.stride = (r.stride || 0) * 0.85 + Math.min(1, moved / Math.max(dt, 0.001) / 1.9) * 0.15;
        placeWalker(rider, s.foot.x, s.foot.z, s.foot.yaw);
        rider.pose(r.emote === 'sit' ? sitPose(clock) : standPose(clock, r.step, r.stride, r.emote));
      }
      r.foot = s.foot;
      r.model.setDetail(Math.hypot(s.x - camera.position.x, s.z - camera.position.z) < 40);
      const here = s.foot && walking ? { x: s.foot.x, y: rider.root.position.y + 0.6, z: s.foot.z } : s;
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
      const flags = (inp.front > 0 || inp.rear > 0 ? 1 : 0) | (emote === 'sit' ? 2 : 0) | (standing > 0.5 ? 4 : 0) | (state.reset > 0 ? 8 : 0) | (away ? 16 : 0);
      const key = [state.x, state.y, state.z, state.yaw, state.lean, state.pitch, state.steer, state.speed].map(n => Math.round(n * 100) / 100);
      const walk = away ? (foot.phase === 'walk' ? [foot.x, foot.z, foot.yaw] : [state.x, state.z, foot.yaw]).map(n => Math.round(n * 100) / 100) : [];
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
      $('#surface').textContent = foot ? (foot.phase === 'walk' ? 'On foot · G or 🚶 to ride' : 'Getting ' + foot.phase) : `${state.air ? 'airborne' : state.drift ? 'sliding' : state.surface}${wx.wet > 0.4 ? ' · wet' : ''} · fuel ${Math.round(fuel * 100)}%`;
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
  setInterval(() => persist(save), 8000);
  addEventListener('pagehide', () => persist(save));
  panels.show('title');
  requestAnimationFrame(frame);
  $('#loading').style.opacity = 0;
  setTimeout(() => $('#loading').remove(), 900);
  window.emberpass = { get state() { return state; }, get fps() { return fps; }, renderer, net, game, env, teleport: (x, z, yaw = 0) => resetBike({ x, z, yaw }) };
}
boot().catch(e => { console.error(e); const p = $('#loading p'); if (p) p.textContent = 'Something went wrong while loading: ' + e.message; });

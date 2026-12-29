// All sound is synthesised here with WebAudio: no downloaded samples, no licences to track.
export const TRACKS = [
  { name: 'Golden Switchbacks', mood: 'Lo-fi', bpm: 74, root: 53, prog: [[0, 4, 7, 11], [-3, 0, 4, 7], [2, 5, 9, 12], [-5, -1, 2, 5]], drums: true },
  { name: 'Petrichor', mood: 'Lo-fi', bpm: 68, root: 50, prog: [[0, 3, 7, 10], [5, 9, 12, 15], [-2, 2, 5, 9], [3, 7, 10, 14]], drums: true },
  { name: 'Lakeside', mood: 'Ambient', bpm: 46, root: 48, prog: [[0, 7, 14, 16], [-3, 4, 12, 19], [5, 12, 16, 21], [-5, 2, 11, 14]] },
  { name: 'Snow Quiet', mood: 'Ambient', bpm: 40, root: 45, prog: [[0, 7, 10, 14], [-4, 3, 7, 14], [3, 10, 14, 19], [-2, 5, 9, 16]] },
  { name: 'Open Road', mood: 'Drive', bpm: 92, root: 55, prog: [[0, 4, 7, 14], [-5, -1, 2, 9], [-3, 0, 4, 11], [-7, -3, 0, 7]], drums: true },
  { name: 'Night Pass', mood: 'Drive', bpm: 86, root: 52, prog: [[0, 3, 7, 14], [-4, 0, 3, 10], [3, 7, 10, 17], [-2, 2, 5, 12]], drums: true },
];
const hz = m => 440 * 2 ** ((m - 69) / 12);

export function createAudio() {
  let ctx, master, music, sfx, noiseBuf, own, loops = {}, timer, nextBeat = 0, beat = 0;
  const others = new Map();
  const state = { track: 0, playing: false, shuffle: false, repeat: false, musicVol: 0.45, sfxVol: 0.8 };

  const gain = (v, to) => { const g = ctx.createGain(); g.gain.value = v; if (to) g.connect(to); return g; };
  const filter = (type, f, q, to) => { const n = ctx.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = q; n.connect(to); return n; };
  const noise = (to) => { const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = true; s.connect(to); s.start(0, Math.random()); return s; };
  const set = (param, v, k = 0.08) => param.setTargetAtTime(v, ctx.currentTime, k);
  function tone(freq, at, dur, vol, type, to, attack = 0.02, glide) {
    const o = ctx.createOscillator(), g = gain(0, to);
    o.type = type; o.frequency.setValueAtTime(freq, at); if (glide) o.frequency.exponentialRampToValueAtTime(glide, at + dur);
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(vol, at + attack); g.gain.exponentialRampToValueAtTime(0.0008, at + dur);
    o.connect(g); o.start(at); o.stop(at + dur + 0.05);
  }
  function burst(at, dur, vol, type, f, to) {
    const g = gain(0, to), fl = filter(type, f, 0.8, g), s = ctx.createBufferSource(); s.buffer = noiseBuf; s.connect(fl);
    g.gain.setValueAtTime(vol, at); g.gain.exponentialRampToValueAtTime(0.0008, at + dur); s.start(at, Math.random()); s.stop(at + dur + 0.05);
  }
  function engine(out) {
    const vol = gain(0, out), low = filter('lowpass', 600, 2, vol);
    const shaper = ctx.createWaveShaper(); shaper.curve = Float32Array.from({ length: 256 }, (_, i) => Math.tanh((i / 128 - 1) * 2.5)); shaper.connect(low);
    const oscs = [['sawtooth', 1, 0.5], ['square', 0.5, 0.35], ['triangle', 2, 0.2]].map(([type, mul, v]) => { const o = ctx.createOscillator(), g = gain(v, shaper); o.type = type; o.connect(g); o.start(); return { o, mul }; });
    const am = ctx.createOscillator(), depth = gain(0.18); am.connect(depth); depth.connect(vol.gain); am.start(); // exhaust pulse
    return {
      update(rpm, throttle, type, level) {
        const pulses = type === 'Cruiser' || type === 'Adventure' ? 1 : type === 'Dirt' ? 0.75 : type === 'Sport' ? 2 : 1.5;
        const f = rpm / 60 * pulses * (type === 'Cruiser' ? 0.6 : 0.75);
        for (const x of oscs) set(x.o.frequency, f * x.mul, 0.04);
        set(am.frequency, f / 4, 0.05); set(depth.gain, level * 0.05);
        set(low.frequency, 260 + rpm * 0.13 + throttle * 1400, 0.06);
        set(vol.gain, level * (0.1 + throttle * 0.13 + rpm / 90000), 0.08);
      },
      stop() { oscs.forEach(x => x.o.stop()); am.stop(); vol.disconnect(); },
    };
  }

  function playBeat(t) {
    const tr = TRACKS[state.track], spb = 60 / tr.bpm, bar = Math.floor(beat / 4), chord = tr.prog[Math.floor(bar / 2) % 4];
    if (beat % 8 === 0) {
      for (const n of chord) { tone(hz(tr.root + 12 + n), t, spb * 8.4, 0.035, 'triangle', music, spb * 1.5); tone(hz(tr.root + 12 + n) * 1.004, t, spb * 8, 0.02, 'sine', music, spb * 2); }
    }
    if (beat % 4 === 0 || (tr.drums && beat % 4 === 2)) tone(hz(tr.root - 12 + chord[0]), t, spb * 1.8, 0.16, 'sine', music, 0.03);
    if (tr.drums) {
      if (beat % 2 === 0) tone(110, t, 0.22, 0.28, 'sine', music, 0.005, 42); else burst(t, 0.16, 0.09, 'bandpass', 1800, music);
      burst(t + spb / 2 * 1.08, 0.05, 0.035, 'highpass', 7000, music);
      burst(t, 0.04, 0.02, 'highpass', 7000, music);
    }
    for (const half of [0, 0.5]) if (Math.random() < (tr.drums ? 0.34 : 0.22)) {
      const n = chord[(Math.random() * chord.length) | 0] + 24;
      tone(hz(tr.root + n), t + half * spb, spb * (tr.drums ? 1.4 : 4), 0.05, 'sine', music, 0.01);
    }
    beat++;
    if (beat >= 64 && !state.repeat) { beat = 0; api.next(); } else if (beat >= 64) beat = 0;
  }

  const api = {
    state,
    get ready() { return !!ctx; },
    start() { // must be called from a user gesture
      if (ctx) { ctx.resume(); return; }
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      master = gain(0.9, ctx.destination);
      music = gain(state.musicVol, master); sfx = gain(state.sfxVol, master);
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      own = engine(sfx);
      for (const [key, type, f, q] of [['wind', 'bandpass', 500, 0.6], ['rain', 'highpass', 2200, 0.3], ['skid', 'bandpass', 950, 6], ['rough', 'lowpass', 420, 1], ['water', 'bandpass', 800, 0.5], ['leaves', 'bandpass', 2600, 0.5], ['fire', 'lowpass', 320, 0.7]]) {
        const g = gain(0, sfx), fl = filter(type, f, q, g); noise(fl); loops[key] = { g, fl };
      }
      timer = setInterval(() => {
        if (!state.playing || ctx.state !== 'running') { nextBeat = ctx.currentTime + 0.1; return; }
        while (nextBeat < ctx.currentTime + 0.3) { playBeat(Math.max(nextBeat, ctx.currentTime)); nextBeat += 60 / TRACKS[state.track].bpm; }
      }, 90);
    },
    setVolumes(m, s) { state.musicVol = m; state.sfxVol = s; if (ctx) { set(music.gain, m); set(sfx.gain, s); } },
    play(on) { state.playing = on; },
    select(i) { state.track = (i + TRACKS.length) % TRACKS.length; beat = 0; },
    next() { api.select(state.shuffle ? (state.track + 1 + Math.floor(Math.random() * (TRACKS.length - 1))) % TRACKS.length : state.track + 1); },
    prev() { api.select(state.track - 1); },
    horn(pos) {
      if (!ctx) return;
      const to = pos ? api.at(pos) : sfx, t = ctx.currentTime;
      for (const f of [392, 494]) tone(f, t, 0.55, 0.16, 'square', to, 0.01);
    },
    revBurst(pos) { if (!ctx) return; const to = pos ? api.at(pos) : sfx, t = ctx.currentTime; tone(70, t, 0.35, 0.3, 'sawtooth', to, 0.05, 220); tone(220, t + 0.3, 0.5, 0.25, 'sawtooth', to, 0.02, 60); },
    shift() { if (ctx) burst(ctx.currentTime, 0.06, 0.12, 'bandpass', 1400, sfx); },
    splash() { if (ctx) burst(ctx.currentTime, 0.5, 0.25, 'lowpass', 1600, sfx); },
    chime() { if (ctx) [0, 4, 7, 12].forEach((n, i) => tone(hz(76 + n), ctx.currentTime + i * 0.09, 0.9, 0.09, 'sine', sfx, 0.01)); },
    thunder() { if (ctx) { const t = ctx.currentTime + 0.6 + Math.random() * 2; burst(t, 3.5, 0.7, 'lowpass', 140, sfx); burst(t + 0.2, 1.8, 0.3, 'lowpass', 400, sfx); } },
    at(pos) {
      const p = ctx.createPanner(); p.panningModel = 'equalpower'; p.distanceModel = 'inverse'; p.refDistance = 6; p.rolloffFactor = 1.2;
      p.positionX.value = pos.x; p.positionY.value = pos.y; p.positionZ.value = pos.z; p.connect(sfx); return p;
    },
    other(id, pos, rpm, type) {
      if (!ctx) return;
      let o = others.get(id);
      if (!o) { const pan = api.at(pos); o = { pan, e: engine(pan) }; others.set(id, o); }
      set(o.pan.positionX, pos.x, 0.05); set(o.pan.positionY, pos.y, 0.05); set(o.pan.positionZ, pos.z, 0.05);
      o.e.update(rpm, 0.5, type, 1.4);
    },
    dropOther(id) { const o = others.get(id); if (o) { o.e.stop(); o.pan.disconnect(); others.delete(id); } },
    // Called every frame with what the rider and camera are experiencing.
    update(d) {
      if (!ctx) return;
      const l = ctx.listener;
      if (l.positionX) {
        for (const [k, v] of [['positionX', d.cam.x], ['positionY', d.cam.y], ['positionZ', d.cam.z], ['forwardX', d.fwd.x], ['forwardY', d.fwd.y], ['forwardZ', d.fwd.z]]) set(l[k], v, 0.03);
      }
      own.update(d.rpm, d.throttle, d.type, d.riding ? 1 : 0);
      const v = Math.abs(d.speed);
      set(loops.wind.g.gain, Math.min(0.5, v * v * 0.00012) + d.windy * 0.07 + d.altitude * 0.05);
      set(loops.wind.fl.frequency, 300 + v * 14);
      set(loops.rain.g.gain, d.rain * 0.13);
      set(loops.skid.g.gain, d.surface === 'asphalt' ? d.slip * 0.16 : 0);
      set(loops.rough.g.gain, d.surface !== 'asphalt' && d.riding ? Math.min(0.45, v * 0.018) : 0);
      set(loops.water.g.gain, d.nearWater * 0.16);
      set(loops.leaves.g.gain, d.forest * (0.008 + d.windy * 0.022));
      const t = ctx.currentTime;
      set(loops.fire.g.gain, d.fire * 0.22);
      if (d.fire > 0.03 && Math.random() < d.dt * 14) burst(t + Math.random() * 0.05, 0.015 + Math.random() * 0.035, d.fire * (0.03 + Math.random() * 0.12), 'bandpass', 900 + Math.random() * 2600, sfx);
      if (d.day > 0.5 && d.rain < 0.2 && Math.random() < d.dt * (0.5 + d.dawn * 2)) { const f = 2200 + Math.random() * 2400; for (let i = 0; i < 3; i++) tone(f, t + i * 0.13, 0.1, 0.02 + d.dawn * 0.015, 'sine', sfx, 0.01, f * (Math.random() < 0.5 ? 1.3 : 0.75)); }
      if (d.day < 0.35 && d.rain < 0.2 && Math.random() < d.dt * 2.5) for (let i = 0; i < 4; i++) tone(4300, t + i * 0.055, 0.04, 0.008, 'sine', sfx, 0.005);
      if (d.day < 0.15 && d.forest > 0.3 && Math.random() < d.dt * 0.06) { tone(390, t, 0.5, 0.05, 'sine', sfx, 0.1, 340); tone(360, t + 0.7, 0.9, 0.05, 'sine', sfx, 0.1, 300); }
    },
  };
  return api;
}

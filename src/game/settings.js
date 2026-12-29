const KEY = 'emberpass.v1';
export const PRESETS = {
  low: { shadows: 0, texture: 0.6, view: 0.6, foliage: 0.15, volumetric: 0, reflections: 0, aa: 'none', ao: 0, post: false, fps: 30, motionBlur: false },
  medium: { shadows: 1, texture: 0.85, view: 0.8, foliage: 0.5, volumetric: 1, reflections: 1, aa: 'smaa', ao: 0, post: true, fps: 60, motionBlur: false },
  high: { shadows: 2, texture: 1, view: 1, foliage: 1, volumetric: 2, reflections: 2, aa: 'smaa', ao: 1, post: true, fps: 60, motionBlur: false },
  ultra: { shadows: 3, texture: 1.5, view: 1.5, foliage: 1.4, volumetric: 3, reflections: 3, aa: 'msaa', ao: 2, post: true, fps: 0, motionBlur: false },
};
export const DEFAULT_KEYS = { throttle: 'KeyW', brake: 'KeyS', left: 'KeyA', right: 'KeyD', drift: 'Space', frontBrake: 'KeyJ', rearBrake: 'KeyK', clutch: 'ShiftLeft', shiftUp: 'KeyE', shiftDown: 'KeyQ', wheelie: 'KeyX', camera: 'KeyC', horn: 'KeyH', reset: 'KeyR', chat: 'Enter', photo: 'KeyP', hud: 'KeyU', map: 'KeyM', foot: 'KeyG', fullscreen: 'KeyF', run: 'ShiftLeft', jump: 'Space', use: 'KeyE' };
// Keys may be shared between riding and walking, but not within one of them.
export const DRIVE_KEYS = ['drift', 'frontBrake', 'rearBrake', 'clutch', 'shiftUp', 'shiftDown', 'wheelie', 'horn', 'reset'];
export const WALK_KEYS = ['run', 'jump', 'use'];
export const DEFAULT_PAD = { throttle: 7, brake: 6, drift: 0, wheelie: 1, horn: 3, camera: 2, shiftUp: 5, shiftDown: 4, reset: 8, menu: 9, jump: 0, use: 2, foot: 1, run: 10, deadzone: 0.12 };
export const DEFAULT_TOUCH = { size: 1, opacity: 0.75, sensitivity: 1, range: 60, preset: 'default', hand: 'right', joySize: 1, joyMode: 'float', deadzone: 0.06, custom: {} };

export function detectPreset() {
  const touch = matchMedia('(pointer: coarse)').matches, cores = navigator.hardwareConcurrency || 4, mem = navigator.deviceMemory || 4;
  let gpu = '';
  try { const gl = document.createElement('canvas').getContext('webgl2'); gpu = gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL || gl.RENDERER); } catch { /* unknown GPU */ }
  if (/swiftshader|llvmpipe|software/i.test(gpu)) return 'low';
  if (touch) return cores >= 8 && mem >= 6 ? 'medium' : 'low';
  if (/nvidia|rtx|radeon rx|apple m[2-9]/i.test(gpu) && cores >= 8) return 'high';
  return 'medium';
}

export function loadSave() {
  let s = {};
  try { s = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* storage unavailable */ }
  const preset = s.preset || detectPreset();
  return {
    preset, graphics: { ...PRESETS[preset] || PRESETS.medium, ...s.graphics },
    keys: { ...DEFAULT_KEYS, ...s.keys }, pad: { ...DEFAULT_PAD, ...s.pad },
    // older saves used 'right'/'left' for the preset
    touch: { ...structuredClone(DEFAULT_TOUCH), ...s.touch, ...(s.touch?.preset === 'right' || s.touch?.preset === 'left' ? { preset: 'default', hand: s.touch.preset } : {}) },
    invertY: s.invertY ?? false, camDist: s.camDist ?? 1, condition: s.condition ?? 1,
    controls: s.controls || 'simple', hud: s.hud ?? true, chatVisible: s.chatVisible ?? true, camSens: s.camSens ?? 1, view: s.view ?? 0, fpFov: s.fpFov ?? 74, headMotion: s.headMotion ?? 0.7, vibration: s.vibration ?? true, mirrors: s.mirrors ?? true,
    musicVol: s.musicVol ?? 0.45, sfxVol: s.sfxVol ?? 0.8, music: s.music ?? true,
    look: { name: 'Rider' + Math.floor(100 + Math.random() * 900), bike: 0, paint: 0xc8452c, rim: 0x2a2c31, suit: 0x26303c, decal: true, acc: true, helmet: 0, helmetColor: 0xe9e9ee, gloves: 0x5a3720, pants: 0x1c1f26, boots: 0x14110f, backpack: false, ...s.look },
    found: s.found || [], stats: { distance: 0, drift: 0, jump: 0, wheelie: 0, photos: 0, best: 0, ...s.stats },
  };
}
export const persist = save => { try { localStorage.setItem(KEY, JSON.stringify(save)); } catch { /* storage unavailable */ } };

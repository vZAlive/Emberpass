import * as THREE from 'three';
import { U } from './materials.js';

const C = c => new THREE.Color(c);
// Sky keyframes by sun elevation (sine): zenith, horizon, sunlight, sun strength.
const KEYS = [
  [-1.0, '#030716', '#101c38', '#9db4ee', 0.9],
  [-0.14, '#0a1236', '#27305e', '#9db4ee', 0.6],
  [-0.03, '#27306b', '#c25f6e', '#ff7a50', 0.15],
  [0.07, '#41589f', '#ff9a58', '#ff9648', 2.2],
  [0.22, '#2f6cc0', '#f6c98a', '#ffc47e', 3.2],
  [0.55, '#2f6fc4', '#b4d3ec', '#fff1dc', 3.6],
  [1.0, '#2463bd', '#a9cdee', '#fff6ea', 3.8],
];
export const WEATHER = {
  clear: { cover: 0.28, fog: 1, rain: 0, snow: 0, wind: 0.25, wet: 0, label: 'Clear', icon: '☀' },
  cloudy: { cover: 0.72, fog: 1.4, rain: 0, snow: 0, wind: 0.4, wet: 0, label: 'Cloudy', icon: '☁' },
  lightrain: { cover: 0.85, fog: 2.2, rain: 0.35, snow: 0, wind: 0.45, wet: 0.7, label: 'Light rain', icon: '🌦' },
  heavyrain: { cover: 0.97, fog: 3.5, rain: 1, snow: 0, wind: 0.7, wet: 1, label: 'Heavy rain', icon: '🌧' },
  storm: { cover: 1, fog: 3.8, rain: 1, snow: 0, wind: 1.3, wet: 1, label: 'Thunderstorm', icon: '⛈' },
  fog: { cover: 0.6, fog: 9, rain: 0, snow: 0, wind: 0.12, wet: 0.25, label: 'Fog', icon: '🌫' },
  snow: { cover: 0.9, fog: 3, rain: 0, snow: 1, wind: 0.35, wet: 0.15, label: 'Snowfall', icon: '❄' },
  windy: { cover: 0.45, fog: 1, rain: 0, snow: 0, wind: 1.4, wet: 0, label: 'Windy', icon: '🌬' },
};

export function createSky() {
  const uniforms = {
    uZenith: { value: C('#3f76bd') }, uHorizon: { value: C('#f3cf9c') }, uSunColor: { value: C('#ffd09a') },
    uSun: { value: new THREE.Vector3(0, 1, 0) }, uNoise: U.noiseTex, uTime: U.time, uCover: U.cloud,
    uFlash: { value: 0 }, uSteps: { value: 14 }, uDisc: { value: 1 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms, side: THREE.BackSide, depthWrite: false,
    vertexShader: 'varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }',
    fragmentShader: `
      uniform vec3 uZenith, uHorizon, uSunColor, uSun; uniform sampler2D uNoise;
      uniform float uTime, uCover, uFlash, uDisc; uniform int uSteps; varying vec3 vDir;
      float dens(vec3 p, float h){
        vec2 uv = p.xz * 0.00011 + uTime * vec2(0.0016, 0.0006);
        float n = texture2D(uNoise, uv).r * 0.68 + texture2D(uNoise, uv * 3.7 + h * 0.13).g * 0.32;
        float shape = smoothstep(0.0, 0.25, h) * smoothstep(1.0, 0.45, h);
        return clamp((n - (0.76 - uCover * 0.44)) * 3.4, 0.0, 1.0) * shape;
      }
      void main(){
        vec3 d = normalize(vDir);
        float up = max(d.y, 0.0), mu = max(dot(d, uSun), 0.0), day = smoothstep(-0.12, 0.2, uSun.y);
        vec3 col = mix(uHorizon, uZenith, pow(up, 0.45));
        // warm band around the setting or rising sun, plus forward (Mie-like) scattering
        float low = 1.0 - smoothstep(0.0, 0.45, abs(uSun.y));
        col = mix(col, vec3(0.55,0.22,0.55) * max(day, 0.15), low * smoothstep(0.02,0.25,up) * smoothstep(0.55,0.12,up) * (1.0 - mu) * 0.55);
        col += uSunColor * (pow(mu, 8.0) * 0.28 + pow(mu, 64.0) * 0.5) * smoothstep(-0.15, 0.05, uSun.y) * (1.0 - uCover * 0.7);
        float night = 1.0 - day;
        if (night > 0.01 && d.y > 0.0) {
          vec3 cell = floor(d * 260.0); float h = fract(sin(dot(cell, vec3(12.9898,78.233,37.719))) * 43758.5453);
          col += vec3(0.8,0.86,1.0) * step(0.9965, h) * smoothstep(0.5, 0.1, length(fract(d * 260.0) - 0.5)) * night * (0.7 + 0.5 * sin(uTime * 2.0 + h * 90.0)) * 2.0;
          vec3 moon = normalize(vec3(-uSun.x, max(-uSun.y, 0.25), -uSun.z));
          float m = dot(d, moon);
          col += vec3(0.75,0.82,0.95) * (smoothstep(0.99955, 0.9997, m) * 1.6 + pow(max(m,0.0), 300.0) * 0.2) * night;
        }
        col += uSunColor * smoothstep(0.99965, 0.9999, dot(d, uSun)) * 14.0 * uDisc * (1.0 - uCover * 0.85);
        // ray-marched cloud slab
        if (d.y > 0.015) {
          float t0 = 900.0 / d.y, t1 = 1500.0 / d.y, step_ = (t1 - t0) / float(uSteps);
          float trans = 1.0; vec3 acc = vec3(0.0);
          float jit = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898,78.233))) * 43758.5453);
          vec3 amb = mix(uZenith, uHorizon, 0.55) * 0.85 + 0.008;
          vec3 sunLit = uSunColor * (0.25 + 1.2 * pow(mu, 4.0)) * smoothstep(-0.1, 0.1, uSun.y) * (1.0 - uCover * 0.55);
          for (int i = 0; i < 24; i++) {
            if (i >= uSteps || trans < 0.03) break;
            float t = t0 + step_ * (float(i) + jit); vec3 p = d * t; float h = (p.y - 900.0) / 600.0;
            float a = dens(p, h);
            if (a > 0.001) {
              float light = clamp(1.0 - dens(p + uSun * 160.0, h + uSun.y * 0.27) * 0.85, 0.0, 1.0);
              vec3 c = amb * (0.55 + 0.45 * h) + sunLit * light;
              float k = 1.0 - exp(-a * min(step_, 260.0) * 0.008);
              acc += trans * k * c; trans *= 1.0 - k;
            }
          }
          float fade = smoothstep(0.015, 0.16, d.y);
          col = mix(col, col * trans + acc, fade);
        }
        col = mix(col, vec3(dot(col, vec3(0.3,0.55,0.15))), smoothstep(0.7, 1.0, uCover) * 0.65);
        col += uFlash * vec3(0.8,0.85,1.0) * (0.6 + up);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), material);
  mesh.scale.setScalar(2500); mesh.frustumCulled = false; mesh.renderOrder = -1;

  const state = {
    sunDir: new THREE.Vector3(), lightDir: new THREE.Vector3(), sunColor: C('#fff'), horizon: C('#fff'), zenith: C('#fff'),
    intensity: 1, day: 1,
  };
  const a = C('#000'), b = C('#000');
  function update(hour, cover) {
    const ang = (hour - 6) / 24 * Math.PI * 2; // 06:00 rise, 18:00 set
    state.sunDir.set(Math.cos(ang), Math.sin(ang) * 0.82, 0.38 * Math.sin(ang) + 0.3).normalize();
    const e = state.sunDir.y;
    let i = 0; while (i < KEYS.length - 2 && e > KEYS[i + 1][0]) i++;
    const k0 = KEYS[i], k1 = KEYS[i + 1], t = THREE.MathUtils.clamp((e - k0[0]) / (k1[0] - k0[0]), 0, 1);
    const mix = (out, n) => out.copy(a.set(k0[n])).lerp(b.set(k1[n]), t);
    mix(state.zenith, 1); mix(state.horizon, 2); mix(state.sunColor, 3);
    state.intensity = (k0[4] + (k1[4] - k0[4]) * t) * (1 - cover * 0.68);
    state.day = THREE.MathUtils.smoothstep(e, -0.12, 0.2);
    state.horizon.lerp(a.setScalar(state.horizon.r * 0.3 + state.horizon.g * 0.55 + state.horizon.b * 0.15), Math.max(0, cover - 0.6) * 1.6);
    if (e > -0.05) state.lightDir.copy(state.sunDir); else state.lightDir.set(-state.sunDir.x, Math.max(-state.sunDir.y, 0.25), -state.sunDir.z).normalize();
    state.lightDir.y = Math.max(state.lightDir.y, 0.09); state.lightDir.normalize();
    uniforms.uSun.value.copy(state.sunDir);
    uniforms.uZenith.value.copy(state.zenith); uniforms.uHorizon.value.copy(state.horizon); uniforms.uSunColor.value.copy(state.sunColor);
    return state;
  }

  // Image-based lighting: the same sky, baked to a prefiltered environment map.
  const envScene = new THREE.Scene(), envMesh = new THREE.Mesh(mesh.geometry, material);
  envMesh.scale.setScalar(50);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(60, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial());
  floor.position.y = -2; envScene.add(envMesh, floor);
  let pmrem, target;
  function bake(renderer) {
    pmrem ||= new THREE.PMREMGenerator(renderer);
    floor.material.color.set('#3a4028').multiplyScalar(0.15 + state.day * 0.85);
    const steps = uniforms.uSteps.value; uniforms.uSteps.value = 6; uniforms.uDisc.value = 0.05;
    const next = pmrem.fromScene(envScene, 0, 0.1, 200);
    uniforms.uSteps.value = steps; uniforms.uDisc.value = 1;
    target?.dispose(); target = next;
    return target.texture;
  }
  return { mesh, uniforms, state, update, bake };
}

export function createPrecipitation(scene) {
  const make = (count, isRain) => {
    const pos = new Float32Array(count * (isRain ? 6 : 3)), seed = new Float32Array(count * (isRain ? 2 : 1));
    for (let i = 0; i < count; i++) {
      const p = [Math.random() * 60, Math.random() * 30, Math.random() * 60];
      if (isRain) { pos.set([...p, ...p], i * 6); seed.set([0, 1], i * 2); } else { pos.set(p, i * 3); seed[i] = Math.random(); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('tip', new THREE.BufferAttribute(seed, 1));
    const m = new THREE.ShaderMaterial({
      uniforms: { uTime: U.time, uWind: U.wind, uCam: { value: new THREE.Vector3() }, uLight: { value: 1 } },
      transparent: true, depthWrite: false,
      vertexShader: `attribute float tip; uniform float uTime, uWind; uniform vec3 uCam;
        void main(){ vec3 p = position;
          float fall = ${isRain ? '24.0' : '1.8'};
          p.y -= uTime * fall; p.x += uTime * uWind * ${isRain ? '4.0' : '2.0'} ${isRain ? '' : '+ sin(uTime + tip * 40.0) * 1.2'};
          vec3 box = vec3(60.0, 30.0, 60.0);
          p = mod(p - uCam + box * 0.5, box) + uCam - box * 0.5;
          ${isRain ? 'p.y += tip * 0.7; p.x -= tip * uWind * 0.12;' : ''}
          vec4 mv = modelViewMatrix * vec4(p,1.0); gl_Position = projectionMatrix * mv; gl_PointSize = clamp(90.0 / -mv.z, 1.0, 7.0); }`,
      fragmentShader: `uniform float uLight; void main(){
          ${isRain ? '' : 'if (length(gl_PointCoord - 0.5) > 0.5) discard;'}
          gl_FragColor = vec4(vec3(0.75,0.82,0.92) * uLight, ${isRain ? '0.38' : '0.85'}); }`,
    });
    const obj = isRain ? new THREE.LineSegments(g, m) : new THREE.Points(g, m);
    obj.frustumCulled = false; obj.visible = false; scene.add(obj);
    return obj;
  };
  const rain = make(7000, true), snow = make(5000, false);
  return {
    update(cam, rainAmt, snowAmt, day, detail) {
      const set = (o, amt, per) => {
        o.visible = amt > 0.02;
        o.geometry.setDrawRange(0, Math.floor(o.geometry.attributes.position.count / per * amt * detail) * per);
        o.material.uniforms.uCam.value.copy(cam);
        o.material.uniforms.uLight.value = 0.2 + day * 0.8;
      };
      set(rain, rainAmt, 2); set(snow, snowAmt, 1);
    },
  };
}

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';

// One screen-space pass: ray-marched height fog with sun scattering, and light shafts.
const Atmosphere = {
  uniforms: {
    tDiffuse: { value: null }, tDepth: { value: null }, uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() },
    uCam: { value: new THREE.Vector3() }, uSunDir: { value: new THREE.Vector3() }, uSunColor: { value: new THREE.Color() },
    uFogColor: { value: new THREE.Color() }, uDensity: { value: 1 }, uSunScreen: { value: new THREE.Vector2() }, uRays: { value: 0 },
    uNoise: { value: null }, uTime: { value: 0 }, uSteps: { value: 8 }, uAO: { value: 0 }, uProj: { value: new THREE.Matrix4() },
  },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse, tDepth, uNoise; uniform mat4 uInvProj, uCamWorld; uniform vec3 uCam, uSunDir, uSunColor, uFogColor;
    uniform float uDensity, uRays, uTime; uniform vec2 uSunScreen; uniform int uSteps, uAO; uniform mat4 uProj; varying vec2 vUv;
    vec3 viewAt(vec2 uv){ vec4 p = uInvProj * vec4(uv * 2.0 - 1.0, texture2D(tDepth, uv).x * 2.0 - 1.0, 1.0); return p.xyz / p.w; }
    // screen-space ambient occlusion from the depth buffer
    float occlusion(vec3 p, float jit){
      vec3 n = normalize(cross(dFdx(p), dFdy(p)));
      float occ = 0.0, radius = 1.1;
      for (int i = 0; i < 16; i++) {
        if (i >= uAO) break;
        float k = (float(i) + 0.5) / float(uAO), a = float(i) * 2.399 + jit * 6.283;
        vec3 q = p + vec3(cos(a), sin(a), 0.0) * radius * k + n * radius * 0.35 * k;
        vec4 c = uProj * vec4(q, 1.0);
        vec3 d = viewAt(c.xy / c.w * 0.5 + 0.5) - p;
        float len = length(d);
        occ += max(dot(n, d / (len + 1e-4)) - 0.12, 0.0) * smoothstep(radius * 2.0, 0.0, len);
      }
      return clamp(1.0 - occ / float(uAO) * 2.2, 0.0, 1.0);
    }
    void main(){
      vec3 col = texture2D(tDiffuse, vUv).rgb;
      float depth = texture2D(tDepth, vUv).x;
      vec4 v = uInvProj * vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0); v /= v.w;
      vec3 world = (uCamWorld * v).xyz, ray = world - uCam;
      float len = length(ray); vec3 dir = ray / len;
      float jit = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898,78.233))) * 43758.5453);
      if (uAO > 0 && depth < 0.99999 && len < 120.0) col *= mix(occlusion(v.xyz, jit), 1.0, smoothstep(60.0, 120.0, len));
      float march = min(len, 900.0), dt = march / float(uSteps), optical = 0.0;
      for (int i = 0; i < 24; i++) {
        if (i >= uSteps) break;
        vec3 p = uCam + dir * dt * (float(i) + jit);
        float h = exp(-max(p.y - 4.0, 0.0) / 34.0);
        float wisp = texture2D(uNoise, p.xz * 0.0028 + uTime * vec2(0.004, 0.0018)).r;
        optical += h * (0.25 + wisp * wisp * 2.6) * dt;
      }
      float amount = 1.0 - exp(-(optical * 0.0005 + len * 0.00008) * uDensity);
      if (depth >= 0.99999) amount *= 1.0 - smoothstep(0.0, 0.22, dir.y);
      vec3 fog = uFogColor + uSunColor * pow(max(dot(dir, uSunDir), 0.0), 6.0) * 0.55;
      col = mix(col, fog, clamp(amount, 0.0, 0.97));
      if (uRays > 0.001) {
        vec2 uv = vUv, delta = (uSunScreen - vUv) / 40.0; float light = 0.0, w = 1.0;
        uv += delta * jit;
        for (int i = 0; i < 40; i++) {
          uv += delta;
          vec2 q = clamp(uv, 0.0, 1.0);
          light += step(0.99999, texture2D(tDepth, q).x) * w * smoothstep(0.45, 0.0, length((q - uSunScreen) * vec2(1.7, 1.0)));
          w *= 0.965;
        }
        col += uSunColor * light / 40.0 * uRays;
      }
      gl_FragColor = vec4(col, 1.0);
    }`,
};
const Grade = {
  uniforms: { tDiffuse: { value: null }, uBlur: { value: 0 } },
  vertexShader: Atmosphere.vertexShader,
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uBlur; varying vec2 vUv;
    void main(){ vec2 c = vUv - 0.5; vec3 col = texture2D(tDiffuse, vUv).rgb;
      if (uBlur > 0.001) { // radial speed blur, stronger at the edges
        for (int i = 1; i < 8; i++) col += texture2D(tDiffuse, vUv - c * uBlur * dot(c,c) * float(i) / 7.0).rgb;
        col /= 8.0; }
      float l = dot(col, vec3(0.299,0.587,0.114));
      col = mix(vec3(l), col, 1.08);
      col *= mix(vec3(0.95,0.99,1.07), vec3(1.05,1.0,0.94), smoothstep(0.2,0.8,l));
      col *= 1.0 - dot(c,c) * 0.45;
      gl_FragColor = vec4(col, 1.0); }`,
};

export function createPost(renderer, scene, camera) {
  let composer, passes = {}, depthTarget;
  const size = new THREE.Vector2();
  function build(g) {
    composer?.dispose(); depthTarget?.dispose();
    Object.values(passes).forEach(p => p.dispose?.());
    passes = {};
    renderer.getDrawingBufferSize(size);
    const target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: g.aa === 'msaa' ? 4 : 0 });
    composer = new EffectComposer(renderer, target);
    // The scene is drawn once into its own target so later passes can read its depth.
    depthTarget = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: g.aa === 'msaa' ? 4 : 0, depthTexture: new THREE.DepthTexture(size.x, size.y) });
    const atmosphere = new ShaderPass(Atmosphere);
    atmosphere.render = function (r, write) {
      r.setRenderTarget(depthTarget); r.clear(); r.render(scene, camera);
      this.uniforms.tDiffuse.value = depthTarget.texture; this.uniforms.tDepth.value = depthTarget.depthTexture;
      r.setRenderTarget(this.renderToScreen ? null : write); this._fsQuad.render(r);
    };
    atmosphere.needsSwap = true;
    composer.addPass(atmosphere); passes.atmosphere = atmosphere;
    atmosphere.uniforms.uSteps.value = [4, 6, 10, 18][g.volumetric];
    atmosphere.uniforms.uAO.value = [0, 8, 16][g.ao];
    if (g.post) { passes.bloom = new UnrealBloomPass(size.clone().multiplyScalar(0.5), 0.32, 0.5, 0.92); composer.addPass(passes.bloom); }
    passes.bokeh = new BokehPass(scene, camera, { focus: 8, aperture: 0.0006, maxblur: 0.008 });
    passes.bokeh.enabled = false; composer.addPass(passes.bokeh);
    composer.addPass(passes.output = new OutputPass());
    if (g.post) { composer.addPass(passes.grade = new ShaderPass(Grade)); }
    if (g.aa === 'smaa') composer.addPass(passes.smaa = new SMAAPass());
    composer.setPixelRatio(1); composer.setSize(size.x, size.y);
  }
  return { build, render: () => composer.render(), get passes() { return passes; } };
}

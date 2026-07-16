/* ============================================================================
   TEN BILLION YEARS — a scroll-driven cosmic short film
   Engine: Three.js (WebGL) + Web Audio API, zero build step.
   Everything is driven by a single smoothed scroll value in [0,1] so the
   timeline is fully scrubbable (scroll up to run time backwards).
   ========================================================================== */

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

window.__booted = true; // signals the boot watchdog that the module loaded

/* ---------------------------------------------------------------- device --- */
const MOBILE = matchMedia('(max-width: 860px)').matches ||
  ('ontouchstart' in window && matchMedia('(pointer: coarse)').matches);
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const Q = (MOBILE ? 0.5 : 1) * (REDUCED ? 0.72 : 1);      // global quality scalar
const DPR = Math.min(window.devicePixelRatio || 1, MOBILE ? 1.5 : 2);

const N_STARS = Math.round(6500 * Q);
const N_NEB   = Math.round(16000 * Q);
const N_GAL   = Math.round(36000 * Q);
const N_SHOCK = Math.round(3200 * Q);
const N_DUST  = Math.round(5200 * Q);

/* ---------------------------------------------------------------- math ------ */
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = t => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const smoother = t => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * t * (t * (t * 6 - 15) + 10));
const smoothstep = (e0, e1, x) => smooth(clamp((x - e0) / (e1 - e0), 0, 1));
const gauss = (x, mu, sig) => Math.exp(-((x - mu) * (x - mu)) / (2 * sig * sig));
const rand = (a, b) => a + Math.random() * (b - a);
const TAU = Math.PI * 2;

// scalar keyframe track: keys = [{p, v}] sorted by p; clamps to endpoints.
function kfS(p, keys) {
  if (p <= keys[0].p) return keys[0].v;
  const last = keys[keys.length - 1];
  if (p >= last.p) return last.v;
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i], b = keys[i + 1];
    if (p >= a.p && p <= b.p) return lerp(a.v, b.v, smoother((p - a.p) / (b.p - a.p)));
  }
  return last.v;
}
// Vector3 keyframe track: keys = [{p, v:[x,y,z]}]
function kfV(p, keys, out) {
  out = out || new THREE.Vector3();
  if (p <= keys[0].p) return out.set(keys[0].v[0], keys[0].v[1], keys[0].v[2]);
  const last = keys[keys.length - 1];
  if (p >= last.p) return out.set(last.v[0], last.v[1], last.v[2]);
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i], b = keys[i + 1];
    if (p >= a.p && p <= b.p) {
      const e = smoother((p - a.p) / (b.p - a.p));
      return out.set(lerp(a.v[0], b.v[0], e), lerp(a.v[1], b.v[1], e), lerp(a.v[2], b.v[2], e));
    }
  }
  return out.set(last.v[0], last.v[1], last.v[2]);
}
// color keyframe track: keys = [{p, c:'#rrggbb'}] -> writes THREE.Color
const _ca = new THREE.Color(), _cb = new THREE.Color();
function kfC(p, keys, out) {
  out = out || new THREE.Color();
  if (p <= keys[0].p) return out.set(keys[0].c);
  const last = keys[keys.length - 1];
  if (p >= last.p) return out.set(last.c);
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i], b = keys[i + 1];
    if (p >= a.p && p <= b.p) {
      _ca.set(a.c); _cb.set(b.c);
      return out.copy(_ca).lerp(_cb, smoother((p - a.p) / (b.p - a.p)));
    }
  }
  return out.set(last.c);
}

/* ------------------------------------------------------- accent (for CSS) --- */
const ACC = [
  { p: 0.00, c: '#5566aa' }, { p: 0.13, c: '#6d6cd8' }, { p: 0.24, c: '#8a67d0' },
  { p: 0.36, c: '#7fb4ff' }, { p: 0.48, c: '#ffe6b0' }, { p: 0.60, c: '#ff9a5a' },
  { p: 0.715, c: '#ff6a4d' }, { p: 0.805, c: '#ffffff' }, { p: 0.905, c: '#ffcf9a' },
  { p: 1.00, c: '#ffe1c4' }
];
const _accColor = new THREE.Color();
function accentCss(p) {
  kfC(p, ACC, _accColor);
  return 'rgb(' + Math.round(_accColor.r * 255) + ',' + Math.round(_accColor.g * 255) + ',' + Math.round(_accColor.b * 255) + ')';
}

/* -------------------------------------------------------------- eras -------- */
function eraAt(p) {
  if (p < 0.06) return 'before the beginning';
  if (p < 0.18) return 'the molecular cloud';
  if (p < 0.30) return 'gravitational collapse';
  if (p < 0.42) return 'a galaxy, turning';
  if (p < 0.54) return 'ignition · first light';
  if (p < 0.66) return 'main sequence → red giant';
  if (p < 0.77) return 'the fuel runs out';
  if (p < 0.88) return 'supernova';
  return 'you';
}

/* =========================================================================
   GLSL — one reusable point-sprite program powers every particle system.
   Supports a position->target morph, idle drift, twinkle, size attenuation.
   ========================================================================= */
const POINT_VERT = `
precision mediump float;
attribute float aSize;
attribute vec3  aColor;
attribute vec3  aTarget;
attribute float aSeed;
uniform float uTime, uMorph, uPixel, uSize, uTwinkle, uDrift;
varying vec3  vColor;
varying float vFade;
void main() {
  vColor = aColor;
  vec3 pos = mix(position, aTarget, uMorph);
  float s = aSeed * 6.2831853;
  pos += vec3(sin(uTime*0.30 + s), cos(uTime*0.27 + s*1.3), sin(uTime*0.23 + s*0.7))
         * uDrift * (1.0 - uMorph);
  vec4 mv = modelViewMatrix * vec4(pos, 1.0);
  float depth = max(-mv.z, 1.0);
  float tw = 1.0;
  if (uTwinkle > 0.5) tw = 0.55 + 0.45 * sin(uTime*1.7 + s);
  gl_PointSize = clamp(aSize * uSize * uPixel * (320.0 / depth) * tw, 0.0, 64.0);
  vFade = 1.0 - smoothstep(1300.0, 2800.0, depth);
  gl_Position = projectionMatrix * mv;
}`;

const POINT_FRAG = `
precision mediump float;
varying vec3  vColor;
varying float vFade;
uniform float uOpacity;
void main() {
  float r = length(gl_PointCoord - 0.5);
  float a = pow(smoothstep(0.5, 0.02, r), 1.6);
  if (a < 0.004) discard;
  gl_FragColor = vec4(vColor, a * uOpacity * vFade);
}`;

function makePointsMaterial(opts) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime:    { value: 0 },
      uMorph:   { value: 0 },
      uPixel:   { value: DPR },
      uSize:    { value: opts.size || 1 },
      uTwinkle: { value: opts.twinkle ? 1 : 0 },
      uDrift:   { value: opts.drift || 0 },
      uOpacity: { value: 0 }
    },
    vertexShader: POINT_VERT,
    fragmentShader: POINT_FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending
  });
}

// attaches aSize/aColor/aTarget/aSeed the shader expects
function finishPointsGeometry(geo, pos, col, tgt, size, seed) {
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aTarget', new THREE.BufferAttribute(tgt, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
}

/* --- plasma noise, shared by the star surface shader --- */
const NOISE_GLSL = `
float hash(vec3 p){ p = fract(p*0.3183099 + 0.1); p *= 17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float noise(vec3 x){
  vec3 p = floor(x), f = fract(x); f = f*f*(3.0-2.0*f);
  return mix(mix(mix(hash(p+vec3(0,0,0)),hash(p+vec3(1,0,0)),f.x),
                 mix(hash(p+vec3(0,1,0)),hash(p+vec3(1,1,0)),f.x),f.y),
             mix(mix(hash(p+vec3(0,0,1)),hash(p+vec3(1,0,1)),f.x),
                 mix(hash(p+vec3(0,1,1)),hash(p+vec3(1,1,1)),f.x),f.y),f.z);
}
float fbm(vec3 p){ float v=0.0,a=0.5; for(int i=0;i<5;i++){ v+=a*noise(p); p*=2.02; a*=0.5; } return v; }`;

const STAR_VERT = `
precision highp float;
varying vec3 vPos; varying vec3 vNormal; varying vec3 vWorld;
void main(){
  vPos = position;
  vNormal = normalize(normalMatrix * normal);
  vWorld = (modelMatrix * vec4(position,1.0)).xyz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);
}`;

const STAR_FRAG = `
precision highp float;
${NOISE_GLSL}
varying vec3 vPos; varying vec3 vNormal; varying vec3 vWorld;
uniform float uTime, uIntensity, uFlicker, uSeed;
uniform vec3  uColorA, uColorB;
void main(){
  vec3 dir = normalize(vPos);
  float n  = fbm(dir*3.5 + vec3(uTime*0.15, uTime*0.10, uSeed));
  float n2 = fbm(dir*8.0 - vec3(0.0, uTime*0.22, 0.0));
  float t  = clamp(n*0.7 + n2*0.45, 0.0, 1.0);
  vec3 col = mix(uColorB, uColorA, t);
  col += pow(t, 3.0) * uColorA * 0.6;                       // bright granules
  vec3 V = normalize(cameraPosition - vWorld);
  float fres = pow(1.0 - max(dot(normalize(vNormal), V), 0.0), 2.4);
  col += fres * uColorA * 1.5;                              // limb glow
  float flick = 1.0 + uFlicker * (sin(uTime*13.0)*0.5 + sin(uTime*7.3+1.7)*0.5) * 0.5;
  col *= uIntensity * flick;
  gl_FragColor = vec4(col, 1.0);
}`;

const GLOW_VERT = `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`;

const GLOW_FRAG = `
precision mediump float;
varying vec2 vUv;
uniform vec3 uColor; uniform float uOpacity;
void main(){
  float d = distance(vUv, vec2(0.5));
  float a = pow(smoothstep(0.5, 0.0, d), 2.3);
  gl_FragColor = vec4(uColor, 1.0) * a * uOpacity;
}`;

/* =========================================================================
   AUDIO — fully procedural (no asset files). A slow drone of sine "voices"
   that transposes and warms as the star is born, turns dissonant as the fuel
   fails, detonates on the supernova, and resolves for "you".
   ========================================================================= */
class AudioEngine {
  constructor() { this.ready = false; this.muted = false; this.started = false; }

  init() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    const ctx = this.ctx = new AC();

    // master chain: bus -> compressor(limiter) -> destination
    this.master = ctx.createGain();
    this.master.gain.value = 0.0001;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 24; comp.ratio.value = 12;
    comp.attack.value = 0.004; comp.release.value = 0.25;
    this.master.connect(comp); comp.connect(ctx.destination);

    // convolution reverb for a sense of vast space
    this.reverbIn = ctx.createGain();
    const conv = ctx.createConvolver();
    conv.buffer = this._impulse(3.4, 2.6);
    const wet = ctx.createGain(); wet.gain.value = 0.34;
    this.reverbIn.connect(conv); conv.connect(wet); wet.connect(this.master);

    // shared white-noise buffer (shimmer + supernova)
    this.noise = this._noise(2.0);

    // tremolo LFO modulates the master (depth grows when the fuel fails)
    this.tremDepth = ctx.createGain(); this.tremDepth.gain.value = 0.0;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 5.2;
    lfo.connect(this.tremDepth); this.tremDepth.connect(this.master.gain);
    lfo.start();

    // sine voices: C2 G2 C3 G3 C4 — a stack of fifths/octaves
    const notes = [65.41, 98.0, 130.81, 196.0, 261.63];
    this.voices = notes.map(f => {
      const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f;
      const g = ctx.createGain(); g.gain.value = 0.0001;
      o.connect(g); g.connect(this.master); g.connect(this.reverbIn);
      o.start();
      return { o, g, base: f };
    });

    // airy high shimmer (band-limited noise) for the cloud / galaxy
    const sh = ctx.createBufferSource(); sh.buffer = this.noise; sh.loop = true;
    const shf = ctx.createBiquadFilter(); shf.type = 'bandpass';
    shf.frequency.value = 2600; shf.Q.value = 0.7;
    this.shimmer = ctx.createGain(); this.shimmer.gain.value = 0.0001;
    sh.connect(shf); shf.connect(this.shimmer); this.shimmer.connect(this.master);
    sh.start();

    this.ready = true;
    return true;
  }

  _noise(sec) {
    const len = Math.floor(this.ctx.sampleRate * sec);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }
  _impulse(sec, decay) {
    const len = Math.floor(this.ctx.sampleRate * sec);
    const buf = this.ctx.createBuffer(2, len, this.ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
    return buf;
  }

  start() {
    if (!this.ready || this.started) return;
    this.started = true;
    if (this.ctx.state === 'suspended') this.ctx.resume();
    this.master.gain.setTargetAtTime(this.muted ? 0.0001 : 0.5, this.ctx.currentTime, 1.4);
  }

  setMuted(m) {
    this.muted = m;
    if (this.ready && this.started)
      this.master.gain.setTargetAtTime(m ? 0.0001 : 0.5, this.ctx.currentTime, 0.25);
  }

  boom() {
    if (!this.ready) return;
    const ctx = this.ctx, t = ctx.currentTime;
    // sub drop
    const o = ctx.createOscillator(); o.type = 'sine';
    const g = ctx.createGain();
    o.frequency.setValueAtTime(120, t); o.frequency.exponentialRampToValueAtTime(26, t + 0.95);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.95, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.7);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + 1.8);
    // noise blast through reverb
    const src = ctx.createBufferSource(); src.buffer = this.noise;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 0.5;
    bp.frequency.setValueAtTime(1400, t); bp.frequency.exponentialRampToValueAtTime(180, t + 0.9);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.85, t); ng.gain.exponentialRampToValueAtTime(0.0001, t + 1.3);
    src.connect(bp); bp.connect(ng); ng.connect(this.reverbIn); ng.connect(this.master);
    src.start(t); src.stop(t + 1.4);
    // bright ringing cluster that decays into "you"
    [523.25, 659.25, 784.0].forEach((f, i) => {
      const oo = ctx.createOscillator(); oo.type = 'sine'; oo.frequency.value = f;
      const gg = ctx.createGain();
      gg.gain.setValueAtTime(0.0001, t + 0.03);
      gg.gain.exponentialRampToValueAtTime(0.12, t + 0.08 + i * 0.02);
      gg.gain.exponentialRampToValueAtTime(0.0001, t + 2.6);
      oo.connect(gg); gg.connect(this.reverbIn); oo.start(t); oo.stop(t + 2.7);
    });
  }

  update(p) {
    if (!this.ready || !this.started) return;
    const ctx = this.ctx, t = ctx.currentTime, tc = 0.12;
    const on = smoothstep(0.03, 0.12, p);

    // per-voice loudness envelope across the film
    const vol = [
      on * (0.16 + 0.10 * gauss(p, 0.20, 0.10) - 0.06 * smoothstep(0.9, 1.0, p)), // C2 drone
      on * (0.05 + 0.14 * smoothstep(0.16, 0.34, p)),                              // G2
      on * (0.03 + 0.13 * smoothstep(0.30, 0.46, p)),                              // C3
      on * (0.02 + 0.16 * smoothstep(0.42, 0.56, p)),                              // G3
      on * (0.02 + 0.18 * smoothstep(0.44, 0.60, p) + 0.10 * smoothstep(0.9, 1.0, p)) // C4
    ];
    const fuel = smoothstep(0.66, 0.78, p) * (1.0 - smoothstep(0.80, 0.86, p)); // dissonance window
    const you  = smoothstep(0.9, 0.98, p);
    this.voices.forEach((v, i) => {
      let g = vol[i] * (1.0 - 0.5 * gauss(p, 0.80, 0.02)); // duck under the boom
      v.g.gain.setTargetAtTime(Math.max(g, 0.0001), t, tc);
      // detune during collapse of the fuel; warm/settle for "you"
      const wob = fuel * (Math.sin(t * 6.0 + i) * 0.045);
      const warm = you * (i === 2 ? 0.0 : 0) ; // (kept intervals pure for the resolve)
      v.o.frequency.setTargetAtTime(v.base * (1.0 + wob + warm), t, 0.08);
    });

    // shimmer strongest in cloud + galaxy, gone by the giant
    const sh = on * (0.05 * gauss(p, 0.12, 0.06) + 0.06 * gauss(p, 0.36, 0.06));
    this.shimmer.gain.setTargetAtTime(Math.max(sh, 0.0001), t, tc);

    // tremolo depth rises as the star becomes unstable
    this.tremDepth.gain.setTargetAtTime(0.28 * fuel, t, tc);
  }
}

/* =========================================================================
   VISUAL LAYERS
   ========================================================================= */

/* --- distant starfield: always present, gives parallax + depth ---------- */
function buildStarfield() {
  const n = N_STARS;
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
  const tgt = new Float32Array(n * 3), size = new Float32Array(n), seed = new Float32Array(n);
  const c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    // random direction on a shell far from origin
    const u = Math.random() * 2 - 1, th = Math.random() * TAU, r = rand(420, 1500);
    const s2 = Math.sqrt(1 - u * u);
    const x = r * s2 * Math.cos(th), y = r * u, z = r * s2 * Math.sin(th);
    pos[i * 3] = tgt[i * 3] = x; pos[i * 3 + 1] = tgt[i * 3 + 1] = y; pos[i * 3 + 2] = tgt[i * 3 + 2] = z;
    // mostly cool white, a scatter of warm giants
    const warm = Math.random() < 0.16;
    c.setHSL(warm ? rand(0.05, 0.1) : rand(0.55, 0.66), warm ? 0.6 : 0.4, rand(0.6, 0.9));
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    size[i] = rand(0.5, 2.4) * (warm ? 1.6 : 1); seed[i] = Math.random();
  }
  const geo = new THREE.BufferGeometry();
  finishPointsGeometry(geo, pos, col, tgt, size, seed);
  const mat = makePointsMaterial({ size: 1, twinkle: true, drift: 0 });
  const mesh = new THREE.Points(geo, mat); mesh.frustumCulled = false;
  return {
    mesh,
    update(p, time) {
      mat.uniforms.uTime.value = time;
      mesh.rotation.y = time * 0.006;
      // bright field, but dip hard through the supernova flash so the flash reads
      mat.uniforms.uOpacity.value = 0.85 - 0.62 * gauss(p, 0.80, 0.02);
    }
  };
}

/* --- molecular cloud that collapses into a dense core ------------------- */
function buildNebula() {
  const n = N_NEB;
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
  const tgt = new Float32Array(n * 3), size = new Float32Array(n), seed = new Float32Array(n);
  const c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    // clumpy spherical volume (density biased toward the middle)
    const u = Math.random() * 2 - 1, th = Math.random() * TAU;
    const r = Math.pow(Math.random(), 0.5) * 150 + 12;
    const s2 = Math.sqrt(1 - u * u);
    let x = r * s2 * Math.cos(th), y = r * u * 0.8, z = r * s2 * Math.sin(th);
    // add a couple of filament sine warps so it isn't a perfect ball
    x += Math.sin(z * 0.03) * 20; y += Math.cos(x * 0.025) * 16;
    pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
    // collapse target: pulled to a tight, slightly turbulent core
    const k = 0.05;
    tgt[i * 3] = x * k + rand(-3, 3);
    tgt[i * 3 + 1] = y * k + rand(-3, 3);
    tgt[i * 3 + 2] = z * k + rand(-3, 3);
    c.setHSL(rand(0.6, 0.78), rand(0.5, 0.8), rand(0.35, 0.62)); // violet / indigo
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    size[i] = rand(1.5, 5.0); seed[i] = Math.random();
  }
  const geo = new THREE.BufferGeometry();
  finishPointsGeometry(geo, pos, col, tgt, size, seed);
  const mat = makePointsMaterial({ size: 1.4, twinkle: false, drift: 1.6 });
  const mesh = new THREE.Points(geo, mat); mesh.frustumCulled = false;
  return {
    mesh,
    update(p, time) {
      mat.uniforms.uTime.value = time;
      mat.uniforms.uMorph.value = smoothstep(0.18, 0.30, p);              // fall inward
      mesh.rotation.y = time * 0.02 + p * 0.6;
      const fadeIn = smoothstep(0.045, 0.11, p);
      const fadeOut = 1 - smoothstep(0.32, 0.44, p);                       // hand off to the star
      mat.uniforms.uOpacity.value = 0.85 * fadeIn * fadeOut;
    }
  };
}

/* --- grand-design spiral galaxy (disk in the XZ plane) ------------------ */
function buildGalaxy() {
  const n = N_GAL, arms = 5;
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
  const tgt = new Float32Array(n * 3), size = new Float32Array(n), seed = new Float32Array(n);
  const core = new THREE.Color('#ffe4b0'), mid = new THREE.Color('#ff9d6b');
  const edge = new THREE.Color('#5b8bff'), c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const t = Math.pow(Math.random(), 0.6);            // radial distribution, denser core
    const radius = 12 + t * 230;
    const arm = i % arms;
    const spin = radius * 0.028;                        // winding
    const spread = (1 - t) * 0.35 + 0.08;              // arms tighten outward
    const a = (arm / arms) * TAU + spin + rand(-spread, spread);
    const jitter = (1 - t) * 6 + Math.pow(Math.random(), 3) * 26;
    const x = Math.cos(a) * radius + rand(-jitter, jitter);
    const z = Math.sin(a) * radius + rand(-jitter, jitter);
    const y = rand(-1, 1) * (5 + (1 - t) * 16);         // bulge is thicker
    pos[i * 3] = tgt[i * 3] = x; pos[i * 3 + 1] = tgt[i * 3 + 1] = y; pos[i * 3 + 2] = tgt[i * 3 + 2] = z;
    if (t < 0.28) c.copy(core).lerp(mid, t / 0.28);
    else c.copy(mid).lerp(edge, (t - 0.28) / 0.72);
    if (Math.random() < 0.04) c.setHSL(0.92, 0.6, 0.7); // pink HII regions
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    size[i] = rand(0.5, 2.0) * (t < 0.2 ? 1.7 : 1); seed[i] = Math.random();
  }
  const geo = new THREE.BufferGeometry();
  finishPointsGeometry(geo, pos, col, tgt, size, seed);
  const mat = makePointsMaterial({ size: 1, twinkle: true, drift: 0 });
  const mesh = new THREE.Points(geo, mat);
  mesh.rotation.x = -0.42;                              // oblique 3/4 view
  mesh.frustumCulled = false;
  return {
    mesh,
    update(p, time) {
      mat.uniforms.uTime.value = time;
      mesh.rotation.y = time * (REDUCED ? 0.02 : 0.05) + 0.4;
      const fadeIn = smoothstep(0.27, 0.34, p);
      const fadeOut = 1 - smoothstep(0.72, 0.83, p);     // scatter before the boom
      mat.uniforms.uOpacity.value = 0.95 * fadeIn * fadeOut;
    }
  };
}

/* --- the star itself: plasma sphere + billboarded glow halo ------------- */
const STAR_SIZE = [
  { p: 0.20, v: 0.0 }, { p: 0.245, v: 0.9 },
  { p: 0.44, v: 2.4 }, { p: 0.47, v: 6.6 },
  { p: 0.56, v: 6.6 }, { p: 0.60, v: 9.5 }, { p: 0.66, v: 24.5 },
  { p: 0.74, v: 26.5 }, { p: 0.775, v: 20.0 }, { p: 0.788, v: 6.0 }, { p: 0.793, v: 0.0 }
];
const STAR_INT = [
  { p: 0.20, v: 0.0 }, { p: 0.245, v: 0.45 },
  { p: 0.43, v: 0.7 }, { p: 0.462, v: 4.6 }, { p: 0.49, v: 2.2 },
  { p: 0.56, v: 2.0 }, { p: 0.60, v: 1.8 }, { p: 0.66, v: 1.5 }, { p: 0.74, v: 1.35 },
  { p: 0.775, v: 2.2 }, { p: 0.788, v: 5.2 }, { p: 0.793, v: 0.0 }
];
const STAR_COLA = [
  { p: 0.24, c: '#ff5522' }, { p: 0.46, c: '#bcd4ff' }, { p: 0.50, c: '#fff2c4' },
  { p: 0.60, c: '#ffd27a' }, { p: 0.66, c: '#ff7a3c' }, { p: 0.74, c: '#ff5a34' }, { p: 0.788, c: '#ffffff' }
];
const STAR_COLB = [
  { p: 0.24, c: '#7a1a0a' }, { p: 0.46, c: '#3a5cff' }, { p: 0.50, c: '#ffb84d' },
  { p: 0.60, c: '#ff9a3c' }, { p: 0.66, c: '#c43a1a' }, { p: 0.74, c: '#a02810' }, { p: 0.788, c: '#ffd0a0' }
];
const STAR_FLK = [
  { p: 0.60, v: 0.0 }, { p: 0.68, v: 0.15 }, { p: 0.72, v: 0.6 }, { p: 0.775, v: 0.95 }, { p: 0.79, v: 1.3 }
];

function buildStar() {
  const group = new THREE.Group();
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 }, uIntensity: { value: 0 }, uFlicker: { value: 0 }, uSeed: { value: rand(0, 10) },
      uColorA: { value: new THREE.Color('#ff5522') }, uColorB: { value: new THREE.Color('#7a1a0a') }
    },
    vertexShader: STAR_VERT, fragmentShader: STAR_FRAG
  });
  const core = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 48), mat);
  group.add(core);

  const glowMat = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color('#ffcaa0') }, uOpacity: { value: 0 } },
    vertexShader: GLOW_VERT, fragmentShader: GLOW_FRAG,
    transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending
  });
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), glowMat);
  group.add(glow);

  const _a = new THREE.Color(), _b = new THREE.Color();
  return {
    mesh: group,
    update(p, time, dt, camera) {
      mat.uniforms.uTime.value = time;
      const size = kfS(p, STAR_SIZE), intensity = kfS(p, STAR_INT), flk = kfS(p, STAR_FLK);
      core.scale.setScalar(Math.max(size, 0.0001));
      core.visible = size > 0.001;
      mat.uniforms.uIntensity.value = intensity;
      mat.uniforms.uFlicker.value = flk;
      kfC(p, STAR_COLA, _a); kfC(p, STAR_COLB, _b);
      mat.uniforms.uColorA.value.copy(_a);
      mat.uniforms.uColorB.value.copy(_b);
      // halo tracks star colour + size, always faces camera
      glow.scale.setScalar(Math.max(size, 0.001) * 4.4 + 2);
      glow.quaternion.copy(camera.quaternion);
      glowMat.uniforms.uColor.value.copy(_a);
      glowMat.uniforms.uOpacity.value = clamp(intensity * 0.42, 0, 3) * (size > 0.001 ? 1 : 0);
    }
  };
}

/* --- supernova shockwave: expanding shell of debris points ------------- */
function buildShock() {
  const n = N_SHOCK;
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
  const tgt = new Float32Array(n * 3), size = new Float32Array(n), seed = new Float32Array(n);
  const hot = new THREE.Color('#fff2d0'), cool = new THREE.Color('#ff7a2a'), c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const u = Math.random() * 2 - 1, th = Math.random() * TAU, s2 = Math.sqrt(1 - u * u);
    const rr = rand(0.55, 1.25); // shell thickness -> ragged blast
    const x = s2 * Math.cos(th) * rr, y = u * rr, z = s2 * Math.sin(th) * rr;
    pos[i * 3] = tgt[i * 3] = x; pos[i * 3 + 1] = tgt[i * 3 + 1] = y; pos[i * 3 + 2] = tgt[i * 3 + 2] = z;
    c.copy(hot).lerp(cool, Math.random());
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    size[i] = rand(1.2, 3.6); seed[i] = Math.random();
  }
  const geo = new THREE.BufferGeometry();
  finishPointsGeometry(geo, pos, col, tgt, size, seed);
  const mat = makePointsMaterial({ size: 2.2, twinkle: false, drift: 0 });
  const mesh = new THREE.Points(geo, mat); mesh.frustumCulled = false;
  return {
    mesh,
    update(p, time) {
      mat.uniforms.uTime.value = time;
      const grow = Math.pow(smoothstep(0.786, 0.90, p), 0.62);
      mesh.scale.setScalar(0.5 + grow * 300);
      const op = gauss(p, 0.805, 0.028) * (1 - smoothstep(0.88, 0.94, p));
      mat.uniforms.uOpacity.value = clamp(op * 1.4, 0, 1);
    }
  };
}

/* --- stardust that scatters, then settles into the word "you" ---------- */
function sampleWord(word) {
  const W = 1200, H = 520;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = 'italic 700 260px Georgia, "Times New Roman", serif';
  g.fillText(word, W / 2, H / 2 + 6);
  const data = g.getImageData(0, 0, W, H).data, pts = [], gap = 3;
  for (let y = 0; y < H; y += gap)
    for (let x = 0; x < W; x += gap)
      if (data[(y * W + x) * 4] > 130) pts.push([x, y]);
  return { pts, W, H };
}

function buildDust() {
  const n = N_DUST;
  const { pts, W, H } = sampleWord('you');
  // fit the word to the viewport so it never clips on narrow/portrait screens
  const aspect = window.innerWidth / Math.max(1, window.innerHeight);
  const visH = 2 * Math.tan((55 * Math.PI / 180) / 2) * 92;    // visible world height at the final camera z
  const visW = visH * aspect;
  const wordW = Math.min(96, Math.max(30, visW * 0.82));
  const scale = wordW / W, step = 7919; // coprime stride spreads samples evenly
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
  const tgt = new Float32Array(n * 3), size = new Float32Array(n), seed = new Float32Array(n);
  const c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    // scattered start: random point inside the blast sphere
    const u = Math.random() * 2 - 1, th = Math.random() * TAU, r = Math.pow(Math.random(), 0.5) * 200;
    const s2 = Math.sqrt(1 - u * u);
    pos[i * 3] = r * s2 * Math.cos(th); pos[i * 3 + 1] = r * u; pos[i * 3 + 2] = r * s2 * Math.sin(th);
    // target: a sampled pixel of the word, mapped to the XY plane at z≈0
    // (defensive fallback to a ring if the glyph ever fails to rasterise)
    const pp = pts.length
      ? pts[(i * step) % pts.length]
      : [W * 0.5 + Math.cos(i) * W * 0.18, H * 0.5 + Math.sin(i) * H * 0.18];
    tgt[i * 3]     = (pp[0] - W / 2) * scale + rand(-0.3, 0.3);
    tgt[i * 3 + 1] = -(pp[1] - H / 2) * scale + rand(-0.3, 0.3);
    tgt[i * 3 + 2] = rand(-2.5, 2.5);
    c.setHSL(rand(0.07, 0.11), rand(0.55, 0.8), rand(0.6, 0.82)); // warm gold
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    size[i] = rand(1.0, 2.4); seed[i] = Math.random();
  }
  const geo = new THREE.BufferGeometry();
  finishPointsGeometry(geo, pos, col, tgt, size, seed);
  const mat = makePointsMaterial({ size: 1.5, twinkle: false, drift: 5.0 });
  const mesh = new THREE.Points(geo, mat); mesh.frustumCulled = false;
  return {
    mesh,
    update(p, time) {
      mat.uniforms.uTime.value = time;
      mat.uniforms.uMorph.value = smoother(smoothstep(0.86, 0.985, p)); // gather into the word
      const fadeIn = smoothstep(0.80, 0.885, p);
      mat.uniforms.uOpacity.value = 0.95 * fadeIn;
    }
  };
}

/* =========================================================================
   STAGE — renderer, camera, composer, and the master render loop
   ========================================================================= */
const CAM = [
  { p: 0.00, v: [0, 0, 235] }, { p: 0.06, v: [0, 2, 190] }, { p: 0.18, v: [0, 4, 118] },
  { p: 0.30, v: [0, 58, 250] }, { p: 0.40, v: [0, 18, 118] }, { p: 0.48, v: [0, 4, 80] },
  { p: 0.56, v: [0, 0, 74] }, { p: 0.62, v: [0, 0, 118] }, { p: 0.70, v: [0, 0, 128] },
  { p: 0.77, v: [0, 0, 96] }, { p: 0.805, v: [0, 0, 152] }, { p: 0.88, v: [0, 0, 118] },
  { p: 1.00, v: [0, 0, 92] }
];

const app = {};
function init() {
  const mount = document.getElementById('webgl');

  const renderer = new THREE.WebGLRenderer({ antialias: !MOBILE, powerPreference: 'high-performance' });
  renderer.setPixelRatio(DPR);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setClearColor(0x01010a, 1);
  renderer.toneMapping = THREE.NoToneMapping;
  mount.appendChild(renderer.domElement);
  app.renderer = renderer;

  const scene = new THREE.Scene();
  scene.fog = null;
  const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 4000);
  camera.position.set(0, 0, 235);
  app.scene = scene; app.camera = camera;

  const world = new THREE.Group(); scene.add(world); app.world = world;

  // layers (order: opaque star writes depth; additive points blend over/behind)
  const layers = app.layers = {
    starfield: buildStarfield(),
    galaxy:    buildGalaxy(),
    nebula:    buildNebula(),
    star:      buildStar(),
    shock:     buildShock(),
    dust:      buildDust()
  };
  world.add(layers.starfield.mesh, layers.galaxy.mesh, layers.nebula.mesh,
            layers.star.mesh, layers.shock.mesh, layers.dust.mesh);

  // post: render -> bloom -> output(sRGB)
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(
    new THREE.Vector2(window.innerWidth, window.innerHeight), 1.0, 0.62, 0.16);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  app.composer = composer; app.bloom = bloom;

  // audio
  app.audio = new AudioEngine();
  app.audio.init();

  wireInput();
  wireResize();
  buildStory();

  document.getElementById('loader').classList.add('hidden');
  app.clock = new THREE.Clock();
  app.time = 0; app.smoothP = 0; app.novaFired = false;
  app.fpsAcc = 0; app.fpsN = 0; app.fpsT = 0; app.downgraded = false;
  requestAnimationFrame(tick);
}

/* -------------------------------------------------- scroll + mouse input -- */
function maxScroll() { return Math.max(1, document.documentElement.scrollHeight - window.innerHeight); }
function rawProgress() { return clamp(window.scrollY / maxScroll(), 0, 1); }

function wireInput() {
  app.mx = 0; app.my = 0; app.smx = 0; app.smy = 0;
  const onMove = (cx, cy) => {
    app.mx = (cx / window.innerWidth) * 2 - 1;
    app.my = (cy / window.innerHeight) * 2 - 1;
  };
  window.addEventListener('pointermove', e => onMove(e.clientX, e.clientY), { passive: true });
  window.addEventListener('scroll', () => {
    if (window.scrollY > 6) document.getElementById('scrollhint').classList.add('gone');
  }, { passive: true });

  // intro / begin
  const intro = document.getElementById('intro');
  const begin = document.getElementById('begin');
  const start = () => {
    if (app.started) return; app.started = true;
    document.body.classList.remove('locked');
    intro.classList.add('gone');
    app.audio.start();
    updateMuteBtn();
  };
  begin.addEventListener('click', start);

  // mute
  const mute = document.getElementById('mute');
  const toggle = () => { app.audio.setMuted(!app.audio.muted); updateMuteBtn(); };
  mute.addEventListener('click', toggle);
  window.addEventListener('keydown', e => {
    if (e.key === 'm' || e.key === 'M') toggle();
    if (e.key === 'Enter' && !app.started) start();
  });
}
function updateMuteBtn() {
  const m = document.getElementById('mute');
  m.textContent = app.audio.muted ? '♪̸' : '♪';
  m.classList.toggle('off', app.audio.muted);
}

function wireResize() {
  let raf = 0;
  window.addEventListener('resize', () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      const w = window.innerWidth, h = window.innerHeight;
      app.camera.aspect = w / h; app.camera.updateProjectionMatrix();
      app.renderer.setSize(w, h);
      app.composer.setSize(w, h);
      app.bloom.setSize(w, h);
    });
  }, { passive: true });
}

/* --------------------------------------------------------- story overlay -- */
function buildStory() {
  app.beats = Array.from(document.querySelectorAll('#story .beat')).map(el => ({
    el,
    at: parseFloat(el.dataset.at),
    win: parseFloat(el.dataset.win || '0.05'),
    hold: el.classList.contains('hold')
  }));
}
function updateStory(p) {
  for (const b of app.beats) {
    const d = p - b.at;
    let op;
    if (b.hold) op = smoothstep(b.at - b.win, b.at, p);        // fade in and stay
    else op = gauss(d, 0, b.win * 0.72);                       // window around its moment
    b.el.style.opacity = op.toFixed(3);
    // gentle vertical parallax: future beats sit lower, past beats drift up
    const y = clamp(-d * 520, -70, 70);
    b.el.style.transform = 'translate(-50%, calc(-50% + ' + y.toFixed(1) + 'px))';
  }
}

/* ------------------------------------------------------------- HUD -------- */
function fmtYears(p) {
  const y = Math.round(smoother(p) * 1e10 / 1e7) * 1e7;
  return y.toLocaleString('en-US') + ' years';
}
function updateHUD(p, accent) {
  document.getElementById('era').textContent = eraAt(p);
  document.getElementById('years').textContent = fmtYears(p);
  document.getElementById('railfill').style.width = (p * 100).toFixed(2) + '%';
  document.documentElement.style.setProperty('--accent', accent);
}

/* --------------------------------------------------- camera + flash/shake -- */
const _camPos = new THREE.Vector3();
function updateCamera(p, dt) {
  kfV(p, CAM, _camPos);
  const depth = _camPos.z;
  // mouse parallax scales with how close we are, then look at the centre
  const par = clamp(depth / 120, 0.4, 1.6);
  _camPos.x += app.smx * 16 * par;
  _camPos.y += -app.smy * 11 * par;
  _camPos.x += Math.sin(app.time * 0.11) * 1.6;   // faint idle breathing
  _camPos.y += Math.cos(app.time * 0.09) * 1.2;
  app.camera.position.lerp(_camPos, clamp(dt * 6, 0, 1));
  app.camera.lookAt(app.smx * 4, -app.smy * 3, 0);
  // subtle global tilt from the mouse for depth
  app.world.rotation.y += ((app.smx * 0.10) - app.world.rotation.y) * clamp(dt * 2, 0, 1);
  app.world.rotation.x += ((app.smy * 0.06) - app.world.rotation.x) * clamp(dt * 2, 0, 1);
}

function updateFlashShake(p) {
  const nova = gauss(p, 0.797, 0.012);
  const ign = gauss(p, 0.465, 0.010) * 0.5;
  const f = Math.max(nova, ign);
  document.getElementById('flash').style.opacity = (REDUCED ? f * 0.65 : f).toFixed(3);

  const shake = document.getElementById('shake');
  const amt = REDUCED ? 0 : gauss(p, 0.80, 0.02) * 16;
  if (amt > 0.25) {
    const a = (Math.random() * 2 - 1) * amt, b = (Math.random() * 2 - 1) * amt;
    shake.style.transform = 'translate(' + a.toFixed(1) + 'px,' + b.toFixed(1) + 'px)';
  } else if (shake.style.transform) {
    shake.style.transform = '';
  }
}

/* ------------------------------------------------------- the render loop -- */
function tick() {
  requestAnimationFrame(tick);
  const dt = Math.min(app.clock.getDelta(), 0.05);
  app.time += dt;

  // smooth the scroll so scrubbing is buttery and reversible
  const target = rawProgress();
  app.smoothP += (target - app.smoothP) * clamp(dt * 7, 0, 1);
  const p = app.smoothP;

  // ease the mouse
  app.smx += (app.mx - app.smx) * clamp(dt * 4, 0, 1);
  app.smy += (app.my - app.smy) * clamp(dt * 4, 0, 1);

  const accent = accentCss(p);
  updateCamera(p, dt);

  const L = app.layers;
  L.starfield.update(p, app.time);
  L.galaxy.update(p, app.time);
  L.nebula.update(p, app.time);
  L.star.update(p, app.time, dt, app.camera);
  L.shock.update(p, app.time);
  L.dust.update(p, app.time);

  updateFlashShake(p);
  updateStory(p);
  updateHUD(p, accent);

  // supernova audio: one-shot on the forward crossing, re-armed if you scroll back
  if (p > 0.792 && !app.novaFired) { app.audio.boom(); app.novaFired = true; }
  if (p < 0.70) app.novaFired = false;
  app.audio.update(p);

  // lightweight adaptive quality: if the first ~2.5s run slow, ease the load once
  app.fpsAcc += dt; app.fpsN++; app.fpsT += dt;
  if (!app.downgraded && app.fpsT > 2.5) {
    const fps = app.fpsN / app.fpsAcc;
    if (fps < 42) {
      app.renderer.setPixelRatio(Math.min(DPR, 1));
      app.bloom.strength = 0.9;
      app.downgraded = true;
    }
    app.fpsT = 0; app.fpsAcc = 0; app.fpsN = 0;
  }

  app.composer.render();
}

/* ----------------------------------------------------------- boot / fail -- */
function fail(msg) {
  const l = document.getElementById('loader');
  if (l) {
    l.classList.remove('hidden');
    l.innerHTML = '<div class="err">' + msg + '</div>';
  }
}
try {
  // fast WebGL capability probe before we build anything heavy
  const test = document.createElement('canvas');
  const gl = test.getContext('webgl2') || test.getContext('webgl');
  if (!gl) { fail('Your browser can\u2019t run WebGL, so the 3D journey can\u2019t start.<br>Try a recent Chrome, Firefox, Safari, or Edge.'); }
  else { init(); }
} catch (e) {
  console.error(e);
  fail('Something went wrong starting the experience.<br>Please reload. <span class="mono">(' + (e && e.message ? e.message : e) + ')</span>');
}

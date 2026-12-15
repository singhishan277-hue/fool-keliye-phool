import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { buildBouquet, mulberry32 } from './bouquet.js';
import {
  bouquetVertex,
  bouquetFragment,
  starVertex,
  starFragment,
  sparkVertex,
  sparkFragment,
} from './shaders.js';

/* ------------------------------------------------------------------ */
/* settings                                                            */
/* ------------------------------------------------------------------ */

const isSmall = Math.min(window.innerWidth, window.innerHeight) < 720;
const isTouch = navigator.maxTouchPoints > 0;
const QUALITY = isSmall ? 0.6 : isTouch ? 0.78 : 1;
const MAX_DPR = isSmall ? 1.5 : 1.8;

const stage = document.getElementById('stage');
const fallback = document.getElementById('fallback');

let renderer;
try {
  renderer = new THREE.WebGLRenderer({
    antialias: false,
    alpha: false,
    powerPreference: 'high-performance',
  });
} catch (err) {
  fallback.style.display = 'grid';
  throw err;
}

renderer.setClearColor(0x000000, 1);
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_DPR));
// no filmic curve: additive petals keep their red instead of washing to white
renderer.toneMapping = THREE.NoToneMapping;
stage.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 120);

/* ------------------------------------------------------------------ */
/* bouquet particles                                                   */
/* ------------------------------------------------------------------ */

const data = buildBouquet(QUALITY);

const geometry = new THREE.BufferGeometry();
geometry.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
geometry.setAttribute('aClosed', new THREE.BufferAttribute(data.closed, 3));
geometry.setAttribute('aScatter', new THREE.BufferAttribute(data.scatter, 3));
geometry.setAttribute('aColor', new THREE.BufferAttribute(data.colors, 3));
geometry.setAttribute('aSize', new THREE.BufferAttribute(data.sizes, 1));
geometry.setAttribute('aStart', new THREE.BufferAttribute(data.starts, 1));
geometry.setAttribute('aDur', new THREE.BufferAttribute(data.durs, 1));
geometry.setAttribute('aBloomStart', new THREE.BufferAttribute(data.blooms, 1));
geometry.setAttribute('aSeed', new THREE.BufferAttribute(data.seeds, 1));
geometry.setAttribute('aTwinkle', new THREE.BufferAttribute(data.twinkles, 1));
geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 4);

const bouquetUniforms = {
  uTime: { value: 0 },
  uAssemble: { value: 0 },
  uBloom: { value: 0 },
  uPointScale: { value: 16 },
  uSway: { value: 1 },
};

const bouquetMaterial = new THREE.ShaderMaterial({
  uniforms: bouquetUniforms,
  vertexShader: bouquetVertex,
  fragmentShader: bouquetFragment,
  transparent: true,
  depthWrite: false,
  depthTest: false,
  blending: THREE.AdditiveBlending,
});

const bouquet = new THREE.Points(geometry, bouquetMaterial);
bouquet.frustumCulled = false;
bouquet.position.y = -0.08;

const root = new THREE.Group();
root.add(bouquet);
scene.add(root);

/* ------------------------------------------------------------------ */
/* background stars + dust                                             */
/* ------------------------------------------------------------------ */

const STAR_COUNT = Math.round((isSmall ? 900 : 1500) * 1);
const starGeo = new THREE.BufferGeometry();
{
  const rng = mulberry32(90210);
  const pos = new Float32Array(STAR_COUNT * 3);
  const col = new Float32Array(STAR_COUNT * 3);
  const size = new Float32Array(STAR_COUNT);
  const seed = new Float32Array(STAR_COUNT);
  const c = new THREE.Color();

  for (let i = 0; i < STAR_COUNT; i++) {
    // a wide field well behind the bouquet, never near the camera plane
    pos[i * 3] = (rng() - 0.5) * 30;
    pos[i * 3 + 1] = (rng() - 0.5) * 26;
    pos[i * 3 + 2] = -3 - rng() * 20;

    const pick = rng();
    if (pick < 0.5) c.setRGB(0.85, 0.88, 1.0);
    else if (pick < 0.82) c.setRGB(1.0, 0.72, 0.82);
    else c.setRGB(1.0, 0.86, 0.6);
    c.multiplyScalar(1.1 + rng() * 1.5);
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;

    size[i] = rng() < 0.07 ? 2.4 + rng() * 3.0 : 0.9 + rng() * 1.6;
    seed[i] = rng();
  }

  starGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  starGeo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  starGeo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  starGeo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
}

const starUniforms = {
  uTime: { value: 0 },
  uPointScale: { value: 14 },
  uWrap: { value: 14 },
  uDrift: { value: 1 },
};
const starMaterial = new THREE.ShaderMaterial({
  uniforms: starUniforms,
  vertexShader: starVertex,
  fragmentShader: starFragment,
  transparent: true,
  depthWrite: false,
  depthTest: false,
  blending: THREE.AdditiveBlending,
});
const stars = new THREE.Points(starGeo, starMaterial);
stars.frustumCulled = false;
scene.add(stars);

// slow golden dust floating around the bouquet
const DUST_COUNT = isSmall ? 200 : 300;
const dustGeo = new THREE.BufferGeometry();
{
  const rng = mulberry32(31337);
  const pos = new Float32Array(DUST_COUNT * 3);
  const col = new Float32Array(DUST_COUNT * 3);
  const size = new Float32Array(DUST_COUNT);
  const seed = new Float32Array(DUST_COUNT);
  const c = new THREE.Color();
  for (let i = 0; i < DUST_COUNT; i++) {
    pos[i * 3] = (rng() - 0.5) * 3.4;
    pos[i * 3 + 1] = (rng() - 0.5) * 2.6;
    pos[i * 3 + 2] = (rng() - 0.5) * 2.2;
    if (rng() < 0.5) c.setRGB(1.0, 0.82, 0.66);
    else if (rng() < 0.7) c.setRGB(1.0, 0.7, 0.8);
    else c.setRGB(1.0, 0.96, 0.9);
    c.multiplyScalar(0.28 + rng() * 0.42);
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
    size[i] = 0.55 + rng() * 1.25;
    seed[i] = rng();
  }
  dustGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  dustGeo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  dustGeo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  dustGeo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
}
const dustUniforms = {
  uTime: { value: 0 },
  uPointScale: { value: 14 },
  uWrap: { value: 2.6 },
  uDrift: { value: 0.35 },
};
const dustMaterial = new THREE.ShaderMaterial({
  uniforms: dustUniforms,
  vertexShader: starVertex,
  fragmentShader: starFragment,
  transparent: true,
  depthWrite: false,
  depthTest: false,
  blending: THREE.AdditiveBlending,
});
const dust = new THREE.Points(dustGeo, dustMaterial);
dust.frustumCulled = false;
scene.add(dust);

/* ------------------------------------------------------------------ */
/* sparkle bursts                                                      */
/* ------------------------------------------------------------------ */

const SPARK_MAX = 1400;
const sparkGeo = new THREE.BufferGeometry();
const sparkState = {
  origin: new Float32Array(SPARK_MAX * 3),
  dir: new Float32Array(SPARK_MAX * 3),
  color: new Float32Array(SPARK_MAX * 3),
  start: new Float32Array(SPARK_MAX).fill(-999),
  life: new Float32Array(SPARK_MAX).fill(1),
  size: new Float32Array(SPARK_MAX),
  seed: new Float32Array(SPARK_MAX),
  cursor: 0,
};

sparkGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(SPARK_MAX * 3), 3));
sparkGeo.setAttribute('aOrigin', new THREE.BufferAttribute(sparkState.origin, 3));
sparkGeo.setAttribute('aDir', new THREE.BufferAttribute(sparkState.dir, 3));
sparkGeo.setAttribute('aColor', new THREE.BufferAttribute(sparkState.color, 3));
sparkGeo.setAttribute('aStart', new THREE.BufferAttribute(sparkState.start, 1));
sparkGeo.setAttribute('aLife', new THREE.BufferAttribute(sparkState.life, 1));
sparkGeo.setAttribute('aSize', new THREE.BufferAttribute(sparkState.size, 1));
sparkGeo.setAttribute('aSeed', new THREE.BufferAttribute(sparkState.seed, 1));

const sparkUniforms = { uTime: { value: 0 }, uPointScale: { value: 16 } };
const sparkMaterial = new THREE.ShaderMaterial({
  uniforms: sparkUniforms,
  vertexShader: sparkVertex,
  fragmentShader: sparkFragment,
  transparent: true,
  depthWrite: false,
  depthTest: false,
  blending: THREE.AdditiveBlending,
});
const sparks = new THREE.Points(sparkGeo, sparkMaterial);
sparks.frustumCulled = false;
scene.add(sparks);

const sparkRng = mulberry32(777);
const sparkPalette = [
  new THREE.Color('#ffd9a0'),
  new THREE.Color('#fff6e2'),
  new THREE.Color('#ff7f9f'),
  new THREE.Color('#ff3f6b'),
  new THREE.Color('#ffbf5e'),
];

function emitSparks(origin, amount, spread = 1) {
  for (let i = 0; i < amount; i++) {
    const j = sparkState.cursor % SPARK_MAX;
    sparkState.cursor++;
    const th = sparkRng() * Math.PI * 2;
    const ph = Math.acos(sparkRng() * 2 - 1);
    const speed = (0.5 + Math.pow(sparkRng(), 1.4) * 1.4) * spread;
    sparkState.origin[j * 3] = origin.x + (sparkRng() - 0.5) * 0.12;
    sparkState.origin[j * 3 + 1] = origin.y + (sparkRng() - 0.5) * 0.12;
    sparkState.origin[j * 3 + 2] = origin.z + (sparkRng() - 0.5) * 0.12;
    sparkState.dir[j * 3] = Math.cos(th) * Math.sin(ph) * speed;
    sparkState.dir[j * 3 + 1] = Math.cos(ph) * speed * 0.9 + 0.15;
    sparkState.dir[j * 3 + 2] = Math.sin(th) * Math.sin(ph) * speed * 0.7;

    const c = sparkPalette[(sparkRng() * sparkPalette.length) | 0];
    sparkState.color[j * 3] = c.r;
    sparkState.color[j * 3 + 1] = c.g;
    sparkState.color[j * 3 + 2] = c.b;

    sparkState.start[j] = clock.elapsed;
    sparkState.life[j] = 0.9 + sparkRng() * 1.3;
    sparkState.size[j] = 0.75 + sparkRng() * 1.3;
    sparkState.seed[j] = sparkRng();
  }
  for (const name of ['aOrigin', 'aDir', 'aColor', 'aStart', 'aLife', 'aSize', 'aSeed']) {
    sparkGeo.getAttribute(name).needsUpdate = true;
  }
}

/* ------------------------------------------------------------------ */
/* post processing                                                     */
/* ------------------------------------------------------------------ */

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));

const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), isSmall ? 0.3 : 0.36, 0.34, 0.72);
composer.addPass(bloom);
composer.addPass(new OutputPass());

/* ------------------------------------------------------------------ */
/* layout                                                              */
/* ------------------------------------------------------------------ */

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;

  // keep the vertical 9:16 composition: pull back until the bouquet fits
  const vHalf = Math.tan((camera.fov * Math.PI) / 360);
  const fitH = 1.72 / vHalf;
  const fitW = 1.26 / (vHalf * camera.aspect);
  const dist = Math.max(fitH, fitW, 4.2);
  camera.position.set(0, 0.46, dist);
  camera.lookAt(0, 0.3, 0);
  camera.updateProjectionMatrix();

  const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
  renderer.setPixelRatio(dpr);
  renderer.setSize(w, h, false);
  composer.setPixelRatio(dpr);
  composer.setSize(w, h);

  const db = renderer.getDrawingBufferSize(new THREE.Vector2());
  const scale = 0.021 * db.y;
  bouquetUniforms.uPointScale.value = scale;
  sparkUniforms.uPointScale.value = scale * 1.1;
  starUniforms.uPointScale.value = scale * 2.0;
  dustUniforms.uPointScale.value = scale * 1.9;
}
window.addEventListener('resize', resize);

/* ------------------------------------------------------------------ */
/* pointer                                                             */
/* ------------------------------------------------------------------ */

const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
function setPointer(e) {
  const nx = (e.clientX / window.innerWidth) * 2 - 1;
  const ny = (e.clientY / window.innerHeight) * 2 - 1;
  pointer.tx = nx;
  pointer.ty = ny;
}

window.addEventListener('pointermove', setPointer, { passive: true });

function sparkleAtScreen(clientX, clientY) {
  const nx = (clientX / window.innerWidth) * 2 - 1;
  const ny = (clientY / window.innerHeight) * 2 - 1;
  const p = new THREE.Vector3(nx, ny, 0.5).unproject(camera);
  const dir = p.sub(camera.position).normalize();
  const dz = dir.z;
  const t = dz !== 0 ? -camera.position.z / dz : 0;
  const hit = camera.position.clone().add(dir.multiplyScalar(Math.max(2, t)));
  // the bouquet sits near the screen centre; pull stray hits inward a little
  hit.x *= 0.7;
  hit.y = hit.y * 0.7 + 0.05;

  const dist = Math.hypot(hit.x, hit.y);
  const strength = dist < 2.4 ? 150 : 70;
  emitSparks(hit, Math.round(strength * (isSmall ? 0.75 : 1)), dist < 2.4 ? 1 : 0.7);
}

window.addEventListener(
  'pointerdown',
  (e) => {
    if (e.target !== renderer.domElement) return;
    sparkleAtScreen(e.clientX, e.clientY);
  },
  { passive: true }
);

/* ------------------------------------------------------------------ */
/* timeline + render loop                                              */
/* ------------------------------------------------------------------ */

// the timeline advances by real elapsed time, so the intro runs at the same
// speed on any display, whatever its frame rate
const clock = { last: performance.now(), elapsed: 0 };
const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

let finalBurstDone = false;
let nextShimmer = 15.2;
let raf = 0;
let running = true;

function frame(now) {
  raf = requestAnimationFrame(frame);
  if (!running) return;
  if (!now) now = performance.now();

  // clamp the step so a hidden tab or a long stall cannot skip a stage
  const dt = Math.min(0.1, Math.max(0, (now - clock.last) / 1000));
  clock.last = now;
  clock.elapsed += dt;
  const t = clock.elapsed;

  const assemble = smooth(0.05, 11.6, t);
  const bloomAmount = smooth(6.0, 14.2, t);

  bouquetUniforms.uTime.value = t;
  bouquetUniforms.uAssemble.value = assemble;
  bouquetUniforms.uBloom.value = bloomAmount;
  bouquetUniforms.uSway.value = 0.35 + 0.65 * assemble;
  starUniforms.uTime.value = t;
  dustUniforms.uTime.value = t;
  sparkUniforms.uTime.value = t;

  // pointer parallax with smoothing
  pointer.x += (pointer.tx - pointer.x) * 0.045;
  pointer.y += (pointer.ty - pointer.y) * 0.045;

  const sway = Math.sin(t * 0.26) * 0.05;
  root.rotation.y = sway + pointer.x * 0.42;
  root.rotation.x = Math.sin(t * 0.33) * 0.012 - pointer.y * 0.16;
  root.rotation.z = Math.sin(t * 0.21) * 0.008 - pointer.x * 0.02;
  root.position.y = Math.sin(t * 0.44) * 0.025;

  stars.rotation.y = t * 0.006 - pointer.x * 0.12;
  stars.rotation.x = -pointer.y * 0.06;

  // one soft shimmer when the bouquet is fully open
  if (!finalBurstDone && t > 13.6) {
    finalBurstDone = true;
    emitSparks(new THREE.Vector3(0, 0.75, 0.5), isSmall ? 120 : 200, 1.15);
  }

  // a few quiet sparkles keep drifting off the finished bouquet
  if (t > 15.2 && t > nextShimmer) {
    nextShimmer = t + 1.8 + Math.random() * 2.2;
    emitSparks(
      new THREE.Vector3((Math.random() - 0.5) * 1.9, 0.25 + Math.random() * 1.25, 0.45),
      isSmall ? 8 : 12,
      0.45
    );
  }

  updateLyrics();
  composer.render();
}

resize();

/* ------------------------------------------------------------------ */
/* entry screen + background music                                     */
/* ------------------------------------------------------------------ */

const audio = document.getElementById('bgm');
const entry = document.getElementById('entry');
const soundToggle = document.getElementById('sound-toggle');
let started = false;
let muted = false;
let rafId = 0;

const speakerOn = `<svg viewBox="0 0 24 24" fill="none" stroke="#e8d8c8" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 L6 9 H3 v6 h3 l5 4 z" /><path d="M15.5 8.5 a4.5 4.5 0 0 1 0 7" /><path d="M18 6 a7.5 7.5 0 0 1 0 12" /></svg>`;
const speakerOff = `<svg viewBox="0 0 24 24" fill="none" stroke="#e8d8c8" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 L6 9 H3 v6 h3 l5 4 z" /><line x1="16" y1="9" x2="21" y2="15" /><line x1="21" y1="9" x2="16" y2="15" /></svg>`;

function startExperience() {
  if (started) return;
  started = true;

  // start music (silent if the file is missing)
  if (audio) {
    audio.onerror = function () { /* keep silent */ };
    try {
      audio.volume = 0;
      const p = audio.play();
      if (p && typeof p.then === 'function') {
        p.catch(function () { /* ignore */ });
      }
    } catch (e) { /* ignore */ }
    // fade volume 0 -> 0.55 over 0.8 s
    const fadeStart = performance.now();
    const fadeDur = 0.8;
    const target = 0.55;
    function fadeVol(now) {
      if (!started) return;
      const elapsed = (now - fadeStart) / 1000;
      const v = Math.min(1, elapsed / fadeDur) * target;
      if (!muted) audio.volume = v;
      if (elapsed < fadeDur) requestAnimationFrame(fadeVol);
      else if (!muted) audio.volume = target;
    }
    requestAnimationFrame(fadeVol);
  }

  // hide entry overlay
  if (entry) {
    entry.classList.add('hiding');
    setTimeout(function () { entry.style.display = 'none'; }, 420);
  }
  // show sound toggle
  if (soundToggle) soundToggle.style.display = 'flex';

  // start animation loop
  clock.last = performance.now();
  frame();
}

if (entry) {
  entry.addEventListener('click', startExperience);
}
window.addEventListener('keydown', function () {
  if (!started) startExperience();
}, { once: true });

if (soundToggle) {
  soundToggle.addEventListener('click', function (e) {
    e.stopPropagation();
    muted = !muted;
    if (audio) audio.muted = muted;
    soundToggle.innerHTML = muted ? speakerOff : speakerOn;
    if (!muted && audio) audio.volume = 0.55;
  });
}

// keep frame() from auto-starting: only define, do not call here

/* ------------------------------------------------------------------ */
/* cleanup                                                             */
/* ------------------------------------------------------------------ */

function dispose() {
  running = false;
  cancelAnimationFrame(raf);
  window.removeEventListener('resize', resize);
  geometry.dispose();
  bouquetMaterial.dispose();
  starGeo.dispose();
  starMaterial.dispose();
  dustGeo.dispose();
  dustMaterial.dispose();
  sparkGeo.dispose();
  sparkMaterial.dispose();
  composer.dispose();
  renderer.dispose();
  if (renderer.domElement.parentNode) renderer.domElement.parentNode.removeChild(renderer.domElement);
}

window.addEventListener('pagehide', dispose, { once: true });

// small hook so the page can be torn down by hand or by a test
window.bouquet = { dispose, particles: data.count };

/* ------------------------------------------------------------------ */
/* Lyrics from assets/snowman.srt                                      */
/* ------------------------------------------------------------------ */

const lyricsEl = document.getElementById('lyrics');
let lyricsCues = [];
let currentCueIdx = -1;
let currentLine = null;

function parseTimeSrt(s) {
  const m = s.match(/(\d{2}):(\d{2}):(\d{2})[.,](\d{3})/);
  if (!m) return 0;
  return (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) + (+m[4]) / 1000;
}

function parseSRT(text) {
  const cues = [];
  const blocks = text.trim().split(/\n\s*\n/);
  for (const block of blocks) {
    const lines = block.trim().split('\n');
    let ti = -1;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].includes('-->')) { ti = i; break; }
    }
    if (ti < 0) continue;
    const arrow = lines[ti].split('-->');
    if (arrow.length < 2) continue;
    const start = parseTimeSrt(arrow[0]);
    const end = parseTimeSrt(arrow[1]);
    if (!(end > start)) continue;
    const txt = lines.slice(ti + 1).join(' ').replace(/\[[^\]]*\]/g, '').trim();
    if (!txt) continue;
    const words = txt.split(/\s+/);
    let wordTimes;
    if (words.length === 1) wordTimes = [start];
    else wordTimes = words.map((w, i) => start + (i * (end - start)) / (words.length - 1));
    cues.push({ start, end, text: txt, words, wordTimes });
  }
  return cues;
}

function parseVTT(text) {
  // strip header
  const body = text.replace(/^WEBVTT[^\n]*\n/, '');
  return parseSRT(body);
}

function parseLRC(text) {
  const cues = [];
  const lines = text.split('\n');
  const parsed = [];
  for (const line of lines) {
    const m = line.match(/\[(\d{2}):(\d{2})\.(\d{2,3})\]\s*(.*)/);
    if (!m) continue;
    const t = (+m[1]) * 60 + (+m[2]) + (+m[3]) / (m[3].length === 2 ? 100 : 1000);
    const txt = m[4].trim();
    if (!txt) continue;
    parsed.push({ t, txt });
  }
  parsed.sort((a, b) => a.t - b.t);
  for (let i = 0; i < parsed.length; i++) {
    const start = parsed[i].t;
    const end = i + 1 < parsed.length ? parsed[i + 1].t : start + 3;
    const txt = parsed[i].txt.replace(/\[[^\]]*\]/g, '').trim();
    if (!txt) continue;
    const words = txt.split(/\s+/);
    let wordTimes;
    if (words.length === 1) wordTimes = [start];
    else wordTimes = words.map((w, j) => start + (j * (end - start)) / (words.length - 1));
    cues.push({ start, end, text: txt, words, wordTimes });
  }
  return cues;
}

function parseLyrics(text) {
  const trimmed = text.trim();
  if (trimmed.startsWith('WEBVTT')) return parseVTT(trimmed);
  if (/\[\d{2}:\d{2}\.\d{2,3}\]/.test(trimmed)) return parseLRC(trimmed);
  return parseSRT(trimmed);
}

function loadLyrics() {
  fetch('assets/snowman.srt')
    .then(function (r) {
      if (!r.ok) throw new Error('no file');
      return r.text();
    })
    .then(function (text) {
      try {
        lyricsCues = parseLyrics(text);
      } catch (e) {
        lyricsCues = [];
      }
    })
    .catch(function () {
      lyricsCues = [];
    });
}

function fadeOutCurrent() {
  if (!currentLine) return;
  const l = currentLine;
  l.classList.add('fading');
  setTimeout(function () { if (l.parentNode) l.parentNode.removeChild(l); }, 520);
  currentLine = null;
}

function showCue(cue, idx) {
  if (currentLine) {
    const prev = currentLine;
    prev.classList.add('fading');
    setTimeout(function () { if (prev.parentNode) prev.parentNode.removeChild(prev); }, 520);
  }
  const line = document.createElement('div');
  line.className = 'lyrics-line';
  cue.words.forEach(function (w, i) {
    const span = document.createElement('span');
    span.className = 'lyric-word';
    span.textContent = w;
    line.appendChild(span);
    if (i < cue.words.length - 1) line.appendChild(document.createTextNode(' '));
  });
  if (lyricsEl) lyricsEl.appendChild(line);
  currentLine = line;
  currentCueIdx = idx;
}

function updateWords(cue, t, line) {
  const spans = line.querySelectorAll('.lyric-word');
  spans.forEach(function (span, i) {
    const wt = cue.wordTimes[i];
    if (t >= wt) span.classList.add('landed');
    else span.classList.remove('landed');
  });
}

function updateLyrics() {
  if (!started || !audio || lyricsCues.length === 0 || !lyricsEl) return;
  const t = audio.currentTime;
  let idx = -1;
  for (let i = 0; i < lyricsCues.length; i++) {
    if (t >= lyricsCues[i].start && t < lyricsCues[i].end) { idx = i; break; }
  }
  if (idx === -1) {
    if (currentLine) fadeOutCurrent();
    currentCueIdx = -1;
    return;
  }
  if (currentCueIdx === idx && currentLine) {
    updateWords(lyricsCues[idx], t, currentLine);
    return;
  }
  showCue(lyricsCues[idx], idx);
  if (currentLine) updateWords(lyricsCues[idx], t, currentLine);
}

loadLyrics();

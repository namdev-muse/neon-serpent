// Neon Serpent v0.4.0 — Three.js renderer + menus + game feel.
// The simulation lives in physics.js (pure, no DOM); this file owns
// the 3D scene, the screen stack, input, Web Audio SFX/music and the
// feel tiers. Voxel cells (x east, y up, z south) map to world
// (x east, y up, z south); the camera sits south-above the volume so
// the serpent, cores and gates stay readable. The serpent glides:
// segment positions interpolate between ticks, so discrete steering
// reads as continuous motion.
import * as THREE from 'three';
import {
  VERSION, ARENAS, arenaById, DIRS, DIR_LIST, opposite,
  createRun, startRun, step, head, length, coresEaten, allCoresEaten,
  decideBotMove, defaultSave, serializeSave, parseSave, recordBest,
  isArenaUnlocked, FEEDBACK, CORE_SCORE, GATE_SCORE, musicLiftFor, musicTempoFor,
  createEndlessRun, recordEndlessBest, isEndlessUnlocked, bestEndless, runCoreCount, rankFor,
} from './physics.js';

const SAVE_KEY = 'neon-serpent-save-v1';
const $ = (id) => document.getElementById(id);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const MAX_SEGMENTS = 128;

// ---------------------------------------------------------------- save
let save = defaultSave();
try {
  const raw = localStorage.getItem(SAVE_KEY);
  if (raw) save = parseSave(raw);
} catch { /* storage unavailable — play without saving */ }
function persistSave() {
  try { localStorage.setItem(SAVE_KEY, serializeSave(save)); } catch { /* ignore */ }
}
const params = new URLSearchParams(location.search);
if (params.get('unlock') === '1') {
  save.unlocked = ARENAS.length;
  persistSave();
}
const settings = save.settings;

// ---------------------------------------------------------------- state
const state = {
  phase: 'menu', // 'menu' | 'playing' | 'paused' | 'complete' | 'gameover'
  arenaId: 1,
  run: null,
  demoRun: createRun(ARENAS[0]),
  demoTicks: 0,
  autopilot: false,
  trauma: 0,
  hitStopT: 0,
  slowMoT: 0,
  timeScale: 1,
  flashT: 0,
  readyT: 0,
  endTimer: null,
  lastDenied: null,
  lastEvent: null,
  fxCounts: { turn: 0, core: 0, gate: 0, reverse: 0, wall: 0, self: 0, won: 0, denied: 0, queuefull: 0 },
  muted: !!settings.muted,
};
let turnQueue = [];
let tickAcc = 0;
let prevBody = null; // cells before the last tick (for interpolation)
let deathAnim = null; // { t, dur } segments sink after a crash
let dprCap = 2;
let particleScale = 1;
let fpsEma = 60;
let fpsLowT = 0;
let lastPerfNow = 0;

// ---------------------------------------------------------------- audio
let audioCtx = null;
let masterGain = null;
let musicOn = settings.music !== false;
let sfxOn = settings.sfx !== false;
let musicPlaying = false;
let nextNoteTime = 0;
let musicStep = 0;
function ensureAudio() {
  if (audioCtx) { if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {}); return; }
  try {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    masterGain = audioCtx.createGain();
    masterGain.gain.value = (settings.volume ?? 60) / 100;
    masterGain.connect(audioCtx.destination);
  } catch { audioCtx = null; }
}
function tone(freq, dur, type = 'sine', gain = 0.2, slideTo = null, delay = 0) {
  if (!audioCtx || !masterGain) return;
  const t0 = audioCtx.currentTime + delay;
  const osc = audioCtx.createOscillator();
  const g = audioCtx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
  g.gain.setValueAtTime(gain, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g); g.connect(masterGain);
  osc.start(t0); osc.stop(t0 + dur + 0.02);
}
function playSfx(name) {
  if (!audioCtx || state.muted || !sfxOn) return;
  switch (name) {
    case 'turn': tone(520, 0.05, 'triangle', 0.07, 640); break;
    case 'core': tone(740, 0.14, 'sine', 0.2); tone(1108, 0.2, 'sine', 0.16, null, 0.06); break;
    case 'gate': tone(392, 0.16, 'triangle', 0.2); tone(587, 0.18, 'triangle', 0.18, null, 0.07); tone(880, 0.26, 'sine', 0.14, null, 0.14); break;
    // One voice per denied event — a reversal buzzes down, a full
    // queue clicks dry. The player learns the mistake by ear.
    case 'reverse': tone(280, 0.14, 'sawtooth', 0.1, 170); break;
    case 'denied': tone(160, 0.12, 'square', 0.1, 110); break;
    // Distinct crash voices (M3): the wall is a low thud, biting
    // your own trail is a higher double-crunch. 'crash' stays as an
    // alias of the wall voice for any older caller.
    case 'wall':
    case 'crash': tone(110, 0.42, 'sawtooth', 0.24, 42); tone(70, 0.5, 'sine', 0.3, 36, 0.02); break;
    case 'self': tone(340, 0.12, 'square', 0.16, 150); tone(260, 0.16, 'square', 0.14, 110, 0.07); tone(90, 0.4, 'sine', 0.22, 45, 0.03); break;
    case 'solve': [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.3, 'sine', 0.2, null, i * 0.09)); break;
    case 'hover': tone(900, 0.04, 'sine', 0.05); break;
    case 'click': tone(600, 0.07, 'triangle', 0.12, 400); break;
    default: break;
  }
}
const SCALE = [0, 3, 5, 7, 10, 12, 15];
function musicLift() {
  const run = state.phase === 'menu' ? state.demoRun : state.run;
  // Endless cores respawn, so the eaten flags read 0 — count via the
  // run's own counter so the lift keeps rising (M4).
  return musicLiftFor(run ? runCoreCount(run) : 0);
}
function scheduleMusic() {
  if (!audioCtx || !musicPlaying || state.muted || !musicOn) return;
  const lift = musicLift();
  while (nextNoteTime < audioCtx.currentTime + 0.25) {
    // Tempo lifts with cores eaten too (M3): +4 BPM per core, capped
    // in musicTempoFor — progress is audible as pace, density, pad
    // and octave together.
    const beat = 60 / musicTempoFor(lift);
    const stepIdx = musicStep % 16;
    const root = 110; // A2
    if (stepIdx % 4 === 0) {
      const t0 = nextNoteTime;
      const osc = audioCtx.createOscillator(); const g = audioCtx.createGain();
      osc.type = 'triangle'; osc.frequency.value = root;
      g.gain.setValueAtTime(0.10, t0); g.gain.exponentialRampToValueAtTime(0.0001, t0 + beat * 1.8);
      osc.connect(g); g.connect(masterGain); osc.start(t0); osc.stop(t0 + beat * 2);
    }
    // A soft pad chord fades in once two cores are eaten, so progress
    // is audible as harmony, not only as a denser arp.
    if (lift >= 3 && stepIdx % 8 === 0) {
      for (const semis of [0, 3, 7]) {
        const t0 = nextNoteTime;
        const osc = audioCtx.createOscillator(); const g = audioCtx.createGain();
        osc.type = 'sine'; osc.frequency.value = root * 2 * Math.pow(2, semis / 12);
        g.gain.setValueAtTime(0.028, t0); g.gain.exponentialRampToValueAtTime(0.0001, t0 + beat * 3.6);
        osc.connect(g); g.connect(masterGain); osc.start(t0); osc.stop(t0 + beat * 4);
      }
    }
    const density = stepIdx % Math.max(1, 5 - lift) === 0;
    if (density) {
      const semis = SCALE[(musicStep * 3 + lift) % SCALE.length] + (lift >= 3 ? 12 : 0);
      const t0 = nextNoteTime;
      const osc = audioCtx.createOscillator(); const g = audioCtx.createGain();
      osc.type = 'sine'; osc.frequency.value = root * 4 * Math.pow(2, semis / 12);
      g.gain.setValueAtTime(0.06, t0); g.gain.exponentialRampToValueAtTime(0.0001, t0 + beat * 0.9);
      osc.connect(g); g.connect(masterGain); osc.start(t0); osc.stop(t0 + beat);
    }
    nextNoteTime += beat / 2;
    musicStep++;
  }
}
function startMusic() {
  ensureAudio();
  if (!audioCtx) return;
  if (!musicPlaying) { musicPlaying = true; nextNoteTime = audioCtx.currentTime + 0.1; }
}
function stopMusic() { musicPlaying = false; }
function audioInfo() {
  return {
    hasAudio: !!audioCtx,
    musicOn,
    musicPlaying: musicPlaying && musicOn && !state.muted,
    sfxOn,
    muted: state.muted,
    lift: musicLift(),
    tempo: musicTempoFor(musicLift()),
    step: musicStep,
  };
}

// ---------------------------------------------------------------- three setup
let renderer = null;
let scene = null;
let camera = null;
let webglOK = true;
let arenaGroup = null;
let segmentMeshes = [];
let headMesh = null;
let headLight = null;
let coreVisuals = [];
let gateVisuals = [];
let currentArena = ARENAS[0];
const cameraTarget = new THREE.Vector3();
const cameraPos = new THREE.Vector3();
let menuOrbitT = 0;

try {
  renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  $('game-container').appendChild(renderer.domElement);
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x050514);
  scene.fog = new THREE.Fog(0x050514, 18, 46);
  camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 120);
  scene.add(new THREE.HemisphereLight(0x8fb8ff, 0x1a1030, 0.55));
  const dirLight = new THREE.DirectionalLight(0xffffff, 0.7);
  dirLight.position.set(6, 12, 4);
  scene.add(dirLight);
  const rim = new THREE.PointLight(0x9d4dff, 30, 40);
  rim.position.set(-8, 5, -6);
  scene.add(rim);
  // Starfield
  const starGeo = new THREE.BufferGeometry();
  const starPos = new Float32Array(400 * 3);
  for (let i = 0; i < 400; i++) {
    const r = 34 + Math.random() * 20;
    const th = Math.random() * Math.PI * 2;
    const ph = Math.acos(2 * Math.random() - 1);
    starPos[i * 3] = r * Math.sin(ph) * Math.cos(th);
    starPos[i * 3 + 1] = Math.abs(r * Math.cos(ph)) * 0.7 - 4;
    starPos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
  }
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  scene.add(new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0x9db8d6, size: 0.14, sizeAttenuation: true })));
} catch (err) {
  webglOK = false;
}

// ---------------------------------------------------------------- particles (pooled)
const P_MAX = 300;
let pGeo = null; let pPoints = null;
const pPos = new Float32Array(P_MAX * 3);
const pCol = new Float32Array(P_MAX * 3);
const pVel = new Float32Array(P_MAX * 3);
const pLife = new Float32Array(P_MAX);
let pCursor = 0;
if (scene) {
  pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
  pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
  pPoints = new THREE.Points(pGeo, new THREE.PointsMaterial({ size: 0.13, vertexColors: true, transparent: true, opacity: 0.95, depthWrite: false }));
  pPoints.frustumCulled = false;
  scene.add(pPoints);
}
function spawnParticles(x, y, z, hex, n, spread = 1.6, up = 2.4) {
  if (!pPoints) return;
  const c = new THREE.Color(hex);
  const count = Math.max(1, Math.round(n * particleScale));
  for (let i = 0; i < count; i++) {
    const idx = pCursor; pCursor = (pCursor + 1) % P_MAX;
    pPos[idx * 3] = x; pPos[idx * 3 + 1] = y; pPos[idx * 3 + 2] = z;
    pCol[idx * 3] = c.r; pCol[idx * 3 + 1] = c.g; pCol[idx * 3 + 2] = c.b;
    pVel[idx * 3] = (Math.random() - 0.5) * spread;
    pVel[idx * 3 + 1] = Math.random() * up;
    pVel[idx * 3 + 2] = (Math.random() - 0.5) * spread;
    pLife[idx] = 0.5 + Math.random() * 0.5;
  }
}
function updateParticles(dt) {
  if (!pPoints) return;
  for (let i = 0; i < P_MAX; i++) {
    if (pLife[i] <= 0) { pPos[i * 3 + 1] = -50; continue; }
    pLife[i] -= dt;
    pVel[i * 3 + 1] -= 5.5 * dt;
    pPos[i * 3] += pVel[i * 3] * dt;
    pPos[i * 3 + 1] += pVel[i * 3 + 1] * dt;
    pPos[i * 3 + 2] += pVel[i * 3 + 2] * dt;
  }
  pGeo.attributes.position.needsUpdate = true;
  pGeo.attributes.color.needsUpdate = true;
}
function particlesAlive() {
  let n = 0;
  for (let i = 0; i < P_MAX; i++) if (pLife[i] > 0) n++;
  return n;
}

// ---------------------------------------------------------------- feel
function addTrauma(amount) { state.trauma = clamp(state.trauma + amount, 0, 1); }
function hitStop(dur) {
  if (dur > 0) { state.hitStopT = Math.max(state.hitStopT, dur); state.timeScale = 0; }
}
function flashScreen(strength) {
  if (settings.flash === false) return;
  state.flashT = Math.max(state.flashT, strength);
  $('hit-flash').style.opacity = String(clamp(strength, 0, 1));
}
function scorePop(text, screenX, screenY) {
  state.lastPop = text;
  const el = document.createElement('div');
  el.className = 'pop';
  el.textContent = text;
  el.style.left = screenX + 'px';
  el.style.top = screenY + 'px';
  $('pops').appendChild(el);
  setTimeout(() => el.remove(), 1250);
}
let toastTimer = null;
function toast(msg, seconds = 2.2) {
  const el = $('hud-toast');
  el.textContent = msg;
  el.classList.add('show');
  $('sr-status').textContent = msg;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, seconds * 1000);
}
function hideToast() {
  $('hud-toast').classList.remove('show');
  $('sr-status').textContent = '';
}
function feedback(event, worldPos = null, popText = null) {
  const tier = FEEDBACK[event] || FEEDBACK.denied;
  state.fxCounts[event] = (state.fxCounts[event] || 0) + 1;
  playSfx(tier.sfx);
  addTrauma(tier.trauma);
  hitStop(tier.hitStop);
  if (tier.flash > 0) flashScreen(tier.flash);
  if (worldPos && tier.particles > 0) {
    spawnParticles(worldPos.x, worldPos.y, worldPos.z, worldPos.hex || '#22e6ff', tier.particles);
  }
  if (popText && worldPos) {
    const s = worldToScreen(worldPos.x, worldPos.y, worldPos.z);
    if (s) scorePop(popText, s.x, s.y);
  }
}

// ---------------------------------------------------------------- arena scene
function cellToWorld(arena, x, y, z) {
  return { x: x - (arena.w - 1) / 2, y, z: z - (arena.d - 1) / 2 };
}
function disposeGroup(group) {
  group.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) (Array.isArray(obj.material) ? obj.material : [obj.material]).forEach((mt) => mt.dispose());
  });
}
const BODY_COLORS = ['#22e6ff', '#4d9dff', '#9d4dff', '#ff2e9e'];
function bodyColor(i, total) {
  const t = total <= 1 ? 0 : i / (total - 1);
  const a = new THREE.Color(BODY_COLORS[0]);
  const b = new THREE.Color(BODY_COLORS[BODY_COLORS.length - 1]);
  return a.lerp(b, t);
}
function buildArenaScene(arena) {
  currentArena = arena;
  if (!scene) return;
  if (arenaGroup) { scene.remove(arenaGroup); disposeGroup(arenaGroup); }
  arenaGroup = new THREE.Group();
  coreVisuals = [];
  gateVisuals = [];
  segmentMeshes = [];
  const accent = new THREE.Color(arena.accent);
  // Floor: one plane + grid so the volume's base reads instantly.
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(arena.w, arena.d),
    new THREE.MeshStandardMaterial({ color: 0x10102c, emissive: 0x0a0a2e, roughness: 0.7, metalness: 0.2 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.5;
  arenaGroup.add(floor);
  const grid = new THREE.GridHelper(Math.max(arena.w, arena.d), Math.max(arena.w, arena.d), 0x2a4a8f, 0x1c2f5e);
  grid.position.y = -0.49;
  grid.material.transparent = true;
  grid.material.opacity = 0.7;
  arenaGroup.add(grid);
  // Volume frame: glowing edges of the bounding box.
  const boxGeo = new THREE.BoxGeometry(arena.w, arena.h, arena.d);
  const frame = new THREE.LineSegments(
    new THREE.EdgesGeometry(boxGeo),
    new THREE.LineBasicMaterial({ color: accent, transparent: true, opacity: 0.85 }),
  );
  frame.position.y = (arena.h - 1) / 2;
  arenaGroup.add(frame);
  // Wall blocks.
  const wallGeo = new THREE.BoxGeometry(0.92, 0.92, 0.92);
  const wallMat = new THREE.MeshStandardMaterial({ color: 0x2a1450, emissive: 0x3d1a78, emissiveIntensity: 0.55, roughness: 0.5 });
  const wallEdgeMat = new THREE.LineBasicMaterial({ color: 0x9d4dff });
  for (const key of arena.walls) {
    const [x, y, z] = key.split(',').map(Number);
    const w = cellToWorld(arena, x, y, z);
    const wall = new THREE.Mesh(wallGeo, wallMat);
    wall.position.set(w.x, w.y, w.z);
    arenaGroup.add(wall);
    const we = new THREE.LineSegments(new THREE.EdgesGeometry(wallGeo), wallEdgeMat);
    we.position.copy(wall.position);
    arenaGroup.add(we);
  }
  // Start ring.
  {
    const w = cellToWorld(arena, arena.start.x, arena.start.y, arena.start.z);
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.3, 0.42, 32),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, side: THREE.DoubleSide }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(w.x, w.y - 0.48, w.z);
    arenaGroup.add(ring);
  }
  // Cores: spinning octahedra with a soft pillar of light.
  for (const c of arena.cores) {
    const w = cellToWorld(arena, c.x, c.y, c.z);
    const gem = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.3),
      new THREE.MeshStandardMaterial({ color: 0x7dff4d, emissive: 0x7dff4d, emissiveIntensity: 1.2, roughness: 0.2 }),
    );
    gem.position.set(w.x, w.y, w.z);
    arenaGroup.add(gem);
    const pillar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.14, 1.4, 10, 1, true),
      new THREE.MeshBasicMaterial({ color: 0x7dff4d, transparent: true, opacity: 0.28, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
    );
    pillar.position.set(w.x, w.y, w.z);
    arenaGroup.add(pillar);
    coreVisuals.push({ index: c.index, gem, pillar, baseY: w.y });
  }
  // Gates: gold torus rings.
  for (const g of arena.gates) {
    const w = cellToWorld(arena, g.x, g.y, g.z);
    const torus = new THREE.Mesh(
      new THREE.TorusGeometry(0.42, 0.06, 12, 36),
      new THREE.MeshStandardMaterial({ color: 0xffdf2e, emissive: 0xffdf2e, emissiveIntensity: 1.1, roughness: 0.3 }),
    );
    torus.position.set(w.x, w.y, w.z);
    arenaGroup.add(torus);
    gateVisuals.push({ index: g.index, torus });
  }
  // Serpent: pooled segment spheres (shared geometry), head distinct.
  // Segment radius 0.4 (diameter 0.8 on a 1-cell spacing) so the body
  // reads as one continuous serpent, not a dotted chain.
  const segGeo = new THREE.SphereGeometry(0.4, 18, 14);
  for (let i = 0; i < MAX_SEGMENTS; i++) {
    const mat = new THREE.MeshStandardMaterial({ color: 0x22e6ff, emissive: 0x22e6ff, emissiveIntensity: 0.7, roughness: 0.35 });
    const seg = new THREE.Mesh(segGeo, mat);
    seg.visible = false;
    arenaGroup.add(seg);
    segmentMeshes.push(seg);
  }
  headMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.46, 20, 16),
    new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x22e6ff, emissiveIntensity: 0.9, roughness: 0.25 }),
  );
  arenaGroup.add(headMesh);
  headLight = new THREE.PointLight(accent, 2.5, 9);
  arenaGroup.add(headLight);
  scene.add(arenaGroup);
  const run = state.phase === 'menu' ? state.demoRun : state.run;
  if (run) placeSerpent(run, 1);
}
// Position the serpent meshes. alpha interpolates prevBody -> body
// (alpha 1 = current cells). Segments beyond the current length hide;
// a grown segment starts from the old tail position.
function placeSerpent(run, alpha) {
  if (!headMesh) return;
  const body = run.body;
  const prev = prevBody || body;
  const at = (i) => {
    const cur = body[i];
    const old = prev[Math.min(i, prev.length - 1)] || cur;
    const a = cellToWorld(currentArena, old.x, old.y, old.z);
    const b = cellToWorld(currentArena, cur.x, cur.y, cur.z);
    return { x: a.x + (b.x - a.x) * alpha, y: a.y + (b.y - a.y) * alpha, z: a.z + (b.z - a.z) * alpha };
  };
  const hp = at(0);
  headMesh.position.set(hp.x, hp.y, hp.z);
  if (deathAnim) headMesh.position.y -= deathAnim.t * deathAnim.t * 3;
  if (headLight) headLight.position.set(hp.x, hp.y + 1.4, hp.z);
  for (let i = 0; i < segmentMeshes.length; i++) {
    const seg = segmentMeshes[i];
    if (i >= body.length - 1) { seg.visible = false; continue; }
    const p = at(i + 1);
    seg.visible = true;
    seg.position.set(p.x, p.y, p.z);
    if (deathAnim) seg.position.y -= deathAnim.t * deathAnim.t * 3;
    const col = bodyColor(i + 1, body.length);
    seg.material.color.copy(col);
    seg.material.emissive.copy(col);
    const s = 1 - (i / Math.max(1, body.length)) * 0.35;
    seg.scale.set(s, s, s);
  }
}
function syncArenaVisuals(run, t) {
  for (const v of coreVisuals) {
    const core = run.cores[v.index];
    const eaten = core.eaten;
    v.gem.visible = !eaten;
    v.pillar.visible = !eaten;
    if (!eaten) {
      // Position from the live cell every frame: campaign cores are
      // static, Endless cores respawn elsewhere (M4).
      const w = cellToWorld(currentArena, core.x, core.y, core.z);
      v.gem.position.set(w.x, w.y + Math.sin(t * 2.2 + v.index * 1.7) * 0.08, w.z);
      v.pillar.position.set(w.x, w.y, w.z);
      v.gem.rotation.y = t * 1.6;
      v.gem.rotation.x = Math.sin(t * 1.3 + v.index) * 0.4;
    }
  }
  for (const v of gateVisuals) {
    const gate = run.gates[v.index];
    const used = gate.used;
    const w = cellToWorld(currentArena, gate.x, gate.y, gate.z);
    v.torus.position.set(w.x, w.y, w.z);
    v.torus.rotation.y = t * 1.2;
    v.torus.material.emissiveIntensity = used ? 0.15 : 1.1 + Math.sin(t * 3 + v.index) * 0.25;
    v.torus.material.opacity = used ? 0.35 : 1;
    v.torus.material.transparent = used;
  }
}

// ---------------------------------------------------------------- ticking
function queueTurn(dir) {
  // A turn pressed while paused names itself (M3 — M2 known issue:
  // turns while paused were discarded silently, Tide lesson).
  if (state.phase === 'paused') {
    state.lastDenied = 'paused';
    feedback('denied');
    toast('Paused — resume to steer');
    return false;
  }
  if (state.phase !== 'playing' || !state.run) return false;
  // Pressing the heading you already have (or the turn already last
  // in the queue) is a no-op that must not waste a queue slot (M2
  // known issue) — the turn is already coming, nothing is lost.
  const lastQueued = turnQueue.length > 0 ? turnQueue[turnQueue.length - 1] : state.run.dir;
  if (dir === lastQueued) return true;
  // A full queue must never swallow an input silently (Tide lesson).
  if (turnQueue.length >= 3) {
    state.lastDenied = 'queuefull';
    feedback('queuefull');
    toast('Too fast — one turn at a time');
    return false;
  }
  turnQueue.push(dir);
  return true;
}
function doTick(run, dir, isDemo = false) {
  prevBody = run.body.map((c) => ({ ...c }));
  const dirBefore = run.dir;
  const outcome = step(run, dir);
  const ev = run.lastEvent;
  if (isDemo) return outcome;
  const h = head(run);
  const hw = cellToWorld(currentArena, h.x, h.y, h.z);
  const pos = { x: hw.x, y: hw.y + 0.3, z: hw.z, hex: '#22e6ff' };
  if (run.lastDenied === 'reverse') {
    state.lastDenied = 'reverse';
    // Pop as well as toast (M3 playtest fix): the single-slot toast
    // can be overwritten by a core toast in the same second, and the
    // refusal must never read as silence.
    feedback('reverse', pos, 'No reverse!');
    toast("Can't reverse into your own neck");
  } else if (dir && dir !== dirBefore && ev && ev.type === 'moved') {
    // Turn bundle carries a small head puff now (M3) so a queued
    // turn reads on screen, not only in the heading.
    feedback('turn', pos);
  }
  if (outcome === 'core' && ev) {
    if (ev.endless) {
      feedback('core', { ...pos, hex: '#7dff4d' }, `+${CORE_SCORE} Core ${ev.eaten}`);
      toast(`Core ${ev.eaten} — length ${length(run)} · tick ${run.arena.tickMs}ms`);
    } else {
      feedback('core', { ...pos, hex: '#7dff4d' }, `+${CORE_SCORE} Core ${ev.eaten}/${ev.total}`);
      toast(`Core eaten! (${ev.eaten}/${ev.total}) — length ${length(run)}`);
    }
  } else if (outcome === 'gate' && ev) {
    // The pop names the bonus and the trim (or the minimum-length
    // no-trim) so a gate never reads as a dead event (M3).
    feedback('gate', { ...pos, hex: '#ffdf2e' }, ev.trimmed > 0 ? `+${GATE_SCORE} Gate! −${ev.trimmed} length` : `+${GATE_SCORE} Gate! · min length`);
    toast(ev.trimmed > 0 ? `Gate threaded +${GATE_SCORE} — shed ${ev.trimmed} segments` : `Gate threaded +${GATE_SCORE} — already at minimum length, nothing to shed`);
  } else if (outcome === 'wall') {
    feedback('wall', { ...pos, hex: '#ff5470' }, 'WALL!');
    toast('Wall!');
    deathAnim = { t: 0, dur: 0.7 };
    state.endTimer = 0.85;
  } else if (outcome === 'self') {
    feedback('self', { ...pos, hex: '#ff5470' }, 'OWN TRAIL!');
    toast('You bit your own trail!');
    deathAnim = { t: 0, dur: 0.7 };
    state.endTimer = 0.85;
  } else if (outcome === 'won') {
    feedback('won', { ...pos, hex: '#ffdf2e' }, 'CLEAR!');
    toast('All cores eaten — arena clear!');
    state.slowMoT = 0.9;
    state.endTimer = 0.9;
  }
  updateHUD();
  return outcome;
}
// ---------------------------------------------------------------- screens
const SCREEN_IDS = ['menu', 'arenas', 'howto', 'settings', 'pause', 'complete', 'gameover'];
let screenStack = ['menu'];
function showOnly(id) {
  for (const s of SCREEN_IDS) $(s).classList.toggle('hidden', s !== id);
}
function focusFirst(id) {
  const el = $(id).querySelector('.btn.primary, .btn, input, select');
  if (el) el.focus();
}
function pushScreen(id) {
  screenStack.push(id);
  showOnly(id);
  focusFirst(id);
}
function popScreen() {
  screenStack.pop();
  const top = screenStack[screenStack.length - 1] || 'menu';
  showOnly(top);
  focusFirst(top);
}
function hoverFeedback(el) {
  el.addEventListener('mouseenter', () => playSfx('hover'));
  el.addEventListener('click', () => playSfx('click'));
}
function fmtTime(t) {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return m + ':' + s.toFixed(1).padStart(4, '0');
}
function buildArenaCards(container, onPick) {
  container.innerHTML = '';
  for (const arena of ARENAS) {
    const unlocked = isArenaUnlocked(save, arena.id);
    const best = save.best[arena.id];
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'track-card' + (arena.id === state.arenaId ? ' selected' : '');
    card.disabled = !unlocked;
    card.innerHTML = `<span class="tc-name">${arena.id}. ${arena.name}</span>` +
      `<span class="tc-meta">${arena.cores.length} cores · ${arena.gates.length} gate${arena.gates.length > 1 ? 's' : ''} · par ${arena.parTicks} ticks</span>` +
      `<span class="tc-best">${best ? 'Best ' + best.score + (best.rank ? ` · <span class="rank-badge rank-${best.rank}">Rank ${best.rank}</span>` : '') : (unlocked ? 'Not cleared yet' : 'Locked — clear the previous arena')}</span>`;
    card.addEventListener('click', () => onPick(arena.id));
    hoverFeedback(card);
    container.appendChild(card);
  }
}
function updateMenuText() {
  const cleared = Object.keys(save.best).filter((id) => save.best[id] && save.best[id].won).length;
  $('menu-best').textContent = cleared > 0 ? `Cleared ${cleared}/${ARENAS.length} arenas` : '';
  $('menu-hint').textContent = '';
  const arena = arenaById(state.arenaId);
  $('arena-hint').textContent = arena ? `Selected: ${arena.name} — ${arena.hint}` : '';
  // Endless Serpent (M4): locked until arena 1 is cleared; the best
  // cores/score ride under the button once banked.
  const eb = bestEndless(save);
  const endlessBtn = $('btn-endless');
  if (endlessBtn) {
    endlessBtn.disabled = !isEndlessUnlocked(save);
    endlessBtn.textContent = isEndlessUnlocked(save) ? 'Endless Serpent' : 'Endless Serpent (clear Arena 1)';
  }
  $('menu-endless-best').textContent = eb.bestCores > 0
    ? `Endless best: ${eb.bestCores} cores · ${eb.bestScore} pts`
    : '';
}
function updateMuteButtons() {
  const label = state.muted ? 'Sound: Off' : 'Sound: On';
  $('btn-mute-menu').textContent = label;
  $('btn-mute-hud').textContent = label;
  $('btn-mute-pause').textContent = label;
}
function toggleMute() {
  state.muted = !state.muted;
  settings.muted = state.muted;
  persistSave();
  updateMuteButtons();
  if (!state.muted) { ensureAudio(); startMusic(); }
}
function showMenu() {
  state.phase = 'menu';
  state.autopilot = false;
  state.run = null;
  turnQueue = [];
  tickAcc = 0;
  deathAnim = null;
  state.endTimer = null;
  hideToast();
  $('hud').classList.add('hidden');
  $('touch-controls').classList.add('hidden');
  state.demoRun = createRun(ARENAS[0]);
  state.demoTicks = 0;
  prevBody = null;
  buildArenaScene(ARENAS[0]);
  buildArenaCards($('arena-select'), (id) => { state.arenaId = id; updateMenuText(); buildArenaCards($('arena-select'), (i2) => { state.arenaId = i2; updateMenuText(); }); });
  updateMenuText();
  updateMuteButtons();
  screenStack = ['menu'];
  showOnly('menu');
  focusFirst('menu');
}

// ---------------------------------------------------------------- run control
function beginRun(run) {
  ensureAudio();
  startMusic();
  state.run = run;
  state.phase = 'playing';
  state.autopilot = false;
  state.readyT = 0.5;
  state.endTimer = null;
  state.lastDenied = null;
  state.lastEvent = null;
  turnQueue = [];
  tickAcc = 0;
  deathAnim = null;
  prevBody = null;
  hideToast();
  buildArenaScene(state.run.arena);
  placeSerpent(state.run, 1);
  $('hud').classList.remove('hidden');
  $('touch-controls').classList.remove('hidden');
  screenStack = [];
  showOnly(null);
  updateHUD();
  toast(state.run.arena.hint, 3);
}
function startArena(id, unlockedOverride = false) {
  if (!unlockedOverride && !isArenaUnlocked(save, id)) return;
  state.arenaId = id;
  beginRun(startRun(id));
}
// Endless Serpent (M4): seeded volume, cores/gates respawn, tick
// tightens per core. A fresh seed per run unless one is pinned
// (?endless=1&seed=N playtest path, not player-facing UI).
function startEndless(seed, unlockedOverride = false) {
  if (!unlockedOverride && !isEndlessUnlocked(save)) return;
  const s = Number.isInteger(seed) && seed > 0 ? seed : (Date.now() % 1000000000) + 1;
  state.endlessSeed = s;
  beginRun(createEndlessRun(s));
}
function restartArena() {
  if (state.run && state.run.endless) { startEndless(state.endlessSeed, true); return; }
  startArena(state.arenaId, true);
}
function endRun() {
  const run = state.run;
  if (!run) return;
  hideToast();
  if (run.endless) {
    // Endless Serpent (M4): the run always ends in a crash; bank the
    // cores + score (max-only) and name the cause like the campaign.
    state.phase = 'gameover';
    const before = bestEndless(save);
    const newBest = run.endlessCores > before.bestCores || run.score > before.bestScore;
    recordEndlessBest(save, run.endlessCores, run.score);
    persistSave();
    const eb = bestEndless(save);
    $('gameover-title').textContent = 'Endless Over';
    $('gameover-detail').textContent = run.loseReason === 'wall'
      ? `The serpent hit a wall on tick ${run.ticks} after ${run.endlessCores} cores at length ${length(run)} (tick ${run.arena.tickMs}ms). The coil rides again.`
      : `The serpent bit its own trail on tick ${run.ticks} after ${run.endlessCores} cores at length ${length(run)} (tick ${run.arena.tickMs}ms). Gates shed length — use them before the coil tightens.`;
    $('gameover-best').textContent = `Score ${run.score}${newBest ? ' — new best!' : ''} · Endless best: ${eb.bestCores} cores · ${eb.bestScore} pts`;
    $('touch-controls').classList.add('hidden');
    screenStack = ['gameover'];
    showOnly('gameover');
    focusFirst('gameover');
    return;
  }
  if (run.phase === 'won') {
    state.phase = 'complete';
    recordBest(save, run.arena.id, { won: true, score: run.score, ticks: run.ticks, time: run.time });
    persistSave();
    const last = run.arena.id === ARENAS.length;
    $('complete-title').textContent = last ? 'All Arenas Clear' : 'Arena Cleared';
    $('complete-score').textContent = 'Score ' + run.score;
    // Clear rank (M4): S within 1.5x par ticks, A within 2.2x, else B.
    const rank = rankFor(run.arena, run.ticks);
    const rankEl = $('complete-rank');
    rankEl.textContent = `Rank ${rank}`;
    rankEl.className = 'complete-rank rank-' + rank;
    $('complete-parts').textContent = `Clear ${run.scoreParts.clear} + Cores ${run.scoreParts.cores} + Gates ${run.scoreParts.gates} + Time ${run.scoreParts.time} = ${run.scoreParts.total}`;
    $('complete-detail').textContent = `${run.ticks} ticks (par ${run.arena.parTicks}) in ${fmtTime(run.time)} · final length ${length(run)}`;
    const best = save.best[run.arena.id];
    $('complete-best').textContent = best ? `Best ${best.score}` : '';
    $('btn-next').classList.toggle('hidden', last);
    $('touch-controls').classList.add('hidden');
    screenStack = ['complete'];
    showOnly('complete');
    focusFirst('complete');
  } else {
    state.phase = 'gameover';
    $('gameover-title').textContent = 'Run Over';
    $('gameover-detail').textContent = run.loseReason === 'wall'
      ? `The serpent hit a wall on tick ${run.ticks} with ${coresEaten(run)}/${run.cores.length} cores eaten at length ${length(run)}. Route wide — the body closes doors behind you.`
      : `The serpent bit its own trail on tick ${run.ticks} with ${coresEaten(run)}/${run.cores.length} cores eaten at length ${length(run)}. Gates shed length — use them before the coil tightens.`;
    const best = save.best[run.arena.id];
    $('gameover-best').textContent = best ? `Best ${best.score}` : 'No clear yet — the next coil is yours.';
    $('touch-controls').classList.add('hidden');
    screenStack = ['gameover'];
    showOnly('gameover');
    focusFirst('gameover');
  }
}
function quitToMenu() {
  // Banking on quit too (M4): an Endless run abandoned mid-coil still
  // counts — recordEndlessBest is max-only, so this never hurts.
  if (state.run && state.run.endless && state.run.phase === 'playing') {
    recordEndlessBest(save, state.run.endlessCores, state.run.score);
    persistSave();
  }
  showMenu();
}
function pauseGame() {
  if (state.phase !== 'playing') return;
  state.phase = 'paused';
  screenStack = ['pause'];
  showOnly('pause');
  focusFirst('pause');
}
function resumeGame() {
  if (state.phase !== 'paused') return;
  state.phase = 'playing';
  screenStack = [];
  showOnly(null);
}
function togglePause() {
  if (state.phase === 'playing') pauseGame();
  else if (state.phase === 'paused') resumeGame();
}

// ---------------------------------------------------------------- HUD
function updateHUD() {
  const run = state.run;
  if (!run) return;
  if (run.endless) {
    // Endless HUD (M4): current run state only — cores ridden, gates
    // threaded, live tick speed; best from the endless bank.
    $('hud-arena').textContent = 'Endless Serpent';
    const eb = bestEndless(save);
    $('hud-best').textContent = eb.bestScore > 0 ? 'Best ' + eb.bestScore : 'Best —';
    $('hud-time').textContent = fmtTime(run.time);
    $('hud-cores').textContent = `Cores ${run.endlessCores}`;
    $('hud-length').textContent = `Length ${length(run)}`;
    $('hud-gates').textContent = `Gates ${run.endlessGates}`;
    $('hud-score').textContent = `Score ${run.score}`;
    return;
  }
  $('hud-arena').textContent = `Arena ${run.arena.id} — ${run.arena.name}`;
  const best = save.best[run.arena.id];
  $('hud-best').textContent = best ? 'Best ' + best.score : 'Best —';
  $('hud-time').textContent = fmtTime(run.time);
  $('hud-cores').textContent = `Cores ${coresEaten(run)}/${run.cores.length}`;
  $('hud-length').textContent = `Length ${length(run)}`;
  // Gates readout (M3): gates are the length-control resource, so
  // the HUD names how many are spent — current run state only.
  const gatesUsed = run.gates.filter((g) => g.used).length;
  $('hud-gates').textContent = `Gates ${gatesUsed}/${run.gates.length}`;
  $('hud-score').textContent = `Score ${run.score}`;
}

// ---------------------------------------------------------------- settings
function applySettings() {
  if (masterGain) masterGain.gain.value = state.muted ? 0 : (settings.volume ?? 60) / 100;
  document.body.classList.toggle('high-contrast', !!settings.contrast);
  document.body.classList.toggle('text-large', settings.textSize === 'large');
  document.body.classList.toggle('text-xlarge', settings.textSize === 'xlarge');
  $('volume-range').value = settings.volume ?? 60;
  $('volume-value').textContent = (settings.volume ?? 60) + '%';
  $('shake-range').value = settings.shake ?? 100;
  $('shake-value').textContent = (settings.shake ?? 100) + '%';
  $('shake-range-pause').value = settings.shake ?? 100;
  $('shake-value-pause').textContent = (settings.shake ?? 100) + '%';
  $('music-toggle').checked = settings.music !== false;
  $('sfx-toggle').checked = settings.sfx !== false;
  $('reduce-flashing').checked = settings.flash === false;
  $('text-size-select').value = settings.textSize || 'normal';
  $('high-contrast-toggle').checked = !!settings.contrast;
  musicOn = settings.music !== false;
  sfxOn = settings.sfx !== false;
}
function setShake(pct) {
  settings.shake = clamp(Math.round(pct), 0, 100);
  persistSave();
  applySettings();
}
function setFlash(on) {
  settings.flash = !!on;
  persistSave();
  applySettings();
}
function setMusic(on) {
  settings.music = !!on;
  musicOn = !!on;
  persistSave();
  applySettings();
  if (on) startMusic(); else stopMusic();
}
function setSfx(on) {
  settings.sfx = !!on;
  sfxOn = !!on;
  persistSave();
  applySettings();
}
function setTextSize(v) {
  settings.textSize = v;
  persistSave();
  applySettings();
}
function setContrast(on) {
  settings.contrast = !!on;
  persistSave();
  applySettings();
}

// ---------------------------------------------------------------- input
const KEY_DIRS = {
  ArrowUp: 'N', KeyW: 'N', ArrowDown: 'S', KeyS: 'S',
  ArrowLeft: 'W', KeyA: 'W', ArrowRight: 'E', KeyD: 'E',
  KeyE: 'U', PageUp: 'U', KeyQ: 'D', PageDown: 'D',
};
window.addEventListener('keydown', (e) => {
  if (KEY_DIRS[e.code]) {
    e.preventDefault();
    // Paused turns route through queueTurn too, so the refusal is
    // named instead of swallowed (M3).
    if (state.phase === 'playing' || state.phase === 'paused') { ensureAudio(); queueTurn(KEY_DIRS[e.code]); }
    return;
  }
  switch (e.code) {
    case 'KeyR': if (state.phase === 'playing' || state.phase === 'complete' || state.phase === 'gameover') restartArena(); break;
    case 'KeyP': togglePause(); break;
    case 'KeyM': toggleMute(); break;
    case 'Escape':
      if (state.phase === 'playing') pauseGame();
      else if (state.phase === 'paused') resumeGame();
      else if (screenStack.length > 1) popScreen();
      break;
    default: break;
  }
});
function bindPad(id, dir) {
  const el = $(id);
  el.addEventListener('click', () => {
    ensureAudio();
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 150);
    queueTurn(dir);
  });
  hoverFeedback(el);
}
bindPad('btn-turn-n', 'N');
bindPad('btn-turn-s', 'S');
bindPad('btn-turn-w', 'W');
bindPad('btn-turn-e', 'E');
bindPad('btn-turn-u', 'U');
bindPad('btn-turn-d', 'D');
// Swipe to steer (floor plane).
let swipeStart = null;
if (renderer) {
  renderer.domElement.addEventListener('pointerdown', (e) => { swipeStart = { x: e.clientX, y: e.clientY }; });
  renderer.domElement.addEventListener('pointerup', (e) => {
    if (!swipeStart || state.phase !== 'playing') { swipeStart = null; return; }
    const dx = e.clientX - swipeStart.x;
    const dy = e.clientY - swipeStart.y;
    swipeStart = null;
    if (Math.hypot(dx, dy) < 24) return;
    queueTurn(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'E' : 'W') : (dy > 0 ? 'S' : 'N'));
  });
}

// ---------------------------------------------------------------- buttons
document.querySelectorAll('.btn, .icon-btn').forEach(hoverFeedback);
$('btn-play').addEventListener('click', () => { ensureAudio(); startArena(state.arenaId); });
$('btn-endless').addEventListener('click', () => { ensureAudio(); startEndless(); });
$('btn-arenas').addEventListener('click', () => {
  buildArenaCards($('arena-grid'), (id) => startArena(id));
  $('arenas-hint').textContent = 'Clear an arena to unlock the next. Eat every core; gates shed length.';
  pushScreen('arenas');
});
$('btn-arenas-back').addEventListener('click', () => popScreen());
$('btn-howto').addEventListener('click', () => pushScreen('howto'));
$('btn-howto-close').addEventListener('click', () => popScreen());
$('btn-settings').addEventListener('click', () => pushScreen('settings'));
$('btn-settings-close').addEventListener('click', () => popScreen());
$('btn-mute-menu').addEventListener('click', toggleMute);
$('btn-mute-hud').addEventListener('click', toggleMute);
$('btn-mute-pause').addEventListener('click', toggleMute);
$('btn-pause').addEventListener('click', pauseGame);
$('btn-resume').addEventListener('click', resumeGame);
$('btn-restart').addEventListener('click', () => restartArena());
$('btn-quit').addEventListener('click', quitToMenu);
$('btn-next').addEventListener('click', () => startArena(state.arenaId + 1, true));
$('btn-replay').addEventListener('click', () => restartArena());
$('btn-retry').addEventListener('click', () => restartArena());
$('btn-menu-complete').addEventListener('click', quitToMenu);
$('btn-menu-over').addEventListener('click', quitToMenu);
$('volume-range').addEventListener('input', (e) => {
  settings.volume = Number(e.target.value);
  persistSave(); applySettings();
});
$('shake-range').addEventListener('input', (e) => setShake(Number(e.target.value)));
$('shake-range-pause').addEventListener('input', (e) => setShake(Number(e.target.value)));
$('music-toggle').addEventListener('change', (e) => setMusic(e.target.checked));
$('sfx-toggle').addEventListener('change', (e) => setSfx(e.target.checked));
$('reduce-flashing').addEventListener('change', (e) => setFlash(!e.target.checked));
$('text-size-select').addEventListener('change', (e) => setTextSize(e.target.value));
$('high-contrast-toggle').addEventListener('change', (e) => setContrast(e.target.checked));

// ---------------------------------------------------------------- camera + screen space
function worldToScreen(x, y, z) {
  if (!camera || !renderer) return null;
  const v = new THREE.Vector3(x, y, z).project(camera);
  return { x: (v.x * 0.5 + 0.5) * window.innerWidth, y: (-v.y * 0.5 + 0.5) * window.innerHeight };
}
function frameCamera(dt, run, orbiting) {
  if (!camera) return;
  const arena = currentArena;
  const span = Math.max(arena.w, arena.d, arena.h * 1.4);
  const aspect = window.innerWidth / window.innerHeight;
  const dist = span * (aspect < 1 ? 2.1 : 1.05) + (aspect < 1 ? 3.4 : 2.6);
  if (scene && scene.fog) { scene.fog.near = dist * 0.9; scene.fog.far = dist * 2.4; }
  let tx = 0; let tz = 0;
  if (run) {
    const h = head(run);
    const w = cellToWorld(arena, h.x, h.y, h.z);
    const follow = aspect < 1 ? 0.12 : 0.22;
    tx = w.x * follow; tz = w.z * follow;
  }
  if (orbiting && aspect >= 1) tx -= span * 0.3;
  cameraTarget.lerp(new THREE.Vector3(tx, (arena.h - 1) / 2, tz), 1 - Math.pow(0.001, dt));
  let px = cameraTarget.x;
  let pz = cameraTarget.z + dist * 0.8;
  if (orbiting) {
    menuOrbitT += dt * 0.12;
    px = cameraTarget.x + Math.sin(menuOrbitT) * dist * 0.32;
    pz = cameraTarget.z + Math.cos(menuOrbitT) * dist * 0.8;
  }
  cameraPos.lerp(new THREE.Vector3(px, dist * 0.9 + (arena.h - 1) / 2, pz), 1 - Math.pow(0.001, dt));
  camera.position.copy(cameraPos);
  const shakeAmp = (state.trauma * state.trauma) * 0.35 * ((settings.shake ?? 100) / 100);
  if (shakeAmp > 0.0005) {
    camera.position.x += (Math.random() - 0.5) * shakeAmp;
    camera.position.y += (Math.random() - 0.5) * shakeAmp;
  }
  camera.lookAt(cameraTarget.x, cameraTarget.y, cameraTarget.z);
}

// ---------------------------------------------------------------- fps guard
function stepFpsGuard() {
  if (dprCap > 1.5) dprCap = 1.5;
  else if (dprCap > 1) dprCap = 1;
  else return dprCap;
  particleScale = dprCap === 1.5 ? 0.6 : 0.35;
  if (renderer) {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
    renderer.setSize(window.innerWidth, window.innerHeight);
  }
  return dprCap;
}
function fpsInfo() {
  return {
    fps: Math.round(fpsEma),
    dprCap,
    pixelRatio: renderer ? +renderer.getPixelRatio().toFixed(2) : 0,
    particleScale,
    guardActive: dprCap < 2,
  };
}

// ---------------------------------------------------------------- main loop
let lastNow = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  if (!renderer || !scene || !camera) return;
  let dt = Math.min(0.05, (now - lastNow) / 1000);
  lastNow = now;
  if (dt > 0) fpsEma = fpsEma * 0.95 + (1 / dt) * 0.05;
  if (fpsEma < 40) { fpsLowT += dt; if (fpsLowT > 2.5) { stepFpsGuard(); fpsLowT = 0; } }
  else fpsLowT = 0;
  if (state.hitStopT > 0) {
    state.hitStopT -= dt;
    state.timeScale = state.hitStopT > 0 ? 0 : (state.slowMoT > 0 ? 0.35 : 1);
  } else if (state.slowMoT > 0) {
    state.slowMoT -= dt;
    state.timeScale = state.slowMoT > 0 ? 0.35 : 1;
  } else state.timeScale = 1;
  const sdt = dt * state.timeScale;
  state.trauma = Math.max(0, state.trauma - dt * 1.6);
  if (state.flashT > 0) {
    state.flashT = Math.max(0, state.flashT - dt * 2.2);
    $('hit-flash').style.opacity = String(state.flashT);
  }
  scheduleMusic();
  const t = now / 1000;

  if (state.phase === 'menu') {
    // Live demo: the decision bot plays arena 1 behind the menu.
    tickAcc += sdt;
    const interval = 0.3;
    if (tickAcc >= interval) {
      tickAcc = 0;
      if (state.demoRun.phase !== 'playing') {
        state.demoRun = createRun(ARENAS[0]);
        state.demoTicks = 0;
        prevBody = null;
      } else {
        doTick(state.demoRun, decideBotMove(state.demoRun), true);
        state.demoTicks++;
      }
    }
    placeSerpent(state.demoRun, clamp(tickAcc / interval, 0, 1));
    syncArenaVisuals(state.demoRun, t);
    frameCamera(dt, state.demoRun, true);
  } else if (state.phase === 'playing' && state.run) {
    const run = state.run;
    run.time += sdt;
    if (state.readyT > 0) state.readyT -= sdt;
    const interval = run.arena.tickMs / 1000;
    if (state.readyT <= 0 && run.phase === 'playing') {
      tickAcc += sdt;
      while (tickAcc >= interval && run.phase === 'playing') {
        tickAcc -= interval;
        const dir = state.autopilot ? decideBotMove(run) : (turnQueue.length > 0 ? turnQueue.shift() : null);
        doTick(run, dir);
      }
    }
    if (state.endTimer !== null) {
      state.endTimer -= dt;
      if (state.endTimer <= 0) { state.endTimer = null; endRun(); }
    }
    if (deathAnim) {
      deathAnim.t += sdt;
      if (deathAnim.t >= deathAnim.dur) deathAnim = null;
    }
    placeSerpent(run, clamp(tickAcc / interval, 0, 1));
    syncArenaVisuals(run, t);
    frameCamera(dt, run, false);
    updateHUD();
  } else {
    const run = state.run || state.demoRun;
    if (run) {
      placeSerpent(run, 1);
      syncArenaVisuals(run, t);
    }
    frameCamera(dt, run, false);
  }
  updateParticles(sdt);

  if (now - lastPerfNow > 500) {
    lastPerfNow = now;
    const f = fpsInfo();
    $('perf-line').textContent = `Performance: ${f.fps} fps · render scale ${f.pixelRatio}x${f.guardActive ? ' · FPS guard active' : ''}`;
  }
  renderer.render(scene, camera);
}

// ---------------------------------------------------------------- resize / context
window.addEventListener('resize', () => {
  if (!renderer || !camera) return;
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
  renderer.setSize(window.innerWidth, window.innerHeight);
});
window.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  if (state.phase === 'playing') pauseGame();
});
window.addEventListener('webglcontextrestored', () => { /* renderer recovers on next frame */ });

// ---------------------------------------------------------------- test hooks
function info() {
  const run = state.phase === 'menu' ? state.demoRun : state.run;
  const arena = run ? run.arena : currentArena;
  const h = run ? head(run) : null;
  const w = h ? cellToWorld(arena, h.x, h.y, h.z) : { x: 0, y: 0, z: 0 };
  return {
    phase: state.phase,
    version: VERSION,
    arenaId: state.arenaId,
    endless: !!(run && run.endless),
    seed: run && run.endless ? run.seed : null,
    tickMs: arena.tickMs,
    head: h ? { ...h } : null,
    dir: run ? run.dir : null,
    length: run ? length(run) : 0,
    coresEaten: run ? runCoreCount(run) : 0,
    total: arena.cores.length,
    gatesUsed: run ? (run.endless ? run.endlessGates : run.gates.filter((g) => g.used).length) : 0,
    gatesTotal: arena.gates.length,
    queue: turnQueue.length,
    score: run ? run.score : 0,
    ticks: run ? run.ticks : 0,
    time: run ? +run.time.toFixed(2) : 0,
    runPhase: run ? run.phase : null,
    loseReason: run ? run.loseReason : null,
    lastDenied: state.lastDenied,
    lastEvent: run ? run.lastEvent : null,
    headScreen: headMesh ? worldToScreen(headMesh.position.x, headMesh.position.y, headMesh.position.z) : null,
    autopilot: state.autopilot,
    unlocked: save.unlocked,
    demoTicks: state.demoTicks,
    trauma: +state.trauma.toFixed(3),
    timeScale: state.timeScale,
    fps: Math.round(fpsEma),
    fpsGuard: fpsInfo(),
  };
}
function feelInfo() {
  const shakeSetting = (settings.shake ?? 100) / 100;
  return {
    trauma: +state.trauma.toFixed(3),
    shakeSetting,
    shakeAmp: +(state.trauma * state.trauma * 0.35 * shakeSetting).toFixed(4),
    timeScale: state.timeScale,
    flashT: +state.flashT.toFixed(3),
    flashEnabled: settings.flash !== false,
    particlesAlive: particlesAlive(),
    lastPop: state.lastPop || null,
    fxCounts: { ...state.fxCounts },
  };
}
window.__serpent = {
  version: VERSION,
  get run() { return state.run; },
  get demoRun() { return state.demoRun; },
  get phase() { return state.phase; },
  get state() { return state; },
  get save() { return save; },
  arenas: ARENAS,
  info,
  feel: feelInfo,
  audio: audioInfo,
  fps: fpsInfo,
  startArena: (id) => startArena(id, true),
  startEndless: (seed) => startEndless(seed, true),
  turn: (dir) => queueTurn(dir),
  autopilot(on) { state.autopilot = !!on; },
  pause: pauseGame,
  resume: resumeGame,
  quitToMenu,
  setMuted(m) { if (!!m !== state.muted) toggleMute(); },
  setShake(p) { setShake(p * 100); },
  setFlash,
  setMusic,
  setSfx,
  setTextSize,
  setContrast,
  triggerFpsGuard() { stepFpsGuard(); return dprCap; },
  get dprCap() { return dprCap; },
  worldToScreen,
};

// ---------------------------------------------------------------- boot
applySettings();
updateMuteButtons();
if (!webglOK || !renderer) {
  $('webgl-error').classList.remove('hidden');
  showMenu();
} else {
  showMenu();
  const arenaParam = Number(params.get('arena'));
  if (arenaParam >= 1 && arenaParam <= ARENAS.length) {
    startArena(arenaParam, true);
  } else if (params.get('endless') === '1') {
    const seedParam = Number(params.get('seed'));
    startEndless(Number.isInteger(seedParam) && seedParam > 0 ? seedParam : 1, true);
  }
  requestAnimationFrame(frame);
}

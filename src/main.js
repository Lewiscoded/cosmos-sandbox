import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { rand, clamp, bodyTexture, glowTexture, diskTexture, ringTexture, wormholeTexture } from './textures.js';
import { LensShader, MAX_LENSES } from './lensing.js';
import { SpaceAudio } from './audio.js';
import { CHALLENGES } from './challenges.js';
import * as store from './storage.js';

// ======================================================================
//  CONSTANTS
// ======================================================================
const G = 1;                    // gravity strength
const EPS2 = 0.3;               // softening, stops infinite forces at tiny distances
const TRAIL_LEN = 360, MAX_LIGHTS = 6, ESCAPE2 = 6000 * 6000, DRAG_K = 0.1, PRED_N = 600;
const SN_MASS = 8000;           // stars this heavy go supernova
const FLUX_K = 1270;            // scales starlight so Earth in the Solar preset gets ~1.0
const HZ_LOW = 0.6, HZ_HIGH = 1.7, HZ_RATIO = Math.sqrt(HZ_HIGH / HZ_LOW); // habitable flux range
const COMET_N = 90;             // tail particles per comet

const $ = id => document.getElementById(id);
const tangentAround = r => new THREE.Vector3(r.z, 0, -r.x).normalize();
const bhRadius = m => 0.235 * Math.cbrt(m);
const ease = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const fmtMass = m => m >= 1000 ? (m / 1000).toFixed(1) + 'k' : m >= 10 ? m.toFixed(0) : m >= 1 ? m.toFixed(1) : m.toFixed(2);
const r3 = x => Math.round(x * 1000) / 1000;

const TYPE_LABEL = { star: 'Star', planet: 'Planet', gas: 'Gas Giant', moon: 'Moon', comet: 'Comet', blackhole: 'Black Hole', neutron: 'Neutron Star', wormhole: 'Wormhole', asteroid: 'Asteroid', belt: 'Asteroid Belt' };
const RANK = { blackhole: 6, neutron: 5, star: 4, gas: 3, planet: 2, moon: 1, comet: 0.5, asteroid: 0, wormhole: -1 };
const TIDAL_SRC = { star: 1.9, neutron: 6, blackhole: 2.6 };   // tidal radius = factor × body radius
const TIDAL_VICTIM = new Set(['planet', 'gas', 'moon', 'comet']);
const TOOLS = ['select', 'star', 'planet', 'gas', 'moon', 'comet', 'blackhole', 'wormhole', 'belt'];

const DEFAULTS = {
  star:      { mass: 1000, size: 6,    color: '#ffc857', ring: false, mRange: [1.7, 3.89] },
  planet:    { mass: 8,    size: 1.6,  color: '#3f86d6', ring: false, mRange: [-1, 2.5] },
  gas:       { mass: 60,   size: 4,    color: '#d6a46f', ring: true,  mRange: [0.5, 3] },
  moon:      { mass: 0.4,  size: 0.55, color: '#b5b0a8', ring: false, mRange: [-2, 1] },
  comet:     { mass: 0.05, size: 0.5,  color: '#cfeeff', ring: false, mRange: [-2, 0.5] },
  blackhole: { mass: 5000, size: 0,    color: '#ff8a3d', ring: false, mRange: [2.5, 4.7] },
  wormhole:  { size: 3 },
  belt:      { count: 120 }
};
const settings = structuredClone(DEFAULTS);

const SYL = ['ka','ri','on','ze','lu','mar','tis','vo','xe','ny','sol','qua','ber','dra','ix','el','ora','thy','pe','gan','mi','rho','zan','ul'];
function genName(type) {
  if (type === 'blackhole') return 'BH-' + (1000 + Math.random() * 9000 | 0);
  if (type === 'comet') return 'C/' + (2020 + Math.random() * 20 | 0) + ' ' + String.fromCharCode(65 + Math.random() * 26 | 0) + (1 + Math.random() * 9 | 0);
  let s = ''; const n = 2 + (Math.random() < 0.4 ? 1 : 0);
  for (let i = 0; i < n; i++) s += SYL[Math.random() * SYL.length | 0];
  s = s[0].toUpperCase() + s.slice(1);
  if (type === 'moon') s += ' ' + ['I', 'II', 'III', 'IV'][Math.random() * 4 | 0];
  if (type === 'star' && Math.random() < 0.5) s += ' ' + ['Prime', 'Major', 'Minor', 'A', 'B'][Math.random() * 5 | 0];
  return s;
}
function randomColor(type) {
  const c = new THREE.Color();
  if (type === 'star') return ['#ffd27a', '#ffb35c', '#ff8a5c', '#fff1d6', '#a8c8ff', '#7aa6ff', '#ff6b5c', '#ffe9a8'][Math.random() * 8 | 0];
  if (type === 'comet') return ['#cfeeff', '#e6f7ff', '#bfe0ff', '#d8fff4'][Math.random() * 4 | 0];
  if (type === 'blackhole') return '#ff8a3d';
  if (type === 'gas') c.setHSL(Math.random() < 0.7 ? rand(0.04, 0.13) : rand(0.52, 0.65), rand(0.35, 0.65), rand(0.5, 0.65), THREE.SRGBColorSpace);
  else if (type === 'moon') c.setHSL(rand(0, 0.12), rand(0, 0.15), rand(0.45, 0.72), THREE.SRGBColorSpace);
  else c.setHSL(Math.random(), rand(0.45, 0.75), rand(0.42, 0.6), THREE.SRGBColorSpace);
  return '#' + c.getHexString(THREE.SRGBColorSpace);
}

// ======================================================================
//  STATE + PREFERENCES
// ======================================================================
const state = {
  tool: 'select', paused: false, speed: 2, simTime: 0,
  trails: store.loadPref('trails', true), labels: store.loadPref('labels', true), grid: store.loadPref('grid', true),
  bloom: store.loadPref('bloom', true), lensing: store.loadPref('lensing', true), minimap: store.loadPref('minimap', true),
  hz: store.loadPref('hz', false), theme: store.loadPref('theme', 'deep'), sound: store.loadPref('sound', true),
  selected: null, following: false, fly: null, shake: 0, pendingGate: null, gateCount: 0, challenge: null
};
const audio = new SpaceAudio();
audio.on = state.sound;

// ======================================================================
//  RENDERER / SCENE / POST-PROCESSING
// ======================================================================
const app = $('app');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
app.appendChild(renderer.domElement);
const canvas = renderer.domElement;

const labelRenderer = new CSS2DRenderer();
labelRenderer.setSize(innerWidth, innerHeight);
Object.assign(labelRenderer.domElement.style, { position: 'absolute', top: '0', left: '0', pointerEvents: 'none' });
app.appendChild(labelRenderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x02030a);
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 40000);
camera.position.set(0, 220, 330);

// Our pointer handler is registered BEFORE OrbitControls so it can switch the controls off while placing.
canvas.addEventListener('pointerdown', onPointerDown);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true; controls.dampingFactor = 0.08;
controls.maxDistance = 5000; controls.minDistance = 2;
controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };

const composer = new EffectComposer(renderer);
composer.setPixelRatio(renderer.getPixelRatio());
composer.setSize(innerWidth, innerHeight);
composer.addPass(new RenderPass(scene, camera));
const lensPass = new ShaderPass(LensShader);
composer.addPass(lensPass);
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.95, 0.55, 0.82);
composer.addPass(bloom);
composer.addPass(new OutputPass());

scene.add(new THREE.AmbientLight(0x5866a0, 0.35));

// starfield
{
  const N = 6000, pos = new Float32Array(N * 3), col = new Float32Array(N * 3), c = new THREE.Color();
  for (let i = 0; i < N; i++) {
    const v = new THREE.Vector3().randomDirection().multiplyScalar(rand(12000, 18000));
    pos.set([v.x, v.y, v.z], i * 3);
    c.setHSL(rand(0.55, 0.7), rand(0, 0.5), rand(0.55, 0.95));
    if (Math.random() < 0.15) c.setHSL(rand(0.05, 0.12), 0.6, 0.75);
    col.set([c.r, c.g, c.b], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  scene.add(new THREE.Points(g, new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true })));
}
const GLOW = glowTexture();
const WH_TEX = wormholeTexture();
// nebula haze
const nebulae = [[0x6a3cff, -9000, 2000, -12000], [0x1f6bff, 11000, -3000, 4000], [0xff4fa0, 2000, 6000, 12000]].map(([c, x, y, z]) => {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW, color: c, opacity: 0.09, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  s.position.set(x, y, z); s.scale.setScalar(14000); scene.add(s); return s;
});

// ---- shared geometry & materials ----
const SPHERE = new THREE.SphereGeometry(1, 48, 32);
const DISK_GEO = new THREE.RingGeometry(1.5, 5, 128, 2);
const PHOTON_GEO = new THREE.RingGeometry(1.02, 1.2, 96);
const RING_GEO = new THREE.RingGeometry(1.35, 2.4, 128, 1);
{ const p = RING_GEO.attributes.position, uv = RING_GEO.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, (Math.hypot(p.getX(i), p.getY(i)) - 1.35) / 1.05, 0.5); }
const ROCK_GEO = new THREE.IcosahedronGeometry(1, 0);
const BEAM_GEO = new THREE.ConeGeometry(0.9, 14, 20, 1, true); BEAM_GEO.rotateX(Math.PI); BEAM_GEO.translate(0, 7, 0);
const PLANE_GEO = new THREE.PlaneGeometry(4.4, 4.4);
const WH_RING_GEO = new THREE.RingGeometry(1.0, 1.12, 96);
const CIRCLE_GEO = new THREE.CircleGeometry(0.62, 48);
const HZ_GEO = new THREE.RingGeometry(1, HZ_RATIO, 128, 1);
const SHOCK_GEO = new THREE.RingGeometry(0.93, 1, 128);
const SEL_GEO = new THREE.RingGeometry(1.3, 1.42, 64);
const TRAIL_MAT = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
const HZ_MAT = new THREE.MeshBasicMaterial({ color: 0x3cff9a, transparent: true, opacity: 0.09, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
const rockMats = new Map();
function rockMat(hex, glow) {
  const k = (hex || 'base') + (glow ? '+g' : '');
  if (!rockMats.has(k)) {
    const m = new THREE.MeshStandardMaterial({ color: hex || 0x8f8275, roughness: 1, flatShading: true });
    if (glow) { m.emissive.set(hex); m.emissiveIntensity = 0.9; }
    rockMats.set(k, m);
  }
  return rockMats.get(k);
}

// ---- grid & theme ----
const SCENE_THEMES = {
  deep:    { bg: 0x02030a, g1: 0x4a5a99, g2: 0x2a3466, go: 0.18 },
  neon:    { bg: 0x07000f, g1: 0xff3cc8, g2: 0x5a1a8a, go: 0.32 },
  mission: { bg: 0x000703, g1: 0x2fbf5f, g2: 0x14502a, go: 0.24 }
};
let grid = null, themeColors = {};
function applyTheme(name) {
  if (!SCENE_THEMES[name]) name = 'deep';
  state.theme = name; store.savePref('theme', name);
  document.body.dataset.theme = name; $('theme').value = name;
  const t = SCENE_THEMES[name];
  scene.background.set(t.bg);
  if (grid) { scene.remove(grid); grid.geometry.dispose(); grid.material.dispose(); }
  grid = new THREE.PolarGridHelper(320, 12, 10, 96, t.g1, t.g2);
  grid.material.transparent = true; grid.material.opacity = t.go; grid.material.depthWrite = false;
  grid.visible = state.grid; scene.add(grid);
  const cs = getComputedStyle(document.body);
  themeColors = { accent: cs.getPropertyValue('--accent').trim(), accent2: cs.getPropertyValue('--accent2').trim(), good: cs.getPropertyValue('--good').trim(), muted: cs.getPropertyValue('--muted').trim() };
  selRing.material.color.set(themeColors.accent || '#7aa2ff');
}

// ======================================================================
//  BODIES
// ======================================================================
const bodies = [];
let idc = 0, starLights = 0;

const luminosity = b => b.type === 'star' ? Math.pow(b.mass / 1000, 1.5) : b.type === 'neutron' ? 0.05 : 0;
function updateStarLight(b) { if (b.light) b.light.intensity = b.type === 'neutron' ? 0.6 : 1.1 + Math.cbrt(b.mass / 1000) * 1.4; }
function giveLight(b) {
  if (b.light || starLights >= MAX_LIGHTS) return;
  b.light = new THREE.PointLight(b.type === 'neutron' ? 0xb8d4ff : b.color, 1, 0, 0);
  b.group.add(b.light); starLights++; updateStarLight(b);
}
function additive(color, opts = {}) {
  return new THREE.MeshBasicMaterial({ color, transparent: true, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, ...opts });
}
function glowSprite(color, opacity, scale) {
  const m = new THREE.SpriteMaterial({ map: GLOW, color, opacity, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const s = new THREE.Sprite(m); s.scale.setScalar(scale); return s;
}

function createBody(o) {
  const b = {
    id: ++idc, type: o.type, name: o.name || genName(o.type), mass: o.mass ?? 0,
    radius: o.type === 'blackhole' ? bhRadius(o.mass) : o.radius,
    color: new THREE.Color(o.color || '#888888'), pos: o.pos.clone(), vel: o.vel ? o.vel.clone() : new THREE.Vector3(),
    acc: new THREE.Vector3(), test: !!o.test, fixed: o.type === 'wormhole', alive: true,
    spin: rand(0.15, 0.6), mats: [], texs: [], warpCool: 0
  };
  const g = b.group = new THREE.Group();
  const keep = m => { b.mats.push(m); return m; };

  if (b.type === 'star') {
    const tex = bodyTexture(b.color, 'star'); b.texs.push(tex);
    const m = keep(new THREE.MeshBasicMaterial({ map: tex })); m.color.setScalar(1.7);
    b.core = new THREE.Mesh(SPHERE, m); g.add(b.core);
    const s1 = glowSprite(b.color.clone().multiplyScalar(1.3), 1, 7), s2 = glowSprite(b.color.clone().multiplyScalar(1.3), 0.22, 22);
    keep(s1.material); keep(s2.material); g.add(s1, s2);
    b.hz = new THREE.Mesh(HZ_GEO, HZ_MAT); b.hz.rotation.x = -Math.PI / 2; b.hz.visible = false; g.add(b.hz);
    giveLight(b);
  } else if (b.type === 'neutron') {
    const m = keep(new THREE.MeshBasicMaterial()); m.color.setRGB(2.4, 2.7, 3.2);
    b.core = new THREE.Mesh(SPHERE, m); g.add(b.core);
    const s = glowSprite(0x9cc4ff, 0.9, 9); keep(s.material); g.add(s);
    b.spinner = new THREE.Group(); const tilt = new THREE.Group(); tilt.rotation.z = 0.5;
    const bm = keep(additive(new THREE.Color(0.6, 0.85, 1.5), { opacity: 0.35 }));
    const up = new THREE.Mesh(BEAM_GEO, bm), down = new THREE.Mesh(BEAM_GEO, bm); down.rotation.z = Math.PI;
    tilt.add(up, down); b.spinner.add(tilt); g.add(b.spinner);
    giveLight(b);
  } else if (b.type === 'blackhole') {
    const core = keep(new THREE.MeshBasicMaterial({ color: 0x000000 }));
    const dm = keep(additive(0xffffff, { map: diskTexture() })); dm.color.setScalar(1.5); b.texs.push(dm.map);
    const pm = keep(additive(new THREE.Color(2.2, 1.5, 0.9)));
    b.core = new THREE.Mesh(SPHERE, core); g.add(b.core);
    b.diskPivot = new THREE.Group(); b.diskPivot.rotation.x = -Math.PI / 2 + rand(0.2, 0.45); g.add(b.diskPivot);
    b.disk = new THREE.Mesh(DISK_GEO, dm); b.diskPivot.add(b.disk);
    b.photon = new THREE.Mesh(PHOTON_GEO, pm); g.add(b.photon);
    const h = glowSprite(0xff7a30, 0.35, 9); keep(h.material); g.add(h);
  } else if (b.type === 'wormhole') {
    b.gate = o.gate || 'A';
    const tint = b.gate === 'A' ? new THREE.Color(0.7, 1.2, 1.7) : new THREE.Color(1.6, 0.7, 1.6);
    b.color = tint.clone().multiplyScalar(0.6);
    b.bill = new THREE.Group(); g.add(b.bill);
    const dm = keep(additive(tint, { map: WH_TEX }));
    b.disc = new THREE.Mesh(PLANE_GEO, dm);
    const rm = keep(additive(tint.clone().multiplyScalar(1.6)));
    const ring = new THREE.Mesh(WH_RING_GEO, rm);
    const cm = keep(new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.85, depthWrite: false }));
    const hole = new THREE.Mesh(CIRCLE_GEO, cm);
    b.bill.add(b.disc, hole, ring);
    const s = glowSprite(tint, 0.35, 7); keep(s.material); g.add(s);
  } else if (b.type === 'asteroid') {
    b.rockColor = o.rockColor || null; b.rockGlow = !!o.rockGlow;
    b.core = new THREE.Mesh(ROCK_GEO, rockMat(b.rockColor, b.rockGlow));
    b.core.scale.set(rand(0.7, 1.3), rand(0.6, 1.1), rand(0.7, 1.3));
    b.core.rotation.set(rand(0, 6), rand(0, 6), rand(0, 6)); g.add(b.core);
  } else {
    // planet, gas, moon, comet
    const kind = b.type === 'gas' ? 'gas' : b.type === 'moon' ? 'moon' : b.type === 'comet' ? 'ice' : 'planet';
    const tex = bodyTexture(b.color, kind); b.texs.push(tex);
    const m = keep(new THREE.MeshStandardMaterial({ map: tex, roughness: b.type === 'gas' ? 0.75 : 0.92, metalness: 0 }));
    b.coreMat = m;
    b.core = new THREE.Mesh(SPHERE, m); b.core.rotation.z = rand(-0.4, 0.4); g.add(b.core);
    if (b.type === 'planet') {
      b.atmo = glowSprite(b.color.clone().lerp(new THREE.Color(0x9fc4ff), 0.5), 0.35, 2.7); keep(b.atmo.material); g.add(b.atmo);
    }
    if (b.type === 'comet') {
      b.coma = glowSprite(0xa8d8ff, 0.2, 6); keep(b.coma.material); g.add(b.coma);
      const pos = new Float32Array(COMET_N * 3), col = new Float32Array(COMET_N * 3);
      for (let i = 0; i < COMET_N; i++) pos.set([b.pos.x, b.pos.y, b.pos.z], i * 3);
      const tg = new THREE.BufferGeometry();
      tg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); tg.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const tm = keep(new THREE.PointsMaterial({ size: 3, map: GLOW, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      b.tail = new THREE.Points(tg, tm); b.tail.frustumCulled = false; scene.add(b.tail);
      b.tp = { vel: new Float32Array(COMET_N * 3), life: new Float32Array(COMET_N), dust: new Uint8Array(COMET_N), head: 0, acc: 0 };
    }
    if (o.ring) {
      const rt = ringTexture(b.color); b.texs.push(rt);
      const rm = keep(new THREE.MeshStandardMaterial({ map: rt, transparent: true, side: THREE.DoubleSide, depthWrite: false, roughness: 1 }));
      const ring = new THREE.Mesh(RING_GEO, rm); ring.rotation.x = -Math.PI / 2 + rand(-0.45, 0.45); ring.rotation.y = rand(-0.25, 0.25); g.add(ring);
      b.hasRing = true;
    }
  }

  if (!b.test) {
    const el = document.createElement('div'); el.className = 'label'; el.textContent = b.name;
    b.label = new CSS2DObject(el); b.label.position.set(0, b.type === 'wormhole' ? 1.6 : 1.25, 0); g.add(b.label);
  }
  if (!b.test && !b.fixed) makeTrail(b);
  g.position.copy(b.pos); g.scale.setScalar(b.radius);
  scene.add(g); bodies.push(b);
  return b;
}

function makeTrail(b) {
  const arr = new Float32Array(TRAIL_LEN * 3), cols = new Float32Array(TRAIL_LEN * 3);
  const c = b.type === 'comet' ? new THREE.Color(0x9fd4ff) : b.color;
  for (let i = 0; i < TRAIL_LEN; i++) {
    arr.set([b.pos.x, b.pos.y, b.pos.z], i * 3);
    const t = Math.pow(i / (TRAIL_LEN - 1), 1.6) * (b.type === 'blackhole' ? 0.5 : 0.75);
    cols.set([c.r * t, c.g * t, c.b * t], i * 3);
  }
  const tg = new THREE.BufferGeometry();
  tg.setAttribute('position', new THREE.BufferAttribute(arr, 3)); tg.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  b.trail = new THREE.Line(tg, TRAIL_MAT); b.trail.frustumCulled = false; b.trail.visible = state.trails;
  scene.add(b.trail);
}
function resetTrail(b) {
  if (!b.trail) return;
  const a = b.trail.geometry.attributes.position, arr = a.array;
  for (let i = 0; i < arr.length; i += 3) { arr[i] = b.pos.x; arr[i + 1] = b.pos.y; arr[i + 2] = b.pos.z; }
  a.needsUpdate = true;
}

function disposeBody(b) {
  scene.remove(b.group);
  if (b.label) b.label.element.remove();
  if (b.trail) { scene.remove(b.trail); b.trail.geometry.dispose(); }
  if (b.tail) { scene.remove(b.tail); b.tail.geometry.dispose(); }
  if (b.link) { scene.remove(b.link); b.link.geometry.dispose(); b.link.material.dispose(); if (b.partner) b.partner.link = null; }
  if (b.partner) { b.partner.partner = null; b.partner = null; }
  b.mats.forEach(m => m.dispose()); b.texs.forEach(t => t.dispose());
  if (b.light) {
    starLights--; b.light = null;
    const other = bodies.find(x => x.alive && (x.type === 'star' || x.type === 'neutron') && !x.light);
    if (other) giveLight(other);
  }
  if (state.pendingGate === b) state.pendingGate = null;
  if (state.selected === b) select(null);
}
function purge() {
  for (let i = bodies.length - 1; i >= 0; i--) if (!bodies[i].alive) { const b = bodies[i]; bodies.splice(i, 1); disposeBody(b); }
}
function clearAll() {
  bodies.forEach(b => b.alive = false); purge();
  state.following = false; state.fly = null; state.simTime = 0; state.pendingGate = null; state.gateCount = 0;
}

// ---- wormholes ----
function createGate(pos, radius, gate, name) {
  return createBody({ type: 'wormhole', radius, gate, name, pos, mass: 0 });
}
function linkGates(a, b) {
  a.partner = b; b.partner = a;
  const geo = new THREE.BufferGeometry().setFromPoints([a.pos, b.pos]);
  const line = new THREE.Line(geo, new THREE.LineDashedMaterial({ color: 0xb48bff, dashSize: 4, gapSize: 4, transparent: true, opacity: 0.35, depthWrite: false }));
  line.computeLineDistances(); scene.add(line);
  a.link = b.link = line;
}
function makeGatePair(p1, p2, radius = 3) {
  const n = ++state.gateCount;
  const a = createGate(p1, radius, 'A', `Gate ${n}A`), b = createGate(p2, radius, 'B', `Gate ${n}B`);
  linkGates(a, b); return [a, b];
}

// ======================================================================
//  PHYSICS
// ======================================================================
const massive = [];
function computeAcc() {
  massive.length = 0;
  for (const b of bodies) { b.acc.set(0, 0, 0); if (!b.test && !b.fixed) massive.push(b); }
  const n = massive.length;
  for (let i = 0; i < n; i++) {
    const a = massive[i];
    for (let j = i + 1; j < n; j++) {
      const c = massive[j];
      const dx = c.pos.x - a.pos.x, dy = c.pos.y - a.pos.y, dz = c.pos.z - a.pos.z;
      const d2 = dx * dx + dy * dy + dz * dz + EPS2, inv = G / (d2 * Math.sqrt(d2));
      const fa = inv * c.mass, fc = inv * a.mass;
      a.acc.x += dx * fa; a.acc.y += dy * fa; a.acc.z += dz * fa;
      c.acc.x -= dx * fc; c.acc.y -= dy * fc; c.acc.z -= dz * fc;
    }
  }
  for (const b of bodies) {
    if (!b.test) continue;
    for (const a of massive) {
      const dx = a.pos.x - b.pos.x, dy = a.pos.y - b.pos.y, dz = a.pos.z - b.pos.z;
      const d2 = dx * dx + dy * dy + dz * dz + EPS2, f = G * a.mass / (d2 * Math.sqrt(d2));
      b.acc.x += dx * f; b.acc.y += dy * f; b.acc.z += dz * f;
    }
  }
}
// Leapfrog (kick-drift-kick): keeps orbits stable for a long time
function step(h) {
  for (const b of bodies) { if (b.fixed) continue; b.vel.addScaledVector(b.acc, h * 0.5); b.pos.addScaledVector(b.vel, h); }
  computeAcc();
  for (const b of bodies) if (!b.fixed) b.vel.addScaledVector(b.acc, h * 0.5);
  state.simTime += h;
  handleCollisions();
}

const pendingNova = [];
function handleCollisions() {
  let any = false;
  const ms = [], ts = [], gates = [];
  for (const b of bodies) { if (!b.alive) continue; if (b.fixed) gates.push(b); else if (b.test) ts.push(b); else ms.push(b); }
  // massive vs massive: tidal disruption first, then collision
  for (let i = 0; i < ms.length; i++) {
    const a = ms[i]; if (!a.alive) continue;
    for (let j = i + 1; j < ms.length; j++) {
      const c = ms[j]; if (!c.alive) continue;
      const dx = a.pos.x - c.pos.x, dy = a.pos.y - c.pos.y, dz = a.pos.z - c.pos.z, d2 = dx * dx + dy * dy + dz * dz;
      const big = RANK[a.type] >= RANK[c.type] ? a : c, small = big === a ? c : a;
      const tf = TIDAL_SRC[big.type];
      if (tf && TIDAL_VICTIM.has(small.type) && small.mass < big.mass * 0.2) {
        const tr = big.radius * tf + small.radius;
        if (d2 < tr * tr) { disrupt(small, big); any = true; if (!a.alive) break; continue; }
      }
      const rr = (a.radius + c.radius) * 0.8;
      if (d2 < rr * rr) { merge(a, c); any = true; if (!a.alive) break; }
    }
  }
  // asteroids vs massive
  for (const t of ts) {
    if (!t.alive) continue;
    for (const m of ms) {
      if (!m.alive) continue;
      const rr = (m.radius + t.radius) * 0.8;
      if (t.pos.distanceToSquared(m.pos) < rr * rr) { merge(m, t); any = true; break; }
    }
  }
  // wormholes
  for (const w of gates) {
    if (!w.partner || !w.partner.alive) continue;
    const rr = w.radius * 0.8;
    for (const b of bodies) {
      if (!b.alive || b.fixed || b.warpCool > state.simTime) continue;
      if (b.pos.distanceToSquared(w.pos) < rr * rr) teleport(b, w);
    }
  }
  // escapees
  for (const b of bodies) {
    if (b.alive && !b.fixed && b.pos.lengthSq() > ESCAPE2) {
      b.alive = false; any = true;
      if (!b.test) { toast(`📡 ${b.name} drifted into deep space`); emit('lost', { body: b }); }
    }
  }
  while (pendingNova.length) { const s = pendingNova.pop(); if (s.alive) { supernova(s, false); any = true; } }
  if (any) purge();
}

function merge(a, c) {
  let s = a, v = c;
  if (RANK[c.type] > RANK[a.type] || (RANK[c.type] === RANK[a.type] && c.mass > a.mass)) { s = c; v = a; }
  const tot = s.mass + v.mass;
  if (!v.test) {
    s.vel.multiplyScalar(s.mass).addScaledVector(v.vel, v.mass).divideScalar(tot);
    s.pos.multiplyScalar(s.mass).addScaledVector(v.pos, v.mass).divideScalar(tot);
    if (s.type === 'blackhole') s.radius = bhRadius(tot);
    else if (s.type === v.type && s.type !== 'neutron') s.radius = Math.cbrt(s.radius ** 3 + v.radius ** 3);
    else if (s.type !== 'neutron') s.radius = Math.cbrt(s.radius ** 3 + 0.15 * v.radius ** 3);
    s.mass = tot;
    flash(v.pos, v.color, Math.max(v.radius * 4, s.radius * 1.3));
    audio.boom(v.radius / 3);
    if (v.type !== 'moon' && v.type !== 'comet') toast(s.type === 'blackhole' ? `🕳️ ${s.name} devoured ${v.name}` : `☄️ ${v.name} crashed into ${s.name}`);
    if (state.selected === v) select(s);
    emit('merge', { s, v }); emit('lost', { body: v });
  } else {
    s.mass = tot;
    if (Math.random() < 0.35) flash(v.pos, new THREE.Color(0xffaa66), v.radius * 5);
  }
  if (s.light) updateStarLight(s);
  if (s.type === 'star' && s.mass >= SN_MASS) pendingNova.push(s);
  v.alive = false;
}

// A planet that gets too close to a star or black hole is ripped into a ring of debris
function disrupt(v, big) {
  v.alive = false;
  const n = Math.round(clamp(v.radius * 28, 20, 90));
  const rel = v.vel.clone().sub(big.vel), spread = rel.length() * 0.12 + 0.3;
  const hex = '#' + v.color.getHexString();
  for (let k = 0; k < n; k++) {
    const off = new THREE.Vector3().randomDirection().multiplyScalar(v.radius * rand(0.5, 2.2));
    const dv = new THREE.Vector3().randomDirection().multiplyScalar(spread * Math.random());
    createBody({ type: 'asteroid', test: true, mass: 0.001, radius: rand(0.15, 0.45), pos: v.pos.clone().add(off), vel: v.vel.clone().add(dv), rockColor: hex, rockGlow: big.type !== 'star' });
  }
  big.mass += v.mass * 0.3;
  flash(v.pos, v.color, v.radius * 6);
  audio.boom(0.8);
  toast(`🌀 ${v.name} was torn apart by ${big.name}'s tides`);
  if (state.selected === v) select(big);
  emit('lost', { body: v });
}

function teleport(b, w) {
  const out = w.partner;
  const dir = b.vel.lengthSq() > 1e-6 ? b.vel.clone().normalize() : new THREE.Vector3(1, 0, 0);
  b.pos.copy(out.pos).addScaledVector(dir, out.radius * 1.4 + b.radius);
  b.warpCool = state.simTime + 1.5;
  resetTrail(b);
  if (!b.test) {
    flash(w.pos, new THREE.Color(0.7, 0.5, 1.6), w.radius * 4); flash(out.pos, new THREE.Color(0.7, 0.5, 1.6), w.radius * 4);
    audio.whoosh(); toast(`🌀 ${b.name} warped through ${w.name}`);
  }
  emit('teleport', { body: b });
}

function supernova(star, manual) {
  if (!star.alive) return;
  const p = star.pos.clone(), v = star.vel.clone(), m = star.mass, r = star.radius, col = star.color.clone();
  star.alive = false;
  const remnant = m >= 2500
    ? createBody({ type: 'blackhole', name: star.name + ' Remnant', mass: m * 0.45, pos: p, vel: v })
    : createBody({ type: 'neutron', name: star.name + ' Pulsar', mass: m * 0.7, radius: 1.2, color: '#cfe4ff', pos: p, vel: v });
  // blast wave pushes everything outward
  for (const b of bodies) {
    if (!b.alive || b === remnant || b.fixed) continue;
    const d = b.pos.distanceTo(p); if (d > 250 || d < 1e-3) continue;
    b.vel.addScaledVector(b.pos.clone().sub(p).normalize(), 260 / (d + 15) / (1 + b.mass / 60));
  }
  // glowing debris
  for (let k = 0; k < 150; k++) {
    const dir = new THREE.Vector3().randomDirection(); dir.y *= 0.3; dir.normalize();
    createBody({ type: 'asteroid', test: true, mass: 0.001, radius: rand(0.2, 0.6), pos: p.clone().addScaledVector(dir, r * 1.1),
      vel: v.clone().addScaledVector(dir, rand(3, 11)), rockColor: k % 3 ? '#ffb070' : '#ff5a3a', rockGlow: true });
  }
  flash(p, col.multiplyScalar(2), r * 22); flash(p, new THREE.Color(2, 2, 2), r * 8);
  shockwave(p, r);
  state.shake = 1.2;
  audio.supernova();
  toast(`💥 ${star.name} went SUPERNOVA! It left behind a ${remnant.type === 'blackhole' ? 'black hole' : 'pulsar'}.`);
  if (state.selected === star) select(remnant);
  emit('supernova', { manual, remnant });
}

function dominantAttractor(p, exclude) {
  let best = null, bestA = 0;
  for (const b of bodies) {
    if (b.test || b.fixed || b === exclude || !b.alive) continue;
    const a = b.mass / (b.pos.distanceToSquared(p) + EPS2);
    if (a > bestA) { bestA = a; best = b; }
  }
  return best;
}
function orbitVel(p, m, att) {
  const r = new THREE.Vector3().subVectors(p, att.pos); r.y = 0;
  const d = r.length(); if (d < 0.01) return null;
  const t = tangentAround(r), M = att.mass, vrel = Math.sqrt(G * (M + m) / d);
  return { vel: att.vel.clone().addScaledVector(t, vrel * M / (M + m)), kick: t.multiplyScalar(-vrel * m / (M + m)) };
}
function addOrbiting(att, d, angle, o, factor = 1) {
  const p = att.pos.clone().add(new THREE.Vector3(Math.cos(angle) * d, 0, Math.sin(angle) * d));
  const ov = orbitVel(p, o.mass, att);
  if (factor !== 1) ov.vel.sub(att.vel).multiplyScalar(factor).add(att.vel);
  const b = createBody({ ...o, pos: p, vel: ov.vel }); att.vel.add(ov.kick); return b;
}
function spawnBelt(att, d, count) {
  for (let k = 0; k < count; k++) {
    const r = d * (1 + rand(-0.09, 0.09)), a = rand(0, Math.PI * 2);
    const off = new THREE.Vector3(Math.cos(a) * r, rand(-0.6, 0.6), Math.sin(a) * r);
    const v = att.vel.clone().addScaledVector(tangentAround(off), Math.sqrt(G * att.mass / r));
    createBody({ type: 'asteroid', test: true, mass: 0.001, radius: rand(0.18, 0.5), pos: att.pos.clone().add(off), vel: v });
  }
}
function zeroMomentum() {
  const p = new THREE.Vector3(); let m = 0;
  for (const b of bodies) if (!b.test && !b.fixed) { p.addScaledVector(b.vel, b.mass); m += b.mass; }
  if (!m) return; p.divideScalar(m);
  for (const b of bodies) if (!b.fixed) b.vel.sub(p);
}

// ---- starlight, climates, comets ----
function fluxAt(p) {
  let F = 0, src = null, best = 0;
  for (const s of bodies) {
    if (!s.alive || (s.type !== 'star' && s.type !== 'neutron')) continue;
    const f = luminosity(s) * FLUX_K / (s.pos.distanceToSquared(p) + 1);
    F += f; if (f > best) { best = f; src = s; }
  }
  return { F, src };
}
const climateOf = F => F < HZ_LOW ? 'frozen' : F > HZ_HIGH ? 'scorched' : 'temperate';
const CLIMATE = {
  frozen:    { tint: new THREE.Color(0.78, 0.92, 1.25), emis: new THREE.Color(0, 0, 0), atmo: new THREE.Color(0xd8ecff), text: '❄️ Frozen' },
  temperate: { tint: new THREE.Color(1, 1, 1), emis: new THREE.Color(0, 0, 0), atmo: new THREE.Color(0x6affc8), text: '🌍 Habitable' },
  scorched:  { tint: new THREE.Color(1.25, 0.72, 0.52), emis: new THREE.Color(0.45, 0.1, 0.02), atmo: new THREE.Color(0xff8a4a), text: '🔥 Scorched' }
};
function updateClimates(dt) {
  const k = 1 - Math.exp(-dt * 2);
  for (const b of bodies) {
    if (b.type !== 'planet' || !b.alive) continue;
    const F = fluxAt(b.pos).F; b.flux = F;
    const cl = climateOf(F);
    if (cl !== b.climate) { b.climate = cl; b.label?.element.classList.toggle('hab', cl === 'temperate'); }
    const c = CLIMATE[cl];
    b.coreMat.color.lerp(c.tint, k);
    b.coreMat.emissive.lerp(cl === 'scorched' ? c.emis.clone().multiplyScalar(clamp((F - HZ_HIGH) / 3, 0.2, 1)) : c.emis, k);
    b.atmo.material.color.lerp(c.atmo, k);
  }
}
const habitableCount = () => bodies.reduce((n, b) => n + (b.alive && b.type === 'planet' && b.climate === 'temperate' ? 1 : 0), 0);

const _anti = new THREE.Vector3(), _back = new THREE.Vector3();
function updateComet(b, dt) {
  const { F, src } = fluxAt(b.pos);
  const act = clamp(F / 0.35, 0, 2.5);
  b.coma.material.opacity = Math.min(0.9, 0.12 + act * 0.35);
  const tp = b.tp, pos = b.tail.geometry.attributes.position, col = b.tail.geometry.attributes.color;
  if (src) {
    _anti.subVectors(b.pos, src.pos).normalize();
    _back.subVectors(src.vel, b.vel); if (_back.lengthSq() > 1e-6) _back.normalize();
    tp.acc += dt * act * 70;
    while (tp.acc >= 1) {
      tp.acc -= 1;
      const i = tp.head; tp.head = (tp.head + 1) % COMET_N; const j = i * 3;
      tp.life[i] = 1; tp.dust[i] = Math.random() < 0.4 ? 1 : 0;
      pos.array[j] = b.pos.x + rand(-0.3, 0.3) * b.radius; pos.array[j + 1] = b.pos.y + rand(-0.3, 0.3) * b.radius; pos.array[j + 2] = b.pos.z + rand(-0.3, 0.3) * b.radius;
      const s = rand(6, 14) * (0.6 + act * 0.4);
      if (tp.dust[i]) { tp.vel[j] = _anti.x * s * 0.45 + _back.x * s * 0.35; tp.vel[j + 1] = _anti.y * s * 0.45 + _back.y * s * 0.35; tp.vel[j + 2] = _anti.z * s * 0.45 + _back.z * s * 0.35; }
      else { tp.vel[j] = _anti.x * s + rand(-0.6, 0.6); tp.vel[j + 1] = _anti.y * s + rand(-0.6, 0.6); tp.vel[j + 2] = _anti.z * s + rand(-0.6, 0.6); }
    }
  }
  const bright = Math.min(1, 0.35 + act * 0.4);
  for (let i = 0; i < COMET_N; i++) {
    const j = i * 3;
    if (tp.life[i] > 0) {
      tp.life[i] -= dt / 1.8;
      pos.array[j] += tp.vel[j] * dt; pos.array[j + 1] += tp.vel[j + 1] * dt; pos.array[j + 2] += tp.vel[j + 2] * dt;
      const l = Math.max(0, tp.life[i]) * bright;
      if (tp.dust[i]) { col.array[j] = l; col.array[j + 1] = l * 0.9; col.array[j + 2] = l * 0.75; }
      else { col.array[j] = l * 0.5; col.array[j + 1] = l * 0.8; col.array[j + 2] = l * 1.3; }
    } else { col.array[j] = col.array[j + 1] = col.array[j + 2] = 0; }
  }
  pos.needsUpdate = true; col.needsUpdate = true;
}

// ======================================================================
//  EFFECTS
// ======================================================================
const effects = [];
function flash(pos, color, size) {
  const m = new THREE.SpriteMaterial({ map: GLOW, color: color.clone().multiplyScalar(2), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const s = new THREE.Sprite(m); s.position.copy(pos); s.scale.setScalar(size * 0.3); scene.add(s);
  effects.push({ t: 0, update(dt) {
    this.t += dt / 0.8;
    s.scale.setScalar(size * (0.3 + this.t * 1.4)); m.opacity = Math.max(0, 1 - this.t);
    if (this.t >= 1) { scene.remove(s); m.dispose(); return false; }
    return true;
  } });
}
function shockwave(pos, r0) {
  const m = additive(new THREE.Color(2, 1.3, 0.7), { opacity: 0.9 });
  const ring = new THREE.Mesh(SHOCK_GEO, m); ring.rotation.x = -Math.PI / 2; ring.position.copy(pos); scene.add(ring);
  effects.push({ t: 0, update(dt) {
    this.t += dt / 2.6;
    ring.scale.setScalar(r0 + ease(Math.min(1, this.t)) * 240); m.opacity = Math.max(0, 1 - this.t) * 0.9;
    if (this.t >= 1) { scene.remove(ring); m.dispose(); return false; }
    return true;
  } });
}
function updateEffects(dt) { for (let i = effects.length - 1; i >= 0; i--) if (!effects[i].update(dt)) effects.splice(i, 1); }

const selRing = new THREE.Mesh(SEL_GEO, new THREE.MeshBasicMaterial({ color: 0x7aa2ff, transparent: true, opacity: 0.85, depthTest: false }));
selRing.renderOrder = 10; selRing.visible = false; scene.add(selRing);

// ---- placement preview ----
const ghost = new THREE.Mesh(SPHERE, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.3, depthWrite: false }));
ghost.visible = false; scene.add(ghost);
const beltGhost = (() => {
  const pts = []; for (let i = 0; i <= 128; i++) { const a = i / 128 * Math.PI * 2; pts.push(Math.cos(a), 0, Math.sin(a)); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0xc9b79f, transparent: true, opacity: 0.6 })); l.visible = false; scene.add(l); return l;
})();
const predArr = new Float32Array(PRED_N * 3);
const predGeo = new THREE.BufferGeometry(); predGeo.setAttribute('position', new THREE.BufferAttribute(predArr, 3));
const predLine = new THREE.Line(predGeo, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5 }));
predLine.frustumCulled = false; predLine.visible = false; scene.add(predLine);
const arrowGeo = new THREE.BufferGeometry(); arrowGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
const arrow = new THREE.Line(arrowGeo, new THREE.LineBasicMaterial({ color: 0xffb35c })); arrow.frustumCulled = false; arrow.visible = false; scene.add(arrow);

// Simulates a copy of the universe forward to draw the white "where will it go" line
function predict(p0, v0, selfR) {
  const M = bodies.filter(b => !b.test && !b.fixed && b.alive), n = M.length;
  const px = new Float64Array(n), py = new Float64Array(n), pz = new Float64Array(n), vx = new Float64Array(n), vy = new Float64Array(n), vz = new Float64Array(n);
  const ax = new Float64Array(n), ay = new Float64Array(n), az = new Float64Array(n);
  M.forEach((b, i) => { px[i] = b.pos.x; py[i] = b.pos.y; pz[i] = b.pos.z; vx[i] = b.vel.x; vy[i] = b.vel.y; vz[i] = b.vel.z; });
  let x = p0.x, y = p0.y, z = p0.z, ux = v0.x, uy = v0.y, uz = v0.z;
  let h = 0.05; const att = dominantAttractor(p0);
  if (att) { const d = Math.max(0.5, p0.distanceTo(att.pos)), vc = Math.sqrt(G * att.mass / d); h = clamp(2 * Math.PI * d / vc / PRED_N * 1.05, 0.004, 1); }
  const SUB = 2, hh = h / SUB; let count = 0;
  outer: for (let s = 0; s < PRED_N; s++) {
    for (let k = 0; k < SUB; k++) {
      ax.fill(0); ay.fill(0); az.fill(0);
      let tx = 0, ty = 0, tz = 0;
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          const dx = px[j] - px[i], dy = py[j] - py[i], dz = pz[j] - pz[i];
          const d2 = dx * dx + dy * dy + dz * dz + EPS2, inv = G / (d2 * Math.sqrt(d2));
          ax[i] += dx * inv * M[j].mass; ay[i] += dy * inv * M[j].mass; az[i] += dz * inv * M[j].mass;
          ax[j] -= dx * inv * M[i].mass; ay[j] -= dy * inv * M[i].mass; az[j] -= dz * inv * M[i].mass;
        }
        const dx = px[i] - x, dy = py[i] - y, dz = pz[i] - z, d2r = dx * dx + dy * dy + dz * dz;
        const rr = (M[i].radius + selfR) * 0.8; if (d2r < rr * rr) break outer;
        const d2 = d2r + EPS2, f = G * M[i].mass / (d2 * Math.sqrt(d2));
        tx += dx * f; ty += dy * f; tz += dz * f;
      }
      for (let i = 0; i < n; i++) { vx[i] += ax[i] * hh; vy[i] += ay[i] * hh; vz[i] += az[i] * hh; px[i] += vx[i] * hh; py[i] += vy[i] * hh; pz[i] += vz[i] * hh; }
      ux += tx * hh; uy += ty * hh; uz += tz * hh; x += ux * hh; y += uy * hh; z += uz * hh;
    }
    predArr[count * 3] = x; predArr[count * 3 + 1] = y; predArr[count * 3 + 2] = z; count++;
  }
  predGeo.setDrawRange(0, count); predGeo.attributes.position.needsUpdate = true;
}

// ======================================================================
//  SCENES (PRESETS)
// ======================================================================
function loadPreset(name) {
  quitChallenge(true);
  clearAll(); select(null);
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  if (name === 'solar') {
    const sun = createBody({ type: 'star', name: 'Sol', mass: 2000, radius: 7, color: '#ffcf5c', pos: V(0, 0, 0) });
    addOrbiting(sun, 28, rand(0, 6.28), { type: 'planet', name: 'Mercury', mass: 1, radius: 0.8, color: '#a39e94' });
    addOrbiting(sun, 42, rand(0, 6.28), { type: 'planet', name: 'Venus', mass: 6, radius: 1.4, color: '#e8c27a' });
    const earth = addOrbiting(sun, 60, rand(0, 6.28), { type: 'planet', name: 'Earth', mass: 8, radius: 1.5, color: '#3f86d6' });
    addOrbiting(earth, 3.6, rand(0, 6.28), { type: 'moon', name: 'Luna', mass: 0.3, radius: 0.45, color: '#c4c0b8' });
    addOrbiting(sun, 80, rand(0, 6.28), { type: 'planet', name: 'Mars', mass: 3, radius: 1.0, color: '#c8553d' });
    spawnBelt(sun, 104, 140);
    const jup = addOrbiting(sun, 140, rand(0, 6.28), { type: 'gas', name: 'Jupiter', mass: 80, radius: 4.2, color: '#d6a46f' });
    addOrbiting(jup, 9, rand(0, 6.28), { type: 'moon', name: 'Io', mass: 0.4, radius: 0.5, color: '#e6d27a' });
    addOrbiting(jup, 13, rand(0, 6.28), { type: 'moon', name: 'Europa', mass: 0.3, radius: 0.45, color: '#d8cfc0' });
    addOrbiting(sun, 190, rand(0, 6.28), { type: 'gas', name: 'Saturn', mass: 50, radius: 3.6, color: '#e3c98a', ring: true });
    addOrbiting(sun, 245, rand(0, 6.28), { type: 'gas', name: 'Neptune', mass: 20, radius: 2.6, color: '#4a6fe3' });
    addOrbiting(sun, 230, 1.2, { type: 'comet', name: 'Halley', mass: 0.05, radius: 0.5, color: '#cfeeff' }, 0.5);
    addOrbiting(sun, 280, 4.1, { type: 'comet', name: 'Hale-Bopp', mass: 0.05, radius: 0.6, color: '#e6f7ff' }, 0.45);
    camera.position.set(0, 220, 330);
  } else if (name === 'binary') {
    const m = 1000, d = 40, v = Math.sqrt(G * m / (2 * d));
    createBody({ type: 'star', name: 'Castor', mass: m, radius: 5.5, color: '#ffb347', pos: V(d / 2, 0, 0), vel: V(0, 0, -v) });
    createBody({ type: 'star', name: 'Pollux', mass: m, radius: 5, color: '#8fb8ff', pos: V(-d / 2, 0, 0), vel: V(0, 0, v) });
    const center = { pos: V(0, 0, 0), vel: V(0, 0, 0), mass: 2 * m };
    addOrbiting(center, 110, 0.5, { type: 'planet', mass: 6, radius: 1.5, color: randomColor('planet') });
    addOrbiting(center, 160, 2.6, { type: 'gas', mass: 50, radius: 3.8, color: randomColor('gas'), ring: true });
    addOrbiting(center, 215, 4.4, { type: 'planet', mass: 4, radius: 1.2, color: randomColor('planet') });
    addOrbiting(center, 260, 1.5, { type: 'comet', mass: 0.05, radius: 0.5, color: '#cfeeff' }, 0.5);
    camera.position.set(0, 200, 300);
  } else if (name === 'blackhole') {
    const bh = createBody({ type: 'blackhole', name: 'The Abyss', mass: 6000, pos: V(0, 0, 0) });
    spawnBelt(bh, 38, 180);
    const st = addOrbiting(bh, 80, 0, { type: 'star', name: 'Ember', mass: 500, radius: 4.5, color: '#ff8a5c' });
    addOrbiting(st, 16, 1, { type: 'planet', mass: 4, radius: 1.2, color: randomColor('planet') });
    addOrbiting(bh, 130, 2, { type: 'planet', mass: 8, radius: 1.6, color: randomColor('planet') });
    addOrbiting(bh, 175, 3.5, { type: 'gas', mass: 60, radius: 4, color: randomColor('gas'), ring: true });
    addOrbiting(bh, 230, 5, { type: 'planet', mass: 5, radius: 1.3, color: randomColor('planet') });
    zeroMomentum();
    createBody({ type: 'star', name: 'Rogue Star', mass: 700, radius: 5, color: '#a8c8ff', pos: V(-420, 0, 260), vel: V(3.2, 0, -1.4) });
    camera.position.set(0, 240, 360); controls.target.set(0, 0, 0);
    return;
  } else if (name === 'supernova') {
    const st = createBody({ type: 'star', name: 'Betelgeuse', mass: 7400, radius: 12, color: '#ff7a4a', pos: V(0, 0, 0) });
    addOrbiting(st, 110, 0.4, { type: 'planet', mass: 6, radius: 1.5, color: randomColor('planet') });
    addOrbiting(st, 150, 2.2, { type: 'planet', mass: 8, radius: 1.6, color: '#3f86d6' });
    addOrbiting(st, 200, 4.0, { type: 'gas', mass: 70, radius: 4.4, color: randomColor('gas'), ring: true });
    spawnBelt(st, 250, 120);
    addOrbiting(st, 55, 3.1, { type: 'star', name: 'Rigel B', mass: 650, radius: 4, color: '#a8c8ff' });
    toast('⚠️ Betelgeuse is near its limit. Feed it a star, or select it and hit Detonate.');
    camera.position.set(0, 260, 380);
  } else if (name === 'wormholes') {
    const sun = createBody({ type: 'star', name: 'Vega', mass: 1500, radius: 6.5, color: '#cfe0ff', pos: V(0, 0, 0) });
    addOrbiting(sun, 45, 1, { type: 'planet', mass: 6, radius: 1.4, color: randomColor('planet') });
    addOrbiting(sun, 160, 3, { type: 'gas', mass: 50, radius: 3.8, color: randomColor('gas'), ring: true });
    makeGatePair(V(100, 0, -30), V(-130, 0, 80), 3.5);
    for (let k = 0; k < 60; k++) {
      createBody({ type: 'asteroid', test: true, mass: 0.001, radius: rand(0.2, 0.5), pos: V(rand(175, 205), rand(-1, 1), rand(-36, -24)), vel: V(-4.2, 0, rand(-0.2, 0.2)) });
    }
    addOrbiting(sun, 220, 0.2, { type: 'comet', mass: 0.05, radius: 0.5, color: '#cfeeff' }, 0.5);
    zeroMomentum();
    toast('🌀 Throw things into a gate and they come out of its twin.');
    camera.position.set(0, 230, 330); controls.target.set(0, 0, 0);
    return;
  } else if (name === 'chaos') {
    const stars = [];
    for (let i = 0; i < 6; i++) {
      const a = rand(0, 6.28), r = rand(25, 110), m = rand(300, 1200);
      stars.push(createBody({ type: 'star', mass: m, radius: 2.5 + Math.cbrt(m / 1000) * 3, color: randomColor('star'), pos: V(Math.cos(a) * r, rand(-8, 8), Math.sin(a) * r) }));
    }
    const tot = stars.reduce((s, b) => s + b.mass, 0);
    for (const s of stars) {
      const r = V(s.pos.x, 0, s.pos.z);
      s.vel.copy(tangentAround(r)).multiplyScalar(Math.sqrt(G * tot / Math.max(30, r.length())) * 0.55).add(V(rand(-0.5, 0.5), 0, rand(-0.5, 0.5)));
    }
    for (let i = 0; i < 3; i++) addOrbiting(stars[i], rand(15, 20), rand(0, 6.28), { type: 'planet', mass: 4, radius: 1.2, color: randomColor('planet') });
    camera.position.set(0, 230, 330);
  } else {
    camera.position.set(0, 200, 300);
  }
  zeroMomentum();
  controls.target.set(0, 0, 0);
}

// ======================================================================
//  SELECTION, FLY-TO, OBJECT LIST
// ======================================================================
function select(b) {
  if (state.selected && state.selected.label) state.selected.label.element.classList.remove('sel');
  state.selected = b;
  if (!b) {
    state.following = false; $('followBtn').classList.remove('on');
    $('selCard').classList.add('hidden'); selRing.visible = false; return;
  }
  if (b.label) b.label.element.classList.add('sel');
  $('selCard').classList.remove('hidden');
  $('sName').value = b.name; $('sType').textContent = TYPE_LABEL[b.type];
  $('sMassRow').classList.toggle('hidden', b.type === 'wormhole');
  $('sSizeRow').classList.toggle('hidden', b.type === 'blackhole' || b.type === 'neutron');
  $('sOrbitRow').classList.toggle('hidden', b.type === 'wormhole');
  $('sClimateRow').classList.toggle('hidden', b.type !== 'planet');
  $('detonateBtn').classList.toggle('hidden', b.type !== 'star');
  const ch = state.challenge;
  $('detonateBtn').disabled = !!(ch && !ch.done && ch.ch.noDetonate);
  $('sMass').disabled = $('sSize').disabled = !!(ch && !ch.done);
  refreshSelected(true);
}
function refreshSelected(full) {
  const b = state.selected; if (!b) return;
  if (full || document.activeElement !== $('sMass')) $('sMass').value = Math.log10(Math.max(b.mass, 0.01));
  $('sMassVal').textContent = fmtMass(b.mass);
  if (full || document.activeElement !== $('sSize')) $('sSize').value = b.radius;
  $('sSizeVal').textContent = b.radius.toFixed(1);
  $('sSpeed').textContent = b.vel.length().toFixed(2);
  const att = dominantAttractor(b.pos, b); $('sOrbit').textContent = att ? att.name : '—';
  if (b.type === 'planet' && b.climate) $('sClimate').textContent = `${CLIMATE[b.climate].text} · ${b.flux.toFixed(2)}`;
}
$('sName').addEventListener('input', e => { const b = state.selected; if (!b || !e.target.value) return; b.name = e.target.value; if (b.label) b.label.element.textContent = b.name; });
$('sMass').addEventListener('input', e => {
  const b = state.selected; if (!b) return;
  b.mass = Math.pow(10, +e.target.value);
  if (b.type === 'blackhole') b.radius = bhRadius(b.mass);
  updateStarLight(b); refreshSelected();
  if (b.type === 'star' && b.mass >= SN_MASS) { supernova(b, false); purge(); }
});
$('sSize').addEventListener('input', e => { const b = state.selected; if (!b || b.type === 'blackhole' || b.type === 'neutron') return; b.radius = +e.target.value; refreshSelected(); });
$('followBtn').onclick = () => { state.following = !state.following; $('followBtn').classList.toggle('on', state.following); };
$('deleteBtn').onclick = deleteSelected;
$('detonateBtn').onclick = () => { const b = state.selected; if (b && b.type === 'star') { supernova(b, true); purge(); } };
function deleteSelected() {
  const b = state.selected; if (!b) return;
  flash(b.pos, b.color, b.radius * 3);
  b.alive = false; if (b.partner) b.partner.alive = false;
  emit('lost', { body: b });
  purge();
}

function flyTo(target) {
  const isPoint = target.isVector3;
  const off = camera.position.clone().sub(controls.target);
  const dist = isPoint ? off.length() : Math.max(target.radius * (target.type === 'star' ? 7 : 10), 14);
  state.fly = { t: 0, dur: 1.1, body: isPoint ? null : target, point: isPoint ? target.clone() : null, fromTarget: controls.target.clone(), fromOff: off, toDist: dist };
  state.following = false; $('followBtn').classList.remove('on');
}
function updateFly(dt) {
  const f = state.fly; if (!f) return;
  f.t = Math.min(1, f.t + dt / f.dur);
  const e = ease(f.t), dest = f.body ? f.body.pos : f.point;
  controls.target.lerpVectors(f.fromTarget, dest, e);
  const len = THREE.MathUtils.lerp(f.fromOff.length(), f.toDist, e);
  camera.position.copy(controls.target).addScaledVector(f.fromOff.clone().normalize(), len);
  if (f.t >= 1) {
    if (f.body && f.body.alive) { state.following = true; $('followBtn').classList.add('on'); }
    state.fly = null;
  }
}

let listSig = '';
function refreshObjectList() {
  const items = bodies.filter(b => !b.test && b.alive);
  items.sort((a, b) => RANK[b.type] - RANK[a.type] || b.mass - a.mass);
  const rocks = bodies.length - items.length;
  const sig = items.map(b => b.id + b.name).join('|') + '#' + (state.selected?.id || '') + '#' + rocks;
  $('objCount').textContent = items.length;
  if (sig === listSig) return; listSig = sig;
  const list = $('objList'); list.textContent = '';
  for (const b of items) {
    const row = document.createElement('div'); row.className = 'obj' + (b === state.selected ? ' sel' : '');
    const dot = document.createElement('span'); dot.className = 'dot' + (b.type === 'blackhole' ? ' bh' : b.type === 'wormhole' ? ' wh' : '');
    const hex = '#' + (b.type === 'neutron' ? 'cfe4ff' : b.color.getHexString());
    dot.style.background = hex; dot.style.color = hex;
    const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = b.name;
    const ty = document.createElement('span'); ty.className = 'ty'; ty.textContent = TYPE_LABEL[b.type];
    row.append(dot, nm, ty);
    row.onclick = () => { select(b); flyTo(b); audio.blip(880); };
    list.appendChild(row);
  }
  if (rocks) { const r = document.createElement('div'); r.className = 'obj rocks'; r.textContent = `+ ${rocks} asteroids & debris`; list.appendChild(r); }
  if (!items.length && !rocks) { const r = document.createElement('div'); r.className = 'empty'; r.textContent = 'Nothing here yet. Pick a tool and click in space.'; list.appendChild(r); }
}
$('objHead').onclick = () => $('objCard').classList.toggle('collapsed');

// ======================================================================
//  CREATE PANEL & TOOLS
// ======================================================================
const HINTS = {
  default: 'Click to drop it into orbit around whatever pulls hardest there. Click and drag to throw it instead. The white line previews its path.',
  planet: 'Click to place it in orbit. The green ring around a star is its habitable zone: planets there come alive. Drag to throw.',
  comet: 'Comets fall into long, stretched orbits. Their tails glow brighter and longer near a star, and always point away from it.',
  blackhole: 'Black holes swallow anything that crosses the event horizon, and grow as they feed. Size is set by mass.',
  wormhole: 'Click to place the entrance, then click again to place the exit. Anything that flies into one comes out the other.',
  belt: 'Click at the distance you want. A ring of asteroids forms around the strongest pull at that spot.'
};
function setTool(t) {
  if (state.pendingGate && t !== 'wormhole') { const g = state.pendingGate; state.pendingGate = null; if (!g.partner) { g.alive = false; purge(); } }
  state.tool = t;
  document.querySelectorAll('.tool').forEach(el => el.classList.toggle('on', el.dataset.tool === t));
  canvas.classList.toggle('place', t !== 'select');
  const card = $('createCard');
  if (t === 'select') { card.classList.add('hidden'); return; }
  card.classList.remove('hidden');
  $('createTitle').textContent = '◈ New ' + TYPE_LABEL[t];
  const s = settings[t], isBelt = t === 'belt', isGate = t === 'wormhole';
  for (const id of ['cNameRow', 'cMassRow', 'cColorRow', 'cOrbitRow']) $(id).classList.toggle('hidden', isBelt || isGate);
  $('cSizeRow').classList.toggle('hidden', isBelt || t === 'blackhole');
  $('cRingRow').classList.toggle('hidden', !(t === 'planet' || t === 'gas'));
  $('cCountRow').classList.toggle('hidden', !isBelt);
  $('cOrbitLbl').textContent = t === 'comet' ? 'Auto-orbit (long, stretched orbit)' : 'Auto-orbit the strongest pull';
  $('cHint').textContent = HINTS[t] || HINTS.default;
  if (isBelt) { $('cCount').value = s.count; $('cCountVal').textContent = s.count; return; }
  $('cSize').min = isGate ? 1 : 0.2; $('cSize').max = isGate ? 10 : 15;
  $('cSize').value = s.size; $('cSizeVal').textContent = s.size.toFixed(2);
  if (isGate) return;
  $('cMass').min = s.mRange[0]; $('cMass').max = s.mRange[1]; $('cMass').value = Math.log10(s.mass); $('cMassVal').textContent = fmtMass(s.mass);
  $('cColor').value = s.color; $('cRing').checked = s.ring;
  $('cColor').disabled = $('cRandom').disabled = t === 'blackhole';
}
document.querySelectorAll('.tool').forEach(el => el.onclick = () => { setTool(el.dataset.tool); audio.blip(520); });
$('cMass').oninput = e => { const s = settings[state.tool]; s.mass = Math.pow(10, +e.target.value); $('cMassVal').textContent = fmtMass(s.mass); };
$('cSize').oninput = e => { const s = settings[state.tool]; s.size = +e.target.value; $('cSizeVal').textContent = s.size.toFixed(2); };
$('cCount').oninput = e => { settings.belt.count = +e.target.value; $('cCountVal').textContent = e.target.value; };
$('cColor').oninput = e => { settings[state.tool].color = e.target.value; };
$('cRandom').onclick = () => { const c = randomColor(state.tool); settings[state.tool].color = c; $('cColor').value = c; };
$('cRing').onchange = e => { settings[state.tool].ring = e.target.checked; };

// ======================================================================
//  TOP BAR, VIEW MENU, SOUND
// ======================================================================
const speedFromT = t => 0.1 * Math.pow(200, t);
$('speed').value = Math.log(20) / Math.log(200);
$('speed').oninput = e => { state.speed = speedFromT(+e.target.value); $('speedVal').textContent = state.speed.toFixed(state.speed < 1 ? 2 : 1) + '×'; };
function togglePause() { state.paused = !state.paused; $('pauseBtn').textContent = state.paused ? '▶ Play' : '❚❚ Pause'; $('pauseBtn').classList.toggle('on', state.paused); }
$('pauseBtn').onclick = togglePause;
$('preset').onchange = e => { if (e.target.value) loadPreset(e.target.value); e.target.value = ''; e.target.blur(); };
$('clearBtn').onclick = () => { quitChallenge(true); clearAll(); select(null); toast('🌌 Empty space. Pick a tool and start building'); };
$('centerBtn').onclick = () => {
  const c = new THREE.Vector3(); let m = 0;
  bodies.forEach(b => { if (!b.test && !b.fixed) { c.addScaledVector(b.pos, b.mass); m += b.mass; } });
  if (m) c.divideScalar(m);
  flyTo(c);
};

function applyOpt(key) {
  const on = state[key];
  if (key === 'trails') bodies.forEach(b => b.trail && (b.trail.visible = on));
  if (key === 'labels') labelRenderer.domElement.style.display = on ? '' : 'none';
  if (key === 'grid' && grid) grid.visible = on;
  if (key === 'bloom') bloom.enabled = on;
  if (key === 'minimap') $('mapPanel').classList.toggle('hidden', !on);
}
document.querySelectorAll('[data-opt]').forEach(el => {
  const key = el.dataset.opt; el.checked = state[key]; applyOpt(key);
  el.onchange = () => { state[key] = el.checked; store.savePref(key, el.checked); applyOpt(key); };
});
$('viewBtn').onclick = e => { e.stopPropagation(); $('viewMenu').classList.toggle('hidden'); };
$('viewMenu').onclick = e => e.stopPropagation();
addEventListener('click', () => $('viewMenu').classList.add('hidden'));
$('theme').onchange = e => applyTheme(e.target.value);

function syncSoundBtn() { $('soundBtn').textContent = state.sound ? '🔊' : '🔇'; $('soundBtn').classList.toggle('on', state.sound); }
$('soundBtn').onclick = () => { state.sound = !state.sound; store.savePref('sound', state.sound); audio.ensure(); audio.setOn(state.sound); syncSoundBtn(); };
syncSoundBtn();
addEventListener('pointerdown', () => { if (state.sound) audio.ensure(); }, { once: true });

let toastTimer;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2800); }

// ======================================================================
//  SAVES
// ======================================================================
function serialize() {
  return {
    v: 2, t: r3(state.simTime),
    cam: { p: camera.position.toArray().map(r3), t: controls.target.toArray().map(r3) },
    bodies: bodies.filter(b => !b.test && b.alive).map(b => ({
      id: b.id, type: b.type, name: b.name, mass: r3(b.mass), radius: r3(b.radius), color: '#' + b.color.getHexString(),
      pos: b.pos.toArray().map(r3), vel: b.vel.toArray().map(r3), ring: !!b.hasRing, gate: b.gate, partner: b.partner ? b.partner.id : null
    })),
    rocks: bodies.filter(b => b.test && b.alive).map(b => [...b.pos.toArray(), ...b.vel.toArray(), b.radius].map(r3).concat([b.rockColor || 0, b.rockGlow ? 1 : 0]))
  };
}
function deserialize(data) {
  if (!data || !Array.isArray(data.bodies)) throw new Error('bad save');
  quitChallenge(true); clearAll(); select(null);
  const V = a => new THREE.Vector3().fromArray(a);
  const byId = new Map();
  for (const o of data.bodies) {
    const b = createBody({ type: o.type, name: o.name, mass: o.mass, radius: o.radius, color: o.color, pos: V(o.pos), vel: V(o.vel), ring: o.ring, gate: o.gate });
    byId.set(o.id, { b, partner: o.partner });
    if (o.type === 'wormhole') state.gateCount++;
  }
  for (const { b, partner } of byId.values()) {
    if (partner != null && !b.partner && byId.has(partner)) linkGates(b, byId.get(partner).b);
  }
  for (const r of data.rocks || []) {
    createBody({ type: 'asteroid', test: true, mass: 0.001, radius: r[6], pos: V(r.slice(0, 3)), vel: V(r.slice(3, 6)), rockColor: r[7] || null, rockGlow: !!r[8] });
  }
  state.simTime = data.t || 0;
  if (data.cam) { camera.position.fromArray(data.cam.p); controls.target.fromArray(data.cam.t); }
}

function renderSaves() {
  const list = $('saveList'); list.textContent = '';
  const saves = store.listSaves();
  if (saves === null) { list.innerHTML = '<div class="empty">Saving isn\'t available in this browser. Use share codes instead.</div>'; return; }
  if (!saves.length) { list.innerHTML = '<div class="empty">No saved systems yet.</div>'; return; }
  saves.forEach((s, i) => {
    const row = document.createElement('div'); row.className = 'save-item';
    const meta = document.createElement('div'); meta.className = 'meta';
    const nm = document.createElement('div'); nm.className = 'nm'; nm.textContent = s.name;
    const sub = document.createElement('div'); sub.className = 'sub';
    sub.textContent = `${s.count} objects · ${new Date(s.date).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`;
    meta.append(nm, sub);
    const load = document.createElement('button'); load.className = 'primary'; load.textContent = 'Load';
    load.onclick = () => { try { deserialize(s.data); closeModal(); toast(`💾 Loaded “${s.name}”`); } catch { toast('⚠️ That save looks damaged'); } };
    const del = document.createElement('button'); del.className = 'danger'; del.textContent = '✕'; del.title = 'Delete save';
    del.onclick = () => { const all = store.listSaves() || []; all.splice(i, 1); store.writeSaves(all); renderSaves(); };
    row.append(meta, load, del); list.appendChild(row);
  });
}
$('saveBtn').onclick = () => {
  const name = $('saveName').value.trim() || `System ${new Date().toLocaleDateString()}`;
  const all = store.listSaves();
  if (all === null) { toast('⚠️ Saving isn\'t available in this browser'); return; }
  const data = serialize();
  const entry = { name, date: Date.now(), count: data.bodies.length, data };
  const idx = all.findIndex(s => s.name === name);
  if (idx >= 0) all[idx] = entry; else all.unshift(entry);
  if (!store.writeSaves(all)) { toast('⚠️ Couldn\'t save. Storage may be full'); return; }
  $('saveName').value = ''; renderSaves(); audio.chime(); toast(idx >= 0 ? `💾 Updated “${name}”` : `💾 Saved “${name}”`);
};
$('copyCodeBtn').onclick = () => {
  const code = store.encodeShare(serialize());
  const fallback = () => { $('importCode').value = code; $('importCode').select(); toast('📋 Code is in the box below. Copy it with Ctrl+C'); };
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(code).then(() => toast('📋 Share code copied!'), fallback); else fallback();
};
$('importBtn').onclick = () => {
  const code = $('importCode').value.trim(); if (!code) { toast('Paste a share code first'); return; }
  try { deserialize(store.decodeShare(code)); $('importCode').value = ''; closeModal(); toast('🛰️ Universe received!'); }
  catch { toast('⚠️ That code didn\'t work. Check it was copied completely'); }
};

// ======================================================================
//  MISSIONS
// ======================================================================
const api = {
  star: (name, mass, pos = new THREE.Vector3()) => createBody({ type: 'star', name, mass, radius: 3 + Math.cbrt(mass / 1000) * 3, color: '#ffcf5c', pos }),
  blackhole: (name, mass) => createBody({ type: 'blackhole', name, mass, pos: new THREE.Vector3() }),
  wormholePair: (a, b) => makeGatePair(new THREE.Vector3(...a), new THREE.Vector3(...b), 5),
  count: fn => bodies.filter(b => b.alive && !b.test && fn(b)).length,
  habitable: habitableCount,
  maxStarMass: () => bodies.reduce((m, b) => b.alive && b.type === 'star' ? Math.max(m, b.mass) : m, 0)
};
function emit(type, data) { const c = state.challenge; if (c && !c.done && c.ch.onEvent) c.ch.onEvent(type, data); }
const bestTime = id => store.loadPref('best-' + id, null);

function renderMissions() {
  const list = $('missionList'); list.textContent = '';
  for (const ch of CHALLENGES) {
    const row = document.createElement('div'); row.className = 'mission';
    const ic = document.createElement('div'); ic.className = 'ic'; ic.textContent = ch.icon;
    const meta = document.createElement('div'); meta.className = 'meta';
    const nm = document.createElement('div'); nm.className = 'nm'; nm.textContent = ch.title;
    const sub = document.createElement('div'); sub.className = 'sub'; sub.textContent = ch.desc;
    meta.append(nm, sub);
    const best = bestTime(ch.id);
    if (best != null) { const bt = document.createElement('div'); bt.className = 'best'; bt.textContent = `★ Best: ${best.toFixed(0)} time units`; meta.appendChild(bt); }
    const go = document.createElement('button'); go.className = 'primary'; go.textContent = 'Launch';
    go.onclick = () => { closeModal(); startChallenge(ch); };
    row.append(ic, meta, go); list.appendChild(row);
  }
}
function startChallenge(ch) {
  quitChallenge(true); clearAll(); select(null);
  camera.position.set(0, 200, 300); controls.target.set(0, 0, 0);
  ch.setup(api);
  state.challenge = { ch, start: state.simTime, done: false };
  $('chCard').classList.remove('hidden', 'done'); layoutPanels();
  $('chTitle').textContent = `${ch.icon} ${ch.title}`;
  $('chStatus').textContent = ch.desc;
  const best = bestTime(ch.id);
  $('chBest').textContent = best != null ? `★ Best: ${best.toFixed(0)}` : 'No best time yet';
  if (state.paused) togglePause();
  audio.blip(440); setTimeout(() => audio.blip(660), 120);
  toast(`🚀 Mission launched: ${ch.title}`);
}
function quitChallenge(silent) {
  if (!state.challenge) return;
  state.challenge = null; $('chCard').classList.add('hidden'); layoutPanels();
  if (!silent) toast('Mission abandoned');
  if (state.selected) select(state.selected);
}
$('chQuit').onclick = () => quitChallenge(false);
function updateChallenge(dt) {
  const c = state.challenge; if (!c || c.done) return;
  const r = c.ch.update(api, dt);
  const elapsed = state.simTime - c.start;
  $('chStatus').textContent = r.status;
  $('chBar').style.width = (clamp(r.progress, 0, 1) * 100).toFixed(1) + '%';
  $('chTimer').textContent = 'T+' + elapsed.toFixed(0);
  if (r.done || r.progress >= 1) {
    c.done = true;
    const prev = bestTime(c.ch.id), isBest = prev == null || elapsed < prev;
    if (isBest) store.savePref('best-' + c.ch.id, elapsed);
    $('chCard').classList.add('done');
    $('chBar').style.width = '100%';
    $('chStatus').textContent = `✅ Mission complete in ${elapsed.toFixed(0)} time units!`;
    $('chBest').textContent = isBest ? '★ New best time!' : `★ Best: ${prev.toFixed(0)}`;
    audio.chime(); toast(`🏆 ${c.ch.title} complete!${isBest ? ' New record!' : ''}`);
    if (state.selected) select(state.selected);
  }
}

// ---- modal ----
function openModal(view) {
  $('modal').classList.remove('hidden');
  $('savesView').classList.toggle('hidden', view !== 'saves');
  $('missionsView').classList.toggle('hidden', view !== 'missions');
  if (view === 'saves') renderSaves(); else renderMissions();
}
function closeModal() { $('modal').classList.add('hidden'); }
$('savesBtn').onclick = () => openModal('saves');
$('missionsBtn').onclick = () => openModal('missions');
$('modalClose').onclick = closeModal;
$('modal').onclick = e => { if (e.target === $('modal')) closeModal(); };

// ======================================================================
//  INPUT
// ======================================================================
const raycaster = new THREE.Raycaster(), ndc = new THREE.Vector2(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
let hoverPoint = null, placing = null, downInfo = null;
function planePoint(e) {
  const r = canvas.getBoundingClientRect();
  ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  return raycaster.ray.intersectPlane(plane, new THREE.Vector3());
}
function onPointerDown(e) {
  downInfo = { x: e.clientX, y: e.clientY, button: e.button };
  if (e.button === 0 && state.tool !== 'select' && !e.shiftKey) {
    const p = planePoint(e); if (!p) return;
    controls.enabled = false;
    placing = { start: p, cur: p.clone(), sx: e.clientX, sy: e.clientY, dragged: false };
  }
}
addEventListener('pointermove', e => {
  if (placing) {
    const p = planePoint(e); if (p) placing.cur = p;
    if (Math.hypot(e.clientX - placing.sx, e.clientY - placing.sy) > 8) placing.dragged = true;
  } else {
    hoverPoint = e.target === canvas ? planePoint(e) : null;
  }
});
addEventListener('pointerup', e => {
  if (placing) { spawnFromPlacement(); placing = null; controls.enabled = true; hoverPoint = e.target === canvas ? planePoint(e) : null; return; }
  if (downInfo && downInfo.button === 0 && e.target === canvas && state.tool === 'select' && Math.hypot(e.clientX - downInfo.x, e.clientY - downInfo.y) < 6) select(pick(e.clientX, e.clientY));
  downInfo = null;
});
canvas.addEventListener('dblclick', e => { if (state.tool !== 'select') return; const b = pick(e.clientX, e.clientY); if (b) { select(b); flyTo(b); } });
canvas.addEventListener('contextmenu', e => e.preventDefault());

function pick(cx, cy) {
  const r = canvas.getBoundingClientRect(), v = new THREE.Vector3();
  const k = r.height / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
  let best = null, bestD = Infinity;
  for (const b of bodies) {
    if (b.test) continue;
    v.copy(b.pos).project(camera); if (v.z > 1) continue;
    const sx = (v.x + 1) / 2 * r.width + r.left, sy = (1 - v.y) / 2 * r.height + r.top;
    const d = Math.hypot(sx - cx, sy - cy), pr = b.radius * k / camera.position.distanceTo(b.pos);
    if (d < Math.max(14, pr * 1.2) && d < bestD) { best = b; bestD = d; }
  }
  return best;
}

function placementVelocity(p, mass, dragged, cur, type) {
  const att = dominantAttractor(p);
  if (dragged) {
    const v = new THREE.Vector3().subVectors(cur, p).multiplyScalar(DRAG_K);
    if (att) v.add(att.vel);
    return { vel: v, att, kick: null };
  }
  if ($('cOrbit').checked && att) {
    const o = orbitVel(p, mass, att);
    if (o) {
      if (type === 'comet') { o.vel.sub(att.vel).multiplyScalar(0.5).add(att.vel); o.kick = null; }
      return { vel: o.vel, att, kick: o.kick };
    }
  }
  return { vel: new THREE.Vector3(), att, kick: null };
}
function spawnFromPlacement() {
  const t = state.tool, s = settings[t], p = placing.start;
  if (t === 'belt') {
    const att = dominantAttractor(p);
    if (!att) { toast('Add a star or planet first. Belts need something to orbit'); return; }
    spawnBelt(att, Math.max(att.radius * 2.5, Math.hypot(p.x - att.pos.x, p.z - att.pos.z)), s.count); audio.blip(330); return;
  }
  if (t === 'wormhole') {
    if (!state.pendingGate || !state.pendingGate.alive) {
      const n = ++state.gateCount;
      state.pendingGate = createGate(p, s.size, 'A', `Gate ${n}A`);
      audio.blip(500); toast('🌀 Entrance placed. Now click where the exit should be');
    } else {
      const a = state.pendingGate, n = a.name.replace(/A$/, '');
      const b = createGate(p, s.size, 'B', `${n}B`);
      linkGates(a, b); state.pendingGate = null;
      audio.whoosh(); toast(`🌀 ${a.name} ↔ ${b.name} linked`);
    }
    return;
  }
  const radius = t === 'blackhole' ? bhRadius(s.mass) : s.size;
  const { vel, att, kick } = placementVelocity(p, s.mass, placing.dragged, placing.cur, t);
  const name = $('cName').value.trim();
  const b = createBody({ type: t, name: name || undefined, mass: s.mass, radius, color: s.color, ring: s.ring, pos: p, vel });
  if (kick && att && s.mass / att.mass > 0.01) att.vel.add(kick);
  $('cName').value = '';
  audio.blip(t === 'star' ? 392 : t === 'blackhole' ? 196 : 660);
  if (t === 'blackhole') toast(`🕳️ ${b.name} has formed`);
}

addEventListener('keydown', e => {
  if (e.target.tagName === 'TEXTAREA' || (e.target.tagName === 'INPUT' && e.target.type === 'text')) return;
  if (e.key === 'Escape') {
    if (!$('modal').classList.contains('hidden')) { closeModal(); return; }
    setTool('select'); select(null); return;
  }
  if (!$('modal').classList.contains('hidden')) return;
  if (e.key >= '1' && e.key <= '9') setTool(TOOLS[+e.key - 1]);
  else if (e.code === 'Space') { e.preventDefault(); togglePause(); }
  else if (e.key === 'Delete' || e.key === 'Backspace') deleteSelected();
  else if (e.key.toLowerCase() === 'f' && state.selected) flyTo(state.selected);
});

// keep panels below the top bar, which can wrap onto two lines on narrow windows
function layoutPanels() {
  const top = $('topbar').getBoundingClientRect().bottom + 10;
  $('chCard').style.top = innerWidth > 900 ? top + 'px' : '';
  // on medium-width windows the mission card and side panels would overlap, so stack them
  const ch = $('chCard'), sideTop = top + (!ch.classList.contains('hidden') && innerWidth < 1250 ? ch.offsetHeight + 10 : 0);
  if (innerWidth > 900) $('side').style.top = sideTop + 'px'; else $('side').style.top = '';
  $('side').style.maxHeight = innerWidth > 900 ? `calc(100vh - ${sideTop}px - 262px)` : '';
}
addEventListener('resize', () => {
  layoutPanels();
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight); labelRenderer.setSize(innerWidth, innerHeight);
  bloom.resolution.set(innerWidth, innerHeight);
});

// ======================================================================
//  NAV MAP (MINIMAP)
// ======================================================================
const mm = $('minimap'), mctx = mm.getContext('2d');
const mmDpr = Math.min(devicePixelRatio, 2);
mm.width = 200 * mmDpr; mm.height = 200 * mmDpr; mctx.scale(mmDpr, mmDpr);
const mmView = { cx: 0, cz: 0, ext: 300 };
function drawMinimap() {
  const W = 200, H = 200, c = mctx;
  c.clearRect(0, 0, W, H);
  // frame on center of mass, zoomed to fit
  let mx = 0, mz = 0, m = 0, ext = 60;
  for (const b of bodies) if (!b.test && !b.fixed) { mx += b.pos.x * b.mass; mz += b.pos.z * b.mass; m += b.mass; }
  if (m) { mx /= m; mz /= m; }
  for (const b of bodies) if (!b.test) ext = Math.max(ext, Math.hypot(b.pos.x - mx, b.pos.z - mz) + 20);
  mmView.cx += (mx - mmView.cx) * 0.1; mmView.cz += (mz - mmView.cz) * 0.1; mmView.ext += (Math.min(ext, 2500) - mmView.ext) * 0.05;
  const sc = (W / 2 - 8) / mmView.ext;
  const X = x => W / 2 + (x - mmView.cx) * sc, Z = z => H / 2 + (z - mmView.cz) * sc;
  c.strokeStyle = themeColors.muted || '#8b96bd'; c.globalAlpha = 0.18; c.lineWidth = 1;
  for (let i = 1; i <= 3; i++) { c.beginPath(); c.arc(W / 2, H / 2, (W / 2 - 8) * i / 3, 0, 6.283); c.stroke(); }
  c.beginPath(); c.moveTo(W / 2, 4); c.lineTo(W / 2, H - 4); c.moveTo(4, H / 2); c.lineTo(W - 4, H / 2); c.stroke();
  // trails
  c.globalAlpha = 0.35;
  for (const b of bodies) {
    if (!b.trail || !state.trails) continue;
    const a = b.trail.geometry.attributes.position.array;
    c.strokeStyle = '#' + b.color.getHexString(); c.beginPath();
    for (let i = 0; i < a.length; i += 30) { const x = X(a[i]), z = Z(a[i + 2]); i ? c.lineTo(x, z) : c.moveTo(x, z); }
    c.stroke();
  }
  // asteroids
  c.globalAlpha = 0.5; c.fillStyle = '#b5a38d';
  for (const b of bodies) if (b.test) c.fillRect(X(b.pos.x), Z(b.pos.z), 1, 1);
  // bodies
  c.globalAlpha = 1;
  for (const b of bodies) {
    if (b.test) continue;
    const x = X(b.pos.x), z = Z(b.pos.z), hex = '#' + b.color.getHexString();
    if (b.type === 'blackhole') { c.fillStyle = '#000'; c.strokeStyle = '#ff8a3d'; c.lineWidth = 1.5; c.beginPath(); c.arc(x, z, 4, 0, 6.283); c.fill(); c.stroke(); }
    else if (b.type === 'wormhole') { c.strokeStyle = '#b48bff'; c.lineWidth = 1.5; c.beginPath(); c.arc(x, z, 3.5, 0, 6.283); c.stroke(); }
    else {
      const r = b.type === 'star' ? 4 : b.type === 'neutron' ? 2.5 : b.type === 'gas' ? 2.6 : b.type === 'planet' ? 2 : 1.3;
      if (b.type === 'star' || b.type === 'neutron') { c.shadowColor = hex; c.shadowBlur = 8; }
      c.fillStyle = b.type === 'neutron' ? '#cfe4ff' : hex; c.beginPath(); c.arc(x, z, r, 0, 6.283); c.fill(); c.shadowBlur = 0;
    }
    if (b === state.selected) { c.strokeStyle = themeColors.accent; c.lineWidth = 1; c.beginPath(); c.arc(x, z, 7, 0, 6.283); c.stroke(); }
  }
  // camera wedge
  const tx = X(controls.target.x), tz = Z(controls.target.z);
  const dir = Math.atan2(controls.target.z - camera.position.z, controls.target.x - camera.position.x);
  c.fillStyle = themeColors.accent || '#7aa2ff'; c.globalAlpha = 0.25;
  c.beginPath(); c.moveTo(tx, tz); c.arc(tx, tz, 26, dir - 0.5, dir + 0.5); c.closePath(); c.fill();
  c.globalAlpha = 1; c.strokeStyle = themeColors.accent || '#7aa2ff'; c.lineWidth = 1.2;
  c.beginPath(); c.moveTo(tx - 5, tz); c.lineTo(tx + 5, tz); c.moveTo(tx, tz - 5); c.lineTo(tx, tz + 5); c.stroke();
  mmView.sc = sc;
}
mm.addEventListener('click', e => {
  const r = mm.getBoundingClientRect(), sc = mmView.sc || 1;
  const x = mmView.cx + (e.clientX - r.left - 100) / sc, z = mmView.cz + (e.clientY - r.top - 100) / sc;
  flyTo(new THREE.Vector3(x, 0, z)); audio.blip(740);
});

// ======================================================================
//  MAIN LOOP
// ======================================================================
const clock = new THREE.Clock();
const _v = new THREE.Vector3();
let hudTimer = 0, listTimer = 0, frame = 0;
function animate() {
  requestAnimationFrame(animate);
  const rdt = Math.min(clock.getDelta(), 0.05);
  frame++;
  let simDt = 0;
  if (!state.paused) {
    simDt = rdt * state.speed;
    const n = Math.min(80, Math.max(1, Math.ceil(simDt / 0.005))), h = simDt / n;
    for (let k = 0; k < n; k++) step(h);
  }
  updateClimates(rdt);

  for (const b of bodies) {
    b.group.position.copy(b.pos); b.group.scale.setScalar(b.radius);
    if (b.type === 'asteroid') { b.core.rotation.x += rdt * b.spin; b.core.rotation.y += rdt * b.spin * 0.7; }
    else if (b.core && !state.paused) b.core.rotation.y += rdt * b.spin;
    if (b.disk) b.disk.rotation.z -= rdt * 0.5;
    if (b.photon) b.photon.quaternion.copy(camera.quaternion);
    if (b.spinner) b.spinner.rotation.y += rdt * 7;
    if (b.bill) { b.bill.quaternion.copy(camera.quaternion); b.disc.rotation.z -= rdt * 1.4; }
    if (b.tail && !state.paused) updateComet(b, rdt);
    if (b.trail && !state.paused) {
      const a = b.trail.geometry.attributes.position, arr = a.array;
      arr.copyWithin(0, 3); arr[arr.length - 3] = b.pos.x; arr[arr.length - 2] = b.pos.y; arr[arr.length - 1] = b.pos.z; a.needsUpdate = true;
    }
  }
  updateEffects(rdt);

  // camera: fly-to, follow
  const sel = state.selected;
  if (state.fly) updateFly(rdt);
  else if (sel && state.following) { const d = sel.pos.clone().sub(controls.target); camera.position.add(d); controls.target.add(d); }
  if (sel) {
    selRing.visible = true; selRing.position.copy(sel.pos); selRing.quaternion.copy(camera.quaternion);
    selRing.scale.setScalar(Math.max(sel.radius * (sel.type === 'star' ? 1.4 : 1.25), camera.position.distanceTo(sel.pos) * 0.014));
  }

  // placement preview
  ghost.visible = beltGhost.visible = predLine.visible = arrow.visible = false;
  const t = state.tool, p = placing ? placing.start : hoverPoint;
  let hzStar = null;
  if (t !== 'select' && p) {
    if (t === 'belt') {
      const att = dominantAttractor(p);
      if (att) { beltGhost.visible = true; beltGhost.position.copy(att.pos); beltGhost.scale.setScalar(Math.max(att.radius * 2.5, Math.hypot(p.x - att.pos.x, p.z - att.pos.z))); }
    } else if (t === 'wormhole') {
      ghost.visible = true; ghost.position.copy(p); ghost.scale.setScalar(settings.wormhole.size); ghost.material.color.set(state.pendingGate ? '#ff7ae0' : '#7ae8ff');
    } else {
      const s = settings[t], r = t === 'blackhole' ? bhRadius(s.mass) : s.size;
      ghost.visible = true; ghost.position.copy(p); ghost.scale.setScalar(r);
      ghost.material.color.set(t === 'blackhole' ? '#ff8a3d' : s.color);
      const dragged = placing && placing.dragged;
      const { vel, att } = placementVelocity(p, s.mass, dragged, placing ? placing.cur : p, t);
      if (att || dragged) { predict(p, vel, r); predLine.visible = true; }
      if (dragged) {
        const a = arrowGeo.attributes.position; a.setXYZ(0, p.x, p.y, p.z); a.setXYZ(1, placing.cur.x, placing.cur.y, placing.cur.z); a.needsUpdate = true;
        arrow.visible = true;
      }
      if (t === 'planet' && att && att.type === 'star') hzStar = att;
    }
  }
  // habitable zone rings
  for (const b of bodies) {
    if (!b.hz) continue;
    const show = state.hz || b === sel || b === hzStar;
    b.hz.visible = show;
    if (show) b.hz.scale.setScalar(Math.sqrt(luminosity(b) * FLUX_K / HZ_HIGH) / b.radius);
  }

  if (!state.paused) updateChallenge(simDt);

  // gravitational lensing: black holes first, then wormholes
  const u = lensPass.uniforms; let lc = 0;
  const th = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  for (const kind of ['blackhole', 'wormhole']) {
    for (const b of bodies) {
      if (lc >= MAX_LENSES || b.type !== kind || !b.alive) continue;
      _v.copy(b.pos).project(camera);
      if (_v.z > 1 || Math.abs(_v.x) > 1.5 || Math.abs(_v.y) > 1.5) continue;
      const rs = b.radius / (2 * camera.position.distanceTo(b.pos) * th);
      u.lenses.value[lc].set((_v.x + 1) / 2, (_v.y + 1) / 2, rs * (kind === 'blackhole' ? 1.4 : 0.9));
      lc++;
    }
  }
  u.count.value = lc; u.aspect.value = innerWidth / innerHeight;
  lensPass.enabled = state.lensing && lc > 0;

  hudTimer += rdt; listTimer += rdt;
  if (hudTimer > 0.2) {
    hudTimer = 0;
    let rocks = 0; for (const b of bodies) if (b.test) rocks++;
    $('hBodies').textContent = bodies.length - rocks; $('hRocks').textContent = rocks;
    $('hTime').textContent = Math.floor(state.simTime).toString().padStart(6, '0');
    $('hLife').textContent = habitableCount();
    refreshSelected();
  }
  if (listTimer > 0.5) { listTimer = 0; refreshObjectList(); }
  if (state.minimap && frame % 2 === 0) drawMinimap();

  controls.update();
  // supernova camera shake
  let shook = null;
  if (state.shake > 0) {
    shook = camera.position.clone();
    const k = state.shake * state.shake * 2.5;
    camera.position.add(_v.set(rand(-k, k), rand(-k, k), rand(-k, k)));
    state.shake = Math.max(0, state.shake - rdt * 1.2);
  }
  composer.render();
  if (shook) camera.position.copy(shook);
  labelRenderer.render(scene, camera);
}

// ======================================================================
//  START
// ======================================================================
applyTheme(state.theme);
layoutPanels();
setTool('select');
loadPreset('solar');
refreshObjectList();
$('loading').remove();
toast('🚀 Welcome aboard. Pick a tool on the left, or try 🏆 Missions');
animate();

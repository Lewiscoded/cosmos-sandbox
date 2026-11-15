// Procedural textures — everything is painted on canvases at runtime, no image files needed.
import * as THREE from 'three';

export const rand = (a, b) => a + Math.random() * (b - a);
export const clamp = THREE.MathUtils.clamp;

// THREE.Color stores linear values; canvases want sRGB 0..1
export function srgb(color) { const o = {}; color.getRGB(o, THREE.SRGBColorSpace); return [o.r, o.g, o.b]; }

function finish(canvas) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Seamless (wraps horizontally) fractal value noise
export function makeNoise(seed) {
  let s = (seed % 2147483646) + 1;
  const rnd = () => (s = s * 16807 % 2147483647) / 2147483647;
  const P = 64, g = new Float32Array(P * P);
  for (let i = 0; i < g.length; i++) g[i] = rnd();
  const at = (i, j) => g[((i % P) + P) % P + (((j % P) + P) % P) * P];
  const n = (x, y, px) => {
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const xa = ((x0 % px) + px) % px, xb = (((x0 + 1) % px) + px) % px;
    const a = at(xa, y0), b = at(xb, y0), c = at(xa, y0 + 1), d = at(xb, y0 + 1);
    const top = a + (b - a) * sx, bot = c + (d - c) * sx;
    return top + (bot - top) * sy;
  };
  return (u, v, oct = 5, base = 4) => {
    let sum = 0, amp = 0.5, f = base, norm = 0;
    for (let o = 0; o < oct && f <= P; o++) { sum += amp * n(u * f, v * f, f); norm += amp; amp *= 0.5; f *= 2; }
    return sum / norm;
  };
}

// kind: 'planet' | 'gas' | 'moon' | 'star' | 'ice'
export function bodyTexture(color, kind) {
  const W = 256, H = 128, c = document.createElement('canvas'); c.width = W; c.height = H;
  const ctx = c.getContext('2d'), img = ctx.createImageData(W, H), d = img.data;
  const noise = makeNoise((Math.random() * 1e9) | 0);
  const [br, bg, bb] = srgb(color);
  const hsl = {}; color.getHSL(hsl, THREE.SRGBColorSpace);
  const altC = new THREE.Color().setHSL((hsl.h + (kind === 'planet' ? 0.22 : 0.05)) % 1, Math.min(1, hsl.s * 0.85),
    clamp(hsl.l * (kind === 'gas' ? 1.25 : 1.05), 0.15, 0.85), THREE.SRGBColorSpace);
  const [ar, ag, ab] = srgb(altC);
  const bands = rand(3, 7), ph = rand(0, 6.28);
  for (let y = 0; y < H; y++) {
    const v = y / W, lat = y / H - 0.5;
    for (let x = 0; x < W; x++) {
      const u = x / W; let r, g, b, k;
      if (kind === 'gas') {
        const n = noise(u, v, 4, 4);
        const t = Math.sin(lat * Math.PI * bands * 2 + n * 5 + ph) * 0.5 + 0.5;
        k = 0.82 + 0.3 * noise(u, v * 3, 3, 8);
        r = (br + (ar - br) * t) * k; g = (bg + (ag - bg) * t) * k; b = (bb + (ab - bb) * t) * k;
      } else if (kind === 'star') {
        k = 0.72 + 0.55 * noise(u, v, 5, 8);
        r = br * k; g = bg * k; b = bb * k;
      } else if (kind === 'moon' || kind === 'ice') {
        const n = noise(u, v, 5, 4), n2 = noise(u, v, 3, 16);
        k = (kind === 'ice' ? 0.8 : 0.55) + (kind === 'ice' ? 0.4 : 0.7) * n - (n2 > 0.62 ? 0.22 : 0);
        r = br * k; g = bg * k; b = bb * k;
      } else {
        const n = noise(u, v, 5, 4);
        if (n > 0.53) { k = 0.75 + (n - 0.53) * 1.8; r = ar * k; g = ag * k; b = ab * k; }
        else { k = 0.55 + 0.75 * n; r = br * k; g = bg * k; b = bb * k; }
        const cap = Math.abs(lat) * 2;
        if (cap > 0.84) { const t = Math.min(1, (cap - 0.84) * 7); r += (0.94 - r) * t; g += (0.96 - g) * t; b += (1 - b) * t; }
      }
      const i = (y * W + x) * 4;
      d[i] = clamp(r * 255, 0, 255); d[i + 1] = clamp(g * 255, 0, 255); d[i + 2] = clamp(b * 255, 0, 255); d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = finish(c); tex.anisotropy = 4;
  return tex;
}

export function glowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const ctx = c.getContext('2d'), g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.15, 'rgba(255,255,255,.55)');
  g.addColorStop(0.4, 'rgba(255,255,255,.14)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

// Black hole accretion disk (RingGeometry UVs map the square onto the ring)
export function diskTexture() {
  const S = 512, cx = S / 2, c = document.createElement('canvas'); c.width = c.height = S;
  const ctx = c.getContext('2d'), inner = (1.5 / 5) * cx;
  const g = ctx.createRadialGradient(cx, cx, inner, cx, cx, cx);
  g.addColorStop(0, 'rgba(255,250,235,1)'); g.addColorStop(0.08, 'rgba(255,210,140,.95)');
  g.addColorStop(0.3, 'rgba(255,130,50,.7)'); g.addColorStop(0.65, 'rgba(200,60,20,.28)'); g.addColorStop(1, 'rgba(120,20,10,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, S, S);
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 300; i++) {
    const r = rand(inner, cx * 0.95), a0 = rand(0, 6.283), t = (r - inner) / (cx - inner);
    ctx.strokeStyle = `rgba(255,${200 - 120 * t | 0},${120 - 100 * t | 0},${0.16 * (1 - t)})`;
    ctx.lineWidth = rand(1, 3.5); ctx.beginPath(); ctx.arc(cx, cx, r, a0, a0 + rand(0.2, 1.3)); ctx.stroke();
  }
  ctx.globalCompositeOperation = 'destination-out';
  ctx.beginPath(); ctx.arc(cx, cx, inner, 0, 6.283); ctx.fill();
  return finish(c);
}

// Planetary ring bands (u runs from inner to outer edge)
export function ringTexture(color) {
  const W = 256, c = document.createElement('canvas'); c.width = W; c.height = 4;
  const ctx = c.getContext('2d'); let [r, g, b] = srgb(color);
  r += (1 - r) * 0.3; g += (1 - g) * 0.3; b += (1 - b) * 0.3;
  const p1 = rand(0, 6), p2 = rand(0, 6), gap = rand(0.45, 0.7);
  for (let x = 0; x < W; x++) {
    const t = x / W;
    let a = 0.45 + 0.35 * Math.sin(t * 40 + p1) * Math.sin(t * 13 + p2) + rand(-0.12, 0.12);
    if (t > gap && t < gap + 0.05) a *= 0.1;
    a *= Math.min(1, t * 8, (1 - t) * 8); a = clamp(a, 0, 0.9);
    const s = 0.75 + 0.35 * Math.random();
    ctx.fillStyle = `rgba(${r * 255 * s | 0},${g * 255 * s | 0},${b * 255 * s | 0},${a})`; ctx.fillRect(x, 0, 1, 4);
  }
  return finish(c);
}

// Swirling wormhole portal
export function wormholeTexture() {
  const S = 512, cx = S / 2, c = document.createElement('canvas'); c.width = c.height = S;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(cx, cx, 0, cx, cx, cx);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.1, 'rgba(210,240,255,.9)');
  g.addColorStop(0.28, 'rgba(130,130,255,.5)'); g.addColorStop(0.6, 'rgba(160,60,255,.18)'); g.addColorStop(1, 'rgba(80,0,160,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, S, S);
  ctx.globalCompositeOperation = 'lighter';
  for (let arm = 0; arm < 4; arm++) {
    for (let k = 0; k < 160; k++) {
      const t = k / 160, r = cx * 0.06 + t * cx * 0.88, a = arm * Math.PI / 2 + t * 5.5;
      ctx.fillStyle = `rgba(${150 + 100 * (1 - t) | 0},${60 + 180 * (1 - t) | 0},255,${0.22 * (1 - t)})`;
      ctx.beginPath(); ctx.arc(cx + Math.cos(a) * r, cx + Math.sin(a) * r, (1 - t) * 14 + 2, 0, 6.283); ctx.fill();
    }
  }
  return finish(c);
}

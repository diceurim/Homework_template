// A small 3D die drawn on the pixel canvas: projected cube, toon shading in two steps
// (white / grey), black pips, black outline. No 3D library — 8 vertices and a quaternion.
import { BG, FG, fillPoly, line } from './pixel.js';

// ---------- quaternions [w, x, y, z] ----------
export const qAxis = (ax, a) => {
  const s = Math.sin(a / 2), l = Math.hypot(...ax) || 1;
  return [Math.cos(a / 2), (ax[0] / l) * s, (ax[1] / l) * s, (ax[2] / l) * s];
};
export const qMul = (a, b) => [
  a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
  a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
  a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
  a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
];
const qNorm = (q) => { const l = Math.hypot(...q) || 1; return q.map((v) => v / l); };
export function qSlerp(a, b, t) {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  if (d < 0) { b = b.map((v) => -v); d = -d; }
  if (d > 0.9995) return qNorm(a.map((v, i) => v + (b[i] - v) * t));
  const th = Math.acos(d), s = Math.sin(th);
  const ka = Math.sin((1 - t) * th) / s, kb = Math.sin(t * th) / s;
  return a.map((v, i) => v * ka + b[i] * kb);
}
const rot = (q, v) => {
  const [w, x, y, z] = q;
  const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
};

// ---------- die model ----------
// Screen axes: x right, y down, z toward the viewer. Opposite faces sum to 7.
const FACES = [
  { v: 1, n: [0, 0, 1], u: [1, 0, 0], w: [0, 1, 0] },
  { v: 6, n: [0, 0, -1], u: [-1, 0, 0], w: [0, 1, 0] },
  { v: 2, n: [1, 0, 0], u: [0, 0, -1], w: [0, 1, 0] },
  { v: 5, n: [-1, 0, 0], u: [0, 0, 1], w: [0, 1, 0] },
  { v: 3, n: [0, -1, 0], u: [1, 0, 0], w: [0, 0, 1] },
  { v: 4, n: [0, 1, 0], u: [1, 0, 0], w: [0, 0, -1] },
];
const P = 0.5;
const PIP = {
  1: [[0, 0]],
  2: [[-P, -P], [P, P]],
  3: [[-P, -P], [0, 0], [P, P]],
  4: [[-P, -P], [P, -P], [-P, P], [P, P]],
  5: [[-P, -P], [P, -P], [0, 0], [-P, P], [P, P]],
  6: [[-P, -P], [P, -P], [-P, 0], [P, 0], [-P, P], [P, P]],
};
const LIGHT = (() => { const l = [-0.3, -0.3, 0.9]; const n = Math.hypot(...l); return l.map((v) => v / n); })();
const GREY = '#8c8c8c';

// Orientation that puts face `value` on TOP (the face pointing up, as a die rests on a table),
// then tilts the die toward the viewer so that top face is clearly readable.
const TILT = qMul(qAxis([1, 0, 0], -0.75), qAxis([0, 1, 0], -0.5));
const FACE_Q = {
  3: [1, 0, 0, 0],                         // +y-up face is already on top
  4: qAxis([1, 0, 0], Math.PI),
  1: qAxis([1, 0, 0], Math.PI / 2),
  6: qAxis([1, 0, 0], -Math.PI / 2),
  2: qAxis([0, 0, 1], -Math.PI / 2),
  5: qAxis([0, 0, 1], Math.PI / 2),
};
export const showFace = (value) => qMul(TILT, FACE_Q[value]);

// value of the face currently pointing up on screen (used by tests / checks)
export function topValue(q) {
  let best = null, by = Infinity;
  for (const f of FACES) { const n = rot(q, f.n); if (n[1] < by) { by = n[1]; best = f.v; } }
  return best;
}

// Draws the die centred at c with edge length `size` (canvas px), orientation q.
export function drawDie3D(ctx, c, size, q) {
  const h = size / 2;
  const proj = (v) => {
    const r = rot(q, v);
    const k = 1 + r[2] * 0.12;            // a touch of perspective
    return [c[0] + r[0] * h * k, c[1] + r[1] * h * k];
  };
  const visible = [];
  for (const f of FACES) {
    const n = rot(q, f.n);
    if (n[2] <= 0.02) continue;
    const corner = (a, b) => proj([f.n[0] + f.u[0] * a + f.w[0] * b, f.n[1] + f.u[1] * a + f.w[1] * b, f.n[2] + f.u[2] * a + f.w[2] * b]);
    const quad = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
    const lit = n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2];
    visible.push({ f, n, quad, lit, corner });
  }
  visible.sort((a, b) => a.n[2] - b.n[2]);

  // silhouette outline
  ctx.fillStyle = BG;
  for (const s of visible) {
    for (let i = 0; i < 4; i++) line(ctx, ...s.quad[i], ...s.quad[(i + 1) % 4], 3);
    fillPoly(ctx, s.quad);
  }
  for (const s of visible) {
    ctx.fillStyle = s.lit > 0.3 ? FG : GREY;
    fillPoly(ctx, s.quad);
    // pips: little projected discs, skipped when the face is seen almost edge-on
    if (s.n[2] > 0.25 && size >= 9) {
      ctx.fillStyle = BG;
      const r = 0.2;
      for (const [a, b] of PIP[s.f.v]) {
        const pts = [];
        for (let k = 0; k < 8; k++) {
          const t = (k / 8) * Math.PI * 2;
          pts.push(s.corner(a + Math.cos(t) * r, b + Math.sin(t) * r));
        }
        fillPoly(ctx, pts);
      }
    }
    ctx.fillStyle = BG;
    for (let i = 0; i < 4; i++) line(ctx, ...s.quad[i], ...s.quad[(i + 1) % 4], 1);
  }
}

// A die that tumbles freely and can settle onto a face.
export class Die3D {
  constructor() {
    this.q = qNorm([Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5]);
    this.spin = [0.4, 0.7, 0.2];          // rad/s per axis
  }
  kick(power = 1) {
    this.spin = [(Math.random() - 0.5) * 14 * power, (Math.random() - 0.5) * 14 * power, (Math.random() - 0.5) * 8 * power];
  }
  step(dt) {
    const s = dt / 1000;
    const a = Math.hypot(...this.spin) * s;
    if (a > 1e-5) this.q = qNorm(qMul(qAxis(this.spin, a), this.q));
    const damp = Math.pow(0.12, s);        // spin dies down
    this.spin = this.spin.map((v) => v * damp);
  }
  settle(target, t) { this.q = qSlerp(this.q, target, t); }
}

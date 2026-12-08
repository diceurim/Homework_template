// ---------- small vector helpers ----------
export const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const len3 = (a) => Math.hypot(a[0], a[1], a[2]);
export const dist3 = (a, b) => len3(sub3(a, b));
export const unit3 = (a) => { const l = len3(a) || 1e-9; return [a[0] / l, a[1] / l, a[2] / l]; };
export const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const angDeg = (u, v) => {
  const c = dot3(u, v) / ((len3(u) * len3(v)) || 1e-9);
  return Math.acos(Math.max(-1, Math.min(1, c))) * 180 / Math.PI;
};
export const d2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// ---------- video → screen mapping ----------
// Reproduces CSS `object-fit: cover` + `transform: scaleX(-1)` on a full-viewport <video>.
export function coverMap(vw, vh, W, H) {
  const s = Math.max(W / vw, H / vh);
  const dw = vw * s;
  const dh = vh * s;
  return { s, dw, dh, ox: (W - dw) / 2, oy: (H - dh) / 2, W, H, vw, vh };
}

// normalized landmark (x,y in [0,1] of the un-mirrored frame) → CSS px on screen
export function toScreen(m, x, y) {
  return [m.ox + (1 - x) * m.dw, m.oy + y * m.dh];
}

// Palm size in the image, in units of frame height (x scaled by aspect).
export function palmImgSize(lm, aspect) {
  const P = (i) => [lm[i][0] * aspect, lm[i][1]];
  const len = d2(P(0), P(9));            // wrist → middle MCP
  const wid = d2(P(5), P(17)) * 1.5;     // knuckle width, scaled to similar magnitude
  return (len + wid) / 2;
}

// ---------- One Euro filter (low-latency smoothing) ----------
export class OneEuro {
  constructor(minCutoff, beta, dCutoff) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.x = null;
    this.dx = 0;
    this.t = null;
  }
  static alpha(cutoff, dt) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }
  filter(x, tMs) {
    if (this.t === null) { this.t = tMs; this.x = x; this.dx = 0; return x; }
    const dt = Math.max(1e-3, (tMs - this.t) / 1000);
    this.t = tMs;
    const rawDx = (x - this.x) / dt;
    this.dx += OneEuro.alpha(this.dCutoff, dt) * (rawDx - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += OneEuro.alpha(cutoff, dt) * (x - this.x);
    return this.x;
  }
}

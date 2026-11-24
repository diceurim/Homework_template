// Pixel-art primitives for low-res canvases (1 canvas px = CFG.pixel CSS px).
// Everything is drawn with fillRect so edges stay hard (no anti-aliasing).

export const FG = '#fff';
export const BG = '#000';

export const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
export const mul = (a, k) => [a[0] * k, a[1] * k];
export const len = (a) => Math.hypot(a[0], a[1]);
export const norm = (a) => { const l = len(a) || 1e-9; return [a[0] / l, a[1] / l]; };
export const lerp2 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
export const avg = (ps) => { let x = 0, y = 0; for (const p of ps) { x += p[0]; y += p[1]; } return [x / ps.length, y / ps.length]; };
export const ease = (t) => 1 - Math.pow(1 - Math.max(0, Math.min(1, t)), 3);

// Bresenham line with a square brush of `s` px
export function line(ctx, x0, y0, x1, y1, s = 1) {
  x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
  const dx = Math.abs(x1 - x0), sx = x0 < x1 ? 1 : -1;
  const dy = -Math.abs(y1 - y0), sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  const o = (s - 1) >> 1;
  for (let guard = 0; guard < 6000; guard++) {
    ctx.fillRect(x0 - o, y0 - o, s, s);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x0 += sx; }
    if (e2 <= dx) { err += dx; y0 += sy; }
  }
}

export function polyline(ctx, pts, s = 1) {
  for (let i = 1; i < pts.length; i++) line(ctx, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1], s);
}

// White stroke with a 1px black outline so it reads on any background.
export function stroke(ctx, pts, s = 1, outline = true) {
  if (outline) { ctx.fillStyle = BG; polyline(ctx, pts, s + 2); }
  ctx.fillStyle = FG;
  polyline(ctx, pts, s);
}

// Midpoint circle
export function circle(ctx, cx, cy, r, s = 1) {
  cx = Math.round(cx); cy = Math.round(cy); r = Math.round(r);
  if (r <= 0) { ctx.fillRect(cx, cy, s, s); return; }
  let x = r, y = 0, err = 1 - r;
  const o = (s - 1) >> 1;
  const P = (px, py) => ctx.fillRect(cx + px - o, cy + py - o, s, s);
  while (x >= y) {
    P(x, y); P(y, x); P(-y, x); P(-x, y); P(-x, -y); P(-y, -x); P(y, -x); P(x, -y);
    y++;
    if (err < 0) err += 2 * y + 1;
    else { x--; err += 2 * (y - x) + 1; }
  }
}

export function ring(ctx, cx, cy, r, s = 1) {
  ctx.fillStyle = BG; circle(ctx, cx, cy, r, s + 2);
  ctx.fillStyle = FG; circle(ctx, cx, cy, r, s);
}

// Quadratic-midpoint smoothing: passes through midpoints, uses samples as control points.
export function smooth(pts, steps = 4) {
  if (pts.length < 3) return pts.slice();
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const p0 = lerp2(pts[i - 1], pts[i], 0.5);
    const p1 = pts[i];
    const p2 = lerp2(pts[i], pts[i + 1], 0.5);
    for (let k = 1; k <= steps; k++) {
      const t = k / steps, u = 1 - t;
      out.push([u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0], u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1]]);
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

// Jagged path (midpoint displacement) for lightning / crackles
export function jag(a, b, depth, amp) {
  let pts = [a, b];
  let r = amp;
  for (let d = 0; d < depth; d++) {
    const next = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i - 1], q = pts[i];
      const m = lerp2(p, q, 0.5);
      const n = norm([-(q[1] - p[1]), q[0] - p[0]]);
      next.push(add(m, mul(n, (Math.random() * 2 - 1) * r)), q);
    }
    pts = next;
    r *= 0.55;
  }
  return pts;
}

// 2x2 white sparkle with black frame
export function spark(ctx, x, y, s = 2) {
  x = Math.round(x); y = Math.round(y);
  ctx.fillStyle = BG; ctx.fillRect(x - 1, y - 1, s + 2, s + 2);
  ctx.fillStyle = FG; ctx.fillRect(x, y, s, s);
}

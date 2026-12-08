// Full-screen glass shatter on its own canvas (half CSS resolution, nearest-neighbour).
// It freezes a snapshot of video + fx, cracks it from the impact point, then lets shards fall,
// revealing the live video underneath. Total ≈ 2.3 s.

const CRACK_MS = 320;
const SPLIT_CRACK_MS = 300;
const TOTAL_MS = 2300;
const SCALE = 0.5;

export class Shatter {
  constructor(canvas, { lite = false } = {}) {
    this.lite = lite;   // phones: fewer shards (each shard is a clipped drawImage per frame)
    this.c = canvas;
    this.ctx = canvas.getContext('2d');
    this.snap = document.createElement('canvas');
    this.sctx = this.snap.getContext('2d');
    this.active = false;
  }

  resize(W, H) {
    this.c.width = Math.ceil(W * SCALE);
    this.c.height = Math.ceil(H * SCALE);
    this.ctx.imageSmoothingEnabled = false;
    if (this.active) this.clear();
  }

  clear() {
    this.active = false;
    this.ctx.clearRect(0, 0, this.c.width, this.c.height);
  }

  // freeze video + fx into the snapshot canvas
  snapshot(video, map, fx, fxPixel) {
    const w = this.c.width, h = this.c.height;
    this.snap.width = w;
    this.snap.height = h;
    const s = this.sctx;
    s.imageSmoothingEnabled = false;
    s.fillStyle = '#000';
    s.fillRect(0, 0, w, h);
    if (video && map && video.videoWidth) {
      // same mirror + cover as the <video> element
      s.save();
      s.setTransform(-1, 0, 0, 1, w, 0);
      s.drawImage(video, map.ox * SCALE, map.oy * SCALE, map.dw * SCALE, map.dh * SCALE);
      s.restore();
    }
    if (fx) s.drawImage(fx, 0, 0, fx.width * fxPixel * SCALE, fx.height * fxPixel * SCALE);
  }

  // BARBARIAN: the screen splits top-to-bottom through the axe hits; the two halves break into
  // big slabs that fall apart into darkness. hits: CSS px.
  split(hits, now, video, map, fx, fxPixel = 1) {
    this.snapshot(video, map, fx, fxPixel);
    const w = this.c.width, h = this.c.height;
    const H = hits.map((p) => [p[0] * SCALE, p[1] * SCALE]).sort((a, b) => a[1] - b[1]);
    const cx = H.reduce((a, p) => a + p[0], 0) / H.length;
    const anchors = [[cx + (Math.random() - 0.5) * w * 0.08, 0], ...H, [cx + (Math.random() - 0.5) * w * 0.08, h]];
    const n = 18;
    const crack = [];
    for (let i = 0; i <= n; i++) {
      const y = (i / n) * h;
      let k = 0;
      while (k < anchors.length - 2 && anchors[k + 1][1] < y) k++;
      const a = anchors[k], b = anchors[k + 1];
      const t = (y - a[1]) / Math.max(1, b[1] - a[1]);
      const jit = i === 0 || i === n ? 0 : (Math.random() - 0.5) * w * 0.035;
      crack.push([a[0] + (b[0] - a[0]) * t + jit, y]);
    }
    const xAt = (y) => {
      const f = (y / h) * n, i = Math.min(n - 1, Math.floor(f)), t = f - i;
      return crack[i][0] + (crack[i + 1][0] - crack[i][0]) * t;
    };
    // horizontal cuts → slabs on each side
    const cuts = [0, h * (0.28 + Math.random() * 0.08), h * (0.55 + Math.random() * 0.08), h * (0.8 + Math.random() * 0.06), h];
    this.shards = [];
    for (let bi = 0; bi < cuts.length - 1; bi++) {
      const y1 = cuts[bi], y2 = cuts[bi + 1];
      const seam = [[xAt(y1), y1], ...crack.filter((p) => p[1] > y1 && p[1] < y2), [xAt(y2), y2]];
      for (const side of [-1, 1]) {
        const edge = side < 0 ? 0 : w;
        const tilt = (Math.random() - 0.5) * h * 0.05;
        const poly = [[edge, y1 + (bi ? tilt : 0)], ...seam, [edge, y2 + (bi < cuts.length - 2 ? tilt : 0)]];
        const c = poly.reduce((acc, q) => [acc[0] + q[0] / poly.length, acc[1] + q[1] / poly.length], [0, 0]);
        this.shards.push({
          poly, c,
          delay: SPLIT_CRACK_MS + 80 + bi * 70 + Math.random() * 120,
          vx: side * (50 + Math.random() * 60),
          vy: -20 - Math.random() * 40,
          vr: side * (0.25 + Math.random() * 0.5),
        });
      }
    }
    // small debris along the seam (falls first)
    for (let i = 1; i < crack.length - 1; i++) {
      const p = crack[i], r = w * 0.025;
      const tri = [[p[0] - r, p[1] - r * 0.6], [p[0] + r, p[1] - r * 0.2], [p[0] + (Math.random() - 0.5) * r, p[1] + r]];
      this.shards.push({
        poly: tri, c: p,
        delay: SPLIT_CRACK_MS + Math.random() * 60,
        vx: (Math.random() - 0.5) * 60, vy: -Math.random() * 30, vr: (Math.random() - 0.5) * 6,
      });
    }
    // crack lines: the main seam + short branches
    this.lines = [crack];
    for (let i = 2; i < crack.length - 2; i += 3) {
      const p = crack[i], side = Math.random() < 0.5 ? -1 : 1, L = w * (0.05 + Math.random() * 0.08);
      this.lines.push([p, [p[0] + side * L * 0.5, p[1] + (Math.random() - 0.5) * L * 0.4], [p[0] + side * L, p[1] + (Math.random() - 0.5) * L * 0.8]]);
    }
    this.mode = 'split';
    this.hits = H;
    this.t0 = now;
    this.g = 1500 * SCALE * 2;
    this.active = true;
  }

  // p: impact point in CSS px. map: coverMap. fx: the pixel fx canvas (optional), fxPixel: its CSS px per px.
  start(p, now, video, map, fx, fxPixel = 1) {
    this.mode = 'radial';
    this.snapshot(video, map, fx, fxPixel);
    const w = this.c.width, h = this.c.height;

    const P = [p[0] * SCALE, p[1] * SCALE];
    const diag = Math.hypot(w, h);
    const N = this.lite ? 10 : 14;
    const radii = (this.lite ? [0, 0.07, 0.18, 0.36, 0.6, 1.15] : [0, 0.05, 0.12, 0.22, 0.36, 0.55, 0.8, 1.15]).map((r) => r * diag);
    const angles = Array.from({ length: N }, (_, j) => (j / N) * Math.PI * 2 + (Math.random() - 0.5) * 0.35 * (Math.PI * 2 / N));
    const V = radii.map((r, i) => angles.map((a) => {
      if (i === 0) return P;
      const aa = a + (Math.random() - 0.5) * 0.08;
      const rr = r * (1 + (Math.random() - 0.5) * 0.18);
      return [P[0] + Math.cos(aa) * rr, P[1] + Math.sin(aa) * rr];
    }));

    this.shards = [];
    for (let i = 0; i < radii.length - 1; i++) {
      for (let j = 0; j < N; j++) {
        const j1 = (j + 1) % N;
        const poly = i === 0 ? [P, V[1][j], V[1][j1]] : [V[i][j], V[i][j1], V[i + 1][j1], V[i + 1][j]];
        const c = poly.reduce((a, q) => [a[0] + q[0] / poly.length, a[1] + q[1] / poly.length], [0, 0]);
        const dx = c[0] - P[0], dy = c[1] - P[1];
        const dl = Math.hypot(dx, dy) || 1;
        this.shards.push({
          poly, c,
          delay: CRACK_MS + i * 70 + Math.random() * 140,
          vx: (dx / dl) * (30 + Math.random() * 70),
          vy: -Math.random() * 60,
          vr: (Math.random() - 0.5) * 4,
        });
      }
    }
    this.V = V;
    this.P = P;
    this.N = N;
    this.t0 = now;
    this.g = 1500 * SCALE * 2;
    this.active = true;
  }

  draw(now) {
    if (!this.active) return false;
    const ctx = this.ctx;
    const t = now - this.t0;
    ctx.clearRect(0, 0, this.c.width, this.c.height);
    if (t > TOTAL_MS) { this.active = false; return false; }

    if (this.mode === 'split') return this.drawSplit(ctx, t);

    if (t < CRACK_MS) {
      ctx.drawImage(this.snap, 0, 0);
      const k = t / CRACK_MS;
      const rings = Math.ceil(k * (this.V.length - 1));
      ctx.fillStyle = '#fff';
      for (let i = 1; i <= rings; i++) {
        for (let j = 0; j < this.N; j++) {
          const a = this.V[i - 1][j], b = this.V[i][j];
          pixLine(ctx, a, b);
          if (i < rings || k > 0.6) pixLine(ctx, this.V[i][j], this.V[i][(j + 1) % this.N]);
        }
      }
      if (t < 90) { ctx.globalAlpha = 1 - t / 90; ctx.fillRect(0, 0, this.c.width, this.c.height); ctx.globalAlpha = 1; }
      return true;
    }

    const fade = t > TOTAL_MS - 300 ? (TOTAL_MS - t) / 300 : 1;
    for (const s of this.shards) {
      const dt = Math.max(0, t - s.delay) / 1000;
      const ox = s.vx * dt;
      const oy = s.vy * dt + 0.5 * this.g * dt * dt;
      if (s.c[1] + oy - 200 > this.c.height) continue;
      const r = s.vr * dt;
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.translate(s.c[0] + ox, s.c[1] + oy);
      ctx.rotate(r);
      ctx.translate(-s.c[0], -s.c[1]);
      ctx.beginPath();
      s.poly.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])));
      ctx.closePath();
      ctx.save();
      ctx.clip();
      ctx.drawImage(this.snap, 0, 0);
      ctx.restore();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    }
    return true;
  }
}

Shatter.prototype.drawSplit = function drawSplit(ctx, t) {
  const W = this.c.width, Hh = this.c.height;
  if (t < SPLIT_CRACK_MS) {
    ctx.drawImage(this.snap, 0, 0);
    const k = t / SPLIT_CRACK_MS;
    ctx.fillStyle = '#fff';
    // the seam runs out from the hits in both directions, branches appear after
    const main = this.lines[0];
    const reach = k * Hh;
    for (let i = 1; i < main.length; i++) {
      const a = main[i - 1], b = main[i];
      const dmin = Math.min(...this.hits.map((p) => Math.abs((a[1] + b[1]) / 2 - p[1])));
      if (dmin <= reach) { pixLine(ctx, a, b); pixLine(ctx, [a[0] + 1, a[1]], [b[0] + 1, b[1]]); }
    }
    if (k > 0.5) for (let j = 1; j < this.lines.length; j++) for (let i = 1; i < this.lines[j].length; i++) pixLine(ctx, this.lines[j][i - 1], this.lines[j][i]);
    if (t < 110) { ctx.globalAlpha = 1 - t / 110; ctx.fillRect(0, 0, W, Hh); ctx.globalAlpha = 1; }
    return true;
  }
  // darkness behind the broken screen, lifting at the end to the live video
  const fade = t > TOTAL_MS - 450 ? (TOTAL_MS - t) / 450 : 1;
  ctx.globalAlpha = fade;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, Hh);
  for (const s of this.shards) {
    const dt = Math.max(0, t - s.delay) / 1000;
    const ox = s.vx * dt;
    const oy = s.vy * dt + 0.5 * this.g * dt * dt;
    if (s.c[1] + oy - Hh * 0.6 > Hh) continue;
    ctx.save();
    ctx.translate(s.c[0] + ox, s.c[1] + oy);
    ctx.rotate(s.vr * dt);
    ctx.translate(-s.c[0], -s.c[1]);
    ctx.beginPath();
    s.poly.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])));
    ctx.closePath();
    ctx.save();
    ctx.clip();
    ctx.drawImage(this.snap, 0, 0);
    ctx.restore();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }
  ctx.globalAlpha = 1;
  return true;
};

function pixLine(ctx, a, b) {
  let x0 = Math.round(a[0]), y0 = Math.round(a[1]);
  const x1 = Math.round(b[0]), y1 = Math.round(b[1]);
  const dx = Math.abs(x1 - x0), sx = x0 < x1 ? 1 : -1, dy = -Math.abs(y1 - y0), sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (let g = 0; g < 8000; g++) {
    ctx.fillRect(x0, y0, 1, 1);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x0 += sx; }
    if (e2 <= dx) { err += dx; y0 += sy; }
  }
}

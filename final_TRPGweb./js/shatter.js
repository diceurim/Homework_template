// Full-screen glass shatter on its own canvas (half CSS resolution, nearest-neighbour).
// It freezes a snapshot of video + fx, cracks it from the impact point, then lets shards fall,
// revealing the live video underneath. Total ≈ 2.3 s.

const CRACK_MS = 320;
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

  // p: impact point in CSS px. map: coverMap. fx: the pixel fx canvas (optional), fxPixel: its CSS px per px.
  start(p, now, video, map, fx, fxPixel = 1) {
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

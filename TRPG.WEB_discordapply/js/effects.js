import { CFG } from './config.js';
import {
  FG, BG, add, sub, mul, len, norm, lerp2, avg, ease,
  line, stroke, ring, smooth, jag, spark, fillPoly, fillCircle, bitmap,
} from './pixel.js';
import { Die3D, drawDie3D, showFace } from './dice3d.js';

// All effects draw on the fx canvas in pixel units. `w` (world) gives:
//   now, cw, ch, P, tracks(Map), pt(track,i) → [x,y] px, palm(track) → px, archer, warp
// draw() returns false when the effect is finished. Hand-anchored effects carry `ids`
// and are removed the moment their hand is lost.

export const fistCenter = (w, t) => avg([0, 5, 9, 13, 17].map((i) => w.pt(t, i)));
const knuckles = (w, t) => avg([5, 9, 13, 17].map((i) => w.pt(t, i)));

function blinkOut(age, total) {
  return age > total - 400 && Math.floor(age / 70) % 2 === 1;
}

// ---------------- WARRIOR ----------------
export class Sword {
  constructor(id, now) {
    this.job = 'warrior';
    this.id = id;
    this.ids = [id];
    this.t0 = now;
    this.swingT = -1e9;
    this.sweep = 2.3;
    this.dirS = null;
    this.len = 3.2;         // weapon length, palm units
  }

  swing(now, sx, w) {
    if (now - this.swingT < CFG.swingMs) return;
    this.swingT = now;
    const t = w.tracks.get(this.id);
    let side = Math.sign(sx);
    if (Math.abs(sx) < 1.5 && t) side = fistCenter(w, t)[0] > w.cw / 2 ? -1 : 1; // toward centre
    this.sweep = 2.3 * (side || 1);
  }

  draw(ctx, w) {
    const t = w.tracks.get(this.id);
    if (!t) return false;
    const age = w.now - this.t0;
    if (age > CFG.maxFxMs) return false;
    if (blinkOut(age, CFG.maxFxMs)) return true;

    const palm = w.palm(t);
    const base = knuckles(w, t);
    const dir = norm(sub(base, w.pt(t, 0)));
    this.dirS = this.dirS ? norm(lerp2(this.dirS, dir, 0.35)) : dir;
    const a = Math.atan2(this.dirS[1], this.dirS[0]);

    const s = (w.now - this.swingT) / CFG.swingMs;
    let off = 0;
    if (s >= 0 && s < 1) off = ease(s) * this.sweep;
    else if (s >= 1 && s < 1.6) off = this.sweep * (1 - ease((s - 1) / 0.6));
    const ang = a + off;
    const d = [Math.cos(ang), Math.sin(ang)];
    const n = [-d[1], d[0]];
    const L = palm * this.len * ease(Math.min(1, age / 200));
    const guard = add(base, mul(d, palm * 0.25));
    const tip = add(guard, mul(d, L));
    const bw = Math.max(2, Math.round(palm * 0.14));

    // swing trail: arcs from the start angle to the current angle
    if (s >= 0 && s < 1.25) {
      const fade = s < 1 ? 1 : 1 - (s - 1) / 0.25;
      const curOff = s < 1 ? off : this.sweep;
      for (const [rr, al] of [[1.0, 1], [0.78, 0.6], [0.56, 0.35]]) {
        const pts = [];
        for (let k = 0; k <= 14; k++) {
          const aa = a + curOff * (k / 14);
          pts.push(add(guard, mul([Math.cos(aa), Math.sin(aa)], L * rr)));
        }
        ctx.globalAlpha = al * fade;
        stroke(ctx, smooth(pts, 3), rr === 1 ? 2 : 1);
      }
      ctx.globalAlpha = 1;
    }
    // slash streak across the screen
    if (s > 0.15 && s < 0.8) {
      const mid = a + this.sweep * 0.5;
      const tan = [-Math.sin(mid), Math.cos(mid)];
      const diag = Math.hypot(w.cw, w.ch);
      const c = add(guard, mul([Math.cos(mid), Math.sin(mid)], L * 0.8));
      ctx.globalAlpha = 1 - Math.abs(s - 0.45) / 0.35;
      stroke(ctx, [sub(c, mul(tan, diag)), add(c, mul(tan, diag))], 2);
      ctx.globalAlpha = 1;
    }

    this.drawWeapon(ctx, { base, guard, tip, d, n, palm, bw, L, w });

    // spawn sparkle
    if (age < 400) {
      for (let k = 0; k < 4; k++) {
        const p = add(lerp2(guard, tip, Math.random()), mul(n, (Math.random() - 0.5) * palm));
        spark(ctx, p[0], p[1]);
      }
    }
    return true;
  }

  // grip, guard, blade
  drawWeapon(ctx, { base, guard, tip, d, n, palm, bw }) {
    stroke(ctx, [sub(base, mul(d, palm * 0.7)), guard], Math.max(2, bw - 1));
    stroke(ctx, [add(guard, mul(n, palm * 0.7)), sub(guard, mul(n, palm * 0.7))], bw);
    stroke(ctx, [guard, sub(tip, mul(d, bw))], bw + 1);
    stroke(ctx, [sub(tip, mul(d, bw * 1.5)), tip], Math.max(1, bw - 1));
    ctx.fillStyle = BG;
    line(ctx, ...add(guard, mul(d, 2)), ...sub(tip, mul(d, palm * 0.4)), 1); // fuller (groove)
  }
}

// ---------------- BARBARIAN ----------------
// An axe in each fist. The haft runs back through the fist past the wrist, so when the fists are
// crossed (X) the two hafts cross too. The bearded head sits on the outer side.
export class Axe extends Sword {
  constructor(id, now) {
    super(id, now);
    this.job = 'barbarian';
    this.len = 2.6;
    this.last = null;      // last drawn geometry (used when the axes are thrown)
  }
  drawWeapon(ctx, o) {
    const { base, tip, d, n, palm, bw, w } = o;
    this.last = { base, tip, d, palm, bw };
    drawAxe(ctx, base, tip, d, n, palm, bw, o.outward ?? (Math.sign(base[0] - w.cw / 2) || 1));
  }
}

// draws one axe: haft from behind `base` to past `tip`, head near `tip` on the `outward` side
export function drawAxe(ctx, base, tip, d, n, palm, bw, outward) {
  {
    const nn = mul(n, Math.sign(n[0] * outward) || 1);
    const hw = Math.max(2, bw);
    stroke(ctx, [sub(base, mul(d, palm * 2.0)), add(tip, mul(d, palm * 0.15))], hw);   // haft
    const H = palm * 0.95;
    const P = (u, v) => add(add(tip, mul(d, u)), mul(nn, v));
    const head = [P(-0.95 * H, 0.15 * H), P(-1.45 * H, 1.0 * H), P(-1.05 * H, 1.32 * H), P(-0.45 * H, 1.45 * H),
      P(0.05 * H, 1.32 * H), P(0.3 * H, 1.0 * H), P(-0.1 * H, 0.15 * H)];
    const spike = [P(-0.75 * H, 0), P(-0.45 * H, -0.55 * H), P(-0.2 * H, 0)];
    for (const poly of [head, spike]) {
      ctx.fillStyle = BG;
      for (let i = 0; i < poly.length; i++) line(ctx, ...poly[i], ...poly[(i + 1) % poly.length], 3);
      fillPoly(ctx, poly);
    }
    ctx.fillStyle = FG;
    fillPoly(ctx, head);
    fillPoly(ctx, spike);
    // bevel line along the cutting edge + a rivet
    ctx.fillStyle = BG;
    line(ctx, ...P(-1.15 * H, 1.0 * H), ...P(0.05 * H, 1.0 * H), 1);
    ctx.fillRect(Math.round(P(-0.55 * H, 0.35 * H)[0]), Math.round(P(-0.55 * H, 0.35 * H)[1]), 2, 2);
  }
}

// Both axes leave the fists, spin toward the screen (growing), and bite into the glass at `hits`.
// On impact the stuck axes are drawn into this frame, then onImpact() splits the screen in half.
export class AxeThrow {
  constructor(axes, hits, now, onImpact) {
    this.job = 'barbarian';
    this.axes = axes;      // [{ c, ang, palm, bw, outward }]
    this.hits = hits;      // fx px
    this.t0 = now;
    this.dur = 420;
    this.onImpact = onImpact;
  }
  draw(ctx, w) {
    const k = Math.min(1, (w.now - this.t0) / this.dur);
    const e = k * k;
    this.axes.forEach((a, i) => {
      const to = this.hits[i];
      const c = lerp2(a.c, to, e);
      // spin while flying, end blade-first (head buried, haft sticking out and up)
      const endAng = Math.atan2(-1, a.outward * 0.55);
      const ang = k < 1 ? a.ang + k * Math.PI * 4 * a.outward : endAng;
      const s = 1 + e * 0.5;
      const d = [Math.cos(ang), Math.sin(ang)];
      const n = [-d[1], d[0]];
      const L = a.palm * 2.6 * s;
      const tip = k < 1 ? add(c, mul(d, L * 0.5)) : add(to, mul(d, a.palm * 0.4 * s));
      const base = sub(tip, mul(d, L));
      drawAxe(ctx, base, tip, d, n, a.palm * s, Math.max(2, Math.round(a.bw * s)), a.outward);
    });
    if (k >= 1) {
      if (this.onImpact) { this.onImpact(this.hits); this.onImpact = null; }
      return false;
    }
    return true;
  }
}

// ---------------- ARCHER ----------------
export function drawArrow(ctx, tip, d, L) {
  const n = [-d[1], d[0]];
  const tail = sub(tip, mul(d, L));
  const hb = sub(tip, mul(d, Math.max(3, L * 0.16)));
  stroke(ctx, [tail, tip], 1);
  stroke(ctx, [add(hb, mul(n, L * 0.1)), tip, sub(hb, mul(n, L * 0.1))], 1);
  const f1 = add(tail, mul(d, L * 0.12));
  stroke(ctx, [add(tail, mul(n, L * 0.08)), f1], 1);
  stroke(ctx, [sub(tail, mul(n, L * 0.08)), f1], 1);
}

// front / back fists + aim, from engine state
export function archerGeom(w) {
  const A = w.archer;
  if (!A || (A.phase !== 'ready' && A.phase !== 'drawn')) return null;
  let front, back;
  if (A.phase === 'drawn') {
    front = w.tracks.get(A.frontId);
    back = w.tracks.get(A.backId);
  } else {
    const ts = [...w.tracks.values()];
    if (ts.length !== 2) return null;
    [front, back] = ts[0].palmImg >= ts[1].palmImg ? ts : [ts[1], ts[0]];
  }
  if (!front || !back) return null;
  const f = fistCenter(w, front);
  const b = fistCenter(w, back);
  let aim = sub(f, b);
  aim = len(aim) < 1 ? [1, 0] : norm(aim);
  return { f, b, aim, palm: w.palm(front), A };
}

export function drawArcher(ctx, w) {
  const G = archerGeom(w);
  if (!G) return false;
  if (G.A.phase === 'ready' && w.barbOn) return false;   // axes are out: the bow appears only once a fist is drawn
  const { f, b, aim, palm, A } = G;
  const n = [-aim[1], aim[0]];
  const R = palm * 1.6;
  const bow = [];
  for (let u = -1; u <= 1.0001; u += 0.1) bow.push(add(add(f, mul(n, u * R)), mul(aim, (1 - u * u) * R * 0.35)));
  stroke(ctx, smooth(bow, 2), 2);
  const tipA = bow[0], tipB = bow[bow.length - 1];
  const drawn = A.phase === 'drawn';
  const nock = drawn ? b : sub(f, mul(aim, R * 0.1));
  stroke(ctx, [tipA, nock, tipB], 1);
  const arrowTip = add(f, mul(aim, R * 0.55));
  drawArrow(ctx, arrowTip, aim, len(sub(arrowTip, nock)));

  if (drawn) {
    const k = Math.min(1, (w.now - A.drawAt) / CFG.minDrawMs);
    const full = k >= 1;
    const seg = 8, sz = 3, gap = 1;
    const x0 = Math.round(f[0] - (seg * (sz + gap)) / 2);
    const y0 = Math.round(f[1] - R - 8);
    const lit = Math.round(k * seg);
    const blink = full && Math.floor(w.now / 120) % 2 === 0;
    for (let i = 0; i < seg; i++) {
      const x = x0 + i * (sz + gap);
      ctx.fillStyle = BG; ctx.fillRect(x - 1, y0 - 1, sz + 2, sz + 2);
      if (i < lit && !blink) { ctx.fillStyle = FG; ctx.fillRect(x, y0, sz, sz); }
      else if (i >= lit) { ctx.fillStyle = FG; ctx.fillRect(x, y0, sz, 1); ctx.fillRect(x, y0 + sz - 1, sz, 1); }
    }
  }
  return true;
}

export class ArrowShot {
  constructor(start, aim, palm, now, onImpact) {
    this.job = 'archer';
    this.s = start;
    this.aim = aim;
    this.palm = palm;
    this.t0 = now;
    this.dur = 260;
    this.onImpact = onImpact;
    this.target = null;
  }
  draw(ctx, w) {
    if (!this.target) {
      const diag = Math.hypot(w.cw, w.ch);
      const p = add(this.s, mul(this.aim, diag * 0.32));
      this.target = [
        Math.max(w.cw * 0.12, Math.min(w.cw * 0.88, p[0])),
        Math.max(w.ch * 0.12, Math.min(w.ch * 0.8, p[1])),
      ];
    }
    const k = (w.now - this.t0) / this.dur;
    if (k >= 1) {
      if (this.onImpact) { this.onImpact(this.target); this.onImpact = null; }
      return false;
    }
    const e = k * k;
    const p = lerp2(this.s, this.target, e);
    const L = this.palm * 2.6 * (1 - 0.6 * e);   // shrinks: flying into the screen
    const n = [-this.aim[1], this.aim[0]];
    for (const o of [-1, 1]) {
      const q = add(p, mul(n, o * L * 0.25));
      ctx.globalAlpha = 0.6;
      stroke(ctx, [sub(q, mul(this.aim, L * 1.6)), sub(q, mul(this.aim, L * 0.8))], 1, false);
      ctx.globalAlpha = 1;
    }
    drawArrow(ctx, p, this.aim, L);
    return true;
  }
}

// ---------------- WIZARD ----------------
export class Charge {
  constructor(id, now) {
    this.job = 'wizard';
    this.id = id;
    this.ids = [id];
    this.t0 = now;
    this.trail = [];
  }
  draw(ctx, w) {
    const t = w.tracks.get(this.id);
    if (!t) return false;
    const age = w.now - this.t0;
    if (age > CFG.maxFxMs) return false;
    if (blinkOut(age, CFG.maxFxMs)) return true;
    const tip = w.pt(t, 8), th = w.pt(t, 4), palm = w.palm(t);

    // fingertip trail (continuous, smoothed); new hand = new effect = fresh trail
    this.trail.push([tip[0], tip[1], w.now]);
    while (this.trail.length && w.now - this.trail[0][2] > 220) this.trail.shift();
    if (this.trail.length > 2) {
      ctx.globalAlpha = 0.7;
      stroke(ctx, smooth(this.trail.map((p) => [p[0], p[1]]), 3), 1);
      ctx.globalAlpha = 1;
    }
    for (let k = 0; k < 6; k++) {
      const an = w.now / 170 + (k * Math.PI) / 3;
      const r = palm * (0.38 + 0.08 * Math.sin(w.now / 90 + k));
      spark(ctx, tip[0] + Math.cos(an) * r, tip[1] + Math.sin(an) * r);
    }
    if (Math.random() < 0.6) stroke(ctx, jag(tip, th, 3, palm * 0.18), 1);
    const s = Math.floor(w.now / 90) % 2 ? 2 : 4;
    stroke(ctx, [[tip[0] - s, tip[1]], [tip[0] + s, tip[1]]], 1);
    stroke(ctx, [[tip[0], tip[1] - s], [tip[0], tip[1] + s]], 1);
    return true;
  }
}

function edgePoint(p, u, w) {
  let tt = Infinity;
  if (u[0] > 1e-6) tt = Math.min(tt, (w.cw - p[0]) / u[0]);
  if (u[0] < -1e-6) tt = Math.min(tt, -p[0] / u[0]);
  if (u[1] > 1e-6) tt = Math.min(tt, (w.ch - p[1]) / u[1]);
  if (u[1] < -1e-6) tt = Math.min(tt, -p[1] / u[1]);
  if (!isFinite(tt) || tt < 0) tt = 0;
  return add(p, mul(u, tt));
}
const rot = (u, a) => [u[0] * Math.cos(a) - u[1] * Math.sin(a), u[0] * Math.sin(a) + u[1] * Math.cos(a)];

export class Lightning {
  constructor(id, now) {
    this.job = 'wizard';
    this.id = id;
    this.ids = [id];
    this.t0 = now;
    this.dur = 1100;
    this.next = 0;
    this.bolts = [];
    this.burst = false;
  }
  regen(w, tip, d, palm) {
    const l = len(d) / palm;
    this.burst = l < 0.45;               // index aimed at the camera → radial burst
    const targets = [];
    if (!this.burst) {
      const u = norm(d);
      targets.push([edgePoint(tip, u, w), 3]);
      targets.push([lerp2(tip, edgePoint(tip, rot(u, 0.35), w), 0.7), 1]);
      targets.push([lerp2(tip, edgePoint(tip, rot(u, -0.4), w), 0.6), 1]);
    } else {
      const off = Math.random() * Math.PI;
      for (let k = 0; k < 6; k++) {
        const an = off + (k * Math.PI) / 3 + (Math.random() - 0.5) * 0.5;
        targets.push([edgePoint(tip, [Math.cos(an), Math.sin(an)], w), 2]);
      }
    }
    this.bolts = [];
    for (const [tg, s] of targets) {
      const D = len(sub(tg, tip));
      const pts = jag(tip, tg, 6, D * 0.12);
      this.bolts.push({ pts, s });
      if (s >= 2) {
        const from = pts[Math.floor(pts.length * (0.3 + Math.random() * 0.4))];
        const bd = rot(norm(sub(tg, tip)), (Math.random() < 0.5 ? -1 : 1) * (0.5 + Math.random() * 0.4));
        this.bolts.push({ pts: jag(from, add(from, mul(bd, D * 0.3)), 4, D * 0.05), s: 1 });
      }
    }
  }
  draw(ctx, w) {
    const t = w.tracks.get(this.id);
    if (!t) return false;
    const age = w.now - this.t0;
    if (age > this.dur) return false;
    const tip = w.pt(t, 8), palm = w.palm(t);
    const d = sub(tip, w.pt(t, 6));
    if (w.now >= this.next) { this.next = w.now + 55; this.regen(w, tip, d, palm); }

    if (age < 140) {
      ctx.globalAlpha = 0.55 * (1 - age / 140);
      ctx.fillStyle = FG;
      ctx.fillRect(0, 0, w.cw, w.ch);
      ctx.globalAlpha = 1;
    }
    const fade = age > this.dur - 250 ? Math.floor(age / 50) % 2 : 0;
    if (!fade) for (const b of this.bolts) stroke(ctx, b.pts, b.s);
    if (this.burst) {
      const r = ease(age / this.dur) * Math.hypot(w.cw, w.ch) * 0.6;
      ring(ctx, tip[0], tip[1], r, 2);
    }
    spark(ctx, tip[0] - 2, tip[1] - 2, 4);
    return true;
  }
}

// ---------------- MONK ----------------
export class MonkFx {
  constructor(ids, now) {
    this.job = 'monk';
    this.ids = ids;
    this.t0 = now;
    this.rings = [];
    this.nextRing = 0;
  }
  draw(ctx, w) {
    const ts = this.ids.map((id) => w.tracks.get(id));
    if (ts.some((t) => !t)) return false;
    const age = w.now - this.t0;
    if (age > CFG.maxFxMs) return false;
    const c = avg(ts.flatMap((t) => [w.pt(t, 8), w.pt(t, 12), w.pt(t, 0)]));

    if (w.now >= this.nextRing && age < CFG.maxFxMs - 900) { this.rings.push(w.now); this.nextRing = w.now + 260; }
    this.rings = this.rings.filter((r) => w.now - r < 1400);
    const diag = Math.hypot(w.cw, w.ch);
    const shake = Math.sin(w.now / 25) * 1.5;
    for (const r of this.rings) {
      const k = (w.now - r) / 1400;
      ctx.globalAlpha = 1 - k;
      ring(ctx, c[0] + shake, c[1], ease(k) * diag * 0.7, k < 0.3 ? 2 : 1);
    }
    ctx.globalAlpha = 1;
    const pulse = 3 + Math.round((Math.sin(w.now / 80) + 1) * 2);
    ring(ctx, c[0], c[1], pulse, 1);

    const amp = Math.min(1, age / 500) * Math.min(1, (CFG.maxFxMs - age) / 400);
    w.warp.want(amp, [c[0] * w.P, c[1] * w.P]);
    return true;
  }
}

// ---------------- SORCERER ----------------
const FIRE = ['#6b1200', '#e8390e', '#ff8a1c', '#ffd23f', '#fffbe6'];   // outer → core
const palmCenter = (w, t) => avg([0, 5, 9, 13, 17].map((i) => w.pt(t, i)));

export function drawFireball(ctx, c, r, now, wobble = 1) {
  if (r < 1) return;
  const j = () => (Math.random() - 0.5) * wobble;
  // flame tongues licking upward
  ctx.fillStyle = FIRE[1];
  const n = Math.max(5, Math.round(r * 0.9));
  for (let k = 0; k < n; k++) {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.4;
    const rr = r * (0.85 + Math.random() * 0.55);
    fillCircle(ctx, c[0] + Math.cos(a) * rr, c[1] + Math.sin(a) * rr - Math.random() * r * 0.25, Math.max(1, r * 0.18));
  }
  ctx.fillStyle = BG;
  fillCircle(ctx, c[0], c[1], r + 1);
  const pulse = 1 + Math.sin(now / 70) * 0.04;
  [1, 0.8, 0.58, 0.34].forEach((k, i) => {
    ctx.fillStyle = FIRE[i + 1];
    fillCircle(ctx, c[0] + j(), c[1] + j(), r * k * pulse);
  });
  ctx.fillStyle = FIRE[4];
  fillCircle(ctx, c[0], c[1] - r * 0.08, r * 0.16);
}

export class SorcererFx {
  constructor(ids, now) {
    this.job = 'sorcerer';
    this.ids = ids;
    this.t0 = now;
    this.readyAt = null;
    this.motes = [];
  }
  ready(now) { this.readyAt = now; }
  center(w) {
    const ts = this.ids.map((id) => w.tracks.get(id));
    if (ts.some((t) => !t)) return null;
    return { c: avg(ts.map((t) => palmCenter(w, t))), palm: (w.palm(ts[0]) + w.palm(ts[1])) / 2 };
  }
  draw(ctx, w) {
    const g = this.center(w);
    if (!g) return false;
    const age = w.now - this.t0;
    if (age > CFG.maxFxMs) return false;
    const { c, palm } = g;
    const k = Math.min(1, age / CFG.cupChargeMs);
    const full = this.readyAt !== null;

    // embers spiral in from around the hands
    if (!full || Math.random() < 0.4) {
      for (let i = 0; i < 3; i++) this.motes.push({ a: Math.random() * Math.PI * 2, r: palm * (1.6 + Math.random() * 1.2), v: 0.004 + Math.random() * 0.004, t: w.now });
    }
    const R = palm * (0.18 + 0.5 * ease(k));
    this.motes = this.motes.filter((m) => m.r > R * 0.6);
    for (const m of this.motes) {
      m.r -= palm * 0.06;
      m.a += 0.12;
      ctx.fillStyle = FIRE[2 + (m.r < palm ? 1 : 0)];
      const x = Math.round(c[0] + Math.cos(m.a) * m.r), y = Math.round(c[1] + Math.sin(m.a) * m.r);
      ctx.fillRect(x, y, 2, 2);
    }
    drawFireball(ctx, c, R, w.now, full ? 2 : 1);

    // charge meter (10 cells) under the ball
    const seg = 10, sz = 3, gap = 1;
    const x0 = Math.round(c[0] - (seg * (sz + gap)) / 2), y0 = Math.round(c[1] + palm * 1.9);
    const lit = Math.round(k * seg);
    const blink = full && Math.floor(w.now / 110) % 2 === 0;
    for (let i = 0; i < seg; i++) {
      const x = x0 + i * (sz + gap);
      ctx.fillStyle = BG; ctx.fillRect(x - 1, y0 - 1, sz + 2, sz + 2);
      ctx.fillStyle = i < lit ? (blink ? FG : FIRE[2]) : FG;
      if (i < lit) ctx.fillRect(x, y0, sz, sz);
      else { ctx.fillRect(x, y0, sz, 1); ctx.fillRect(x, y0 + sz - 1, sz, 1); }
    }
    if (full) {
      const rr = R * (1.3 + ((w.now - this.readyAt) % 500) / 500 * 0.9);
      ring(ctx, c[0], c[1], rr, 1);
    }
    return true;
  }
}

// The finished fireball flies at the viewer, filling the screen, then the image melts (warp layer).
export class FireballShot {
  constructor(c, palm, now, onImpact) {
    this.job = 'sorcerer';
    this.c = c;
    this.r0 = palm * 0.7;
    this.t0 = now;
    this.dur = 420;
    this.onImpact = onImpact;
  }
  draw(ctx, w) {
    const k = (w.now - this.t0) / this.dur;
    if (k >= 1) {
      if (this.onImpact) { this.onImpact(this.c); this.onImpact = null; }
      return false;
    }
    const e = k * k * k;
    const c = lerp2(this.c, [w.cw / 2, w.ch / 2], e * 0.5);
    const r = this.r0 + (Math.hypot(w.cw, w.ch) * 0.75 - this.r0) * e;
    drawFireball(ctx, c, r, w.now, 2 + r * 0.05);
    return true;
  }
}

// keeps the SORCERER role "live" in the bar while the warp layer melts the screen (no drawing)
export class MeltFx {
  constructor(c, now) {
    this.job = 'sorcerer';
    this.t0 = now;
    this.dur = 3400;
  }
  draw(ctx, w) { return w.now - this.t0 <= this.dur; }
}

// ---------------- CLERIC ----------------
// A big pixel hand (palm down, fingers to the side) comes down onto the top of the head and pats it.
const PAT_HAND = [
  '..........#########...',
  '.......############...',
  '..##################..',
  '.####################.',
  '.###########ooooooo##.',
  '.####################.',
  '.###########oooooooo#.',
  '.####################.',
  '..##########ooooooo#..',
  '...################...',
  '.....##########.......',
];
const PLUS = ['.#.', '###', '.#.'];
const HEAL = '#7dffa0';

export class HealFx {
  constructor(now, head) {
    this.job = 'cleric';
    this.t0 = now;
    this.dur = 3400;
    this.head = head;        // () => { x, y, w } in fx px (top of head + head width)
    this.h = null;
    this.plus = [];
  }
  draw(ctx, w) {
    const age = w.now - this.t0;
    if (age > this.dur) return false;
    const hd = this.head();
    this.h = this.h ? { x: this.h.x + (hd.x - this.h.x) * 0.3, y: this.h.y + (hd.y - this.h.y) * 0.3, w: this.h.w + (hd.w - this.h.w) * 0.2 } : hd;
    const { x, y } = this.h;
    const hw = Math.max(12, this.h.w);
    const cell = Math.max(1, hw / 18);

    // descend (0–500), pat ×3 (500–2500), rise away (2500–3100)
    let dy;
    if (age < 500) dy = -(1 - ease(age / 500)) * w.ch * 0.6;
    else if (age < 2500) dy = -Math.abs(Math.sin(((age - 500) / 2000) * Math.PI * 3)) * hw * 0.35;
    else dy = -ease((age - 2500) / 600) * w.ch * 0.6;
    const sway = age >= 500 && age < 2500 ? Math.sin(((age - 500) / 2000) * Math.PI * 6) * hw * 0.04 : 0;
    const tilt = age >= 500 && age < 2500 ? Math.sin(((age - 500) / 2000) * Math.PI * 6) * 0.08 : 0;
    const handC = [x + sway, y - PAT_HAND.length * cell * 0.5 + dy + cell];

    // halo + rising plus signs while patting
    if (age > 450 && age < 2900) {
      const pulse = 0.5 + 0.5 * Math.sin(age / 120);
      ctx.globalAlpha = 0.35 + 0.35 * pulse;
      ctx.fillStyle = HEAL;
      for (let a = 0; a < Math.PI * 2; a += 0.08) {
        ctx.fillRect(Math.round(x + Math.cos(a) * hw * 0.62), Math.round(y + hw * 0.55 + Math.sin(a) * hw * 0.8), 2, 2);
      }
      ctx.globalAlpha = 1;
      if (Math.random() < 0.35) this.plus.push({ x: x + (Math.random() - 0.5) * hw * 1.4, y: y + hw * (0.3 + Math.random()), t: w.now });
    }
    this.plus = this.plus.filter((p) => w.now - p.t < 1100);
    for (const p of this.plus) {
      const k = (w.now - p.t) / 1100;
      if (k > 0.8 && Math.floor(w.now / 60) % 2) continue;
      const py = p.y - k * hw * 0.9;
      const s = Math.max(1, Math.round(cell * 0.9));
      bitmap(ctx, PLUS, [p.x, py], s);
      ctx.fillStyle = HEAL;
      ctx.fillRect(Math.round(p.x - s / 2), Math.round(py - s * 1.5), s, s * 3);
      ctx.fillRect(Math.round(p.x - s * 1.5), Math.round(py - s / 2), s * 3, s);
    }
    bitmap(ctx, PAT_HAND, handC, cell, tilt, x > w.cw / 2);
    return true;
  }
}

// ---------------- ROGUE ----------------
// small dagger pointing along d, tip at `tip`, total length L
export function drawDagger(ctx, tip, d, L, s = 1) {
  const n = [-d[1], d[0]];
  const guard = sub(tip, mul(d, L * 0.6));
  const pommel = sub(tip, mul(d, L));
  stroke(ctx, [guard, sub(tip, mul(d, 1))], s + 1);
  stroke(ctx, [add(guard, mul(n, L * 0.18)), sub(guard, mul(n, L * 0.18))], s);
  stroke(ctx, [guard, pommel], s);
  spark(ctx, pommel[0] - 1, pommel[1] - 1, 2);
}

export class RogueFx {
  constructor(id, now) {
    this.job = 'rogue';
    this.id = id;
    this.ids = [id];
    this.t0 = now;
    this.last = now;
    this.reload = 0;
  }
  thrown(now) { this.last = now; this.reload = now + 160; }
  // where the held dagger floats: above the thumb tip
  spot(w) {
    const t = w.tracks.get(this.id);
    if (!t) return null;
    const palm = w.palm(t);
    const th = w.pt(t, 4);
    return { p: [th[0], th[1] - palm * 0.55], palm };
  }
  draw(ctx, w) {
    const g = this.spot(w);
    if (!g) return false;
    const idle = w.now - this.last;
    if (idle > CFG.maxFxMs) return false;
    if (blinkOut(idle, CFG.maxFxMs)) return true;
    if (w.now < this.reload) return true;
    const { p, palm } = g;
    const bob = Math.sin(w.now / 160) * palm * 0.06;
    const L = palm * 0.95 * ease(Math.min(1, (w.now - Math.max(this.t0, this.reload)) / 150));
    drawDagger(ctx, [p[0], p[1] - L * 0.5 + bob], [0, -1], L);
    if (Math.floor(w.now / 300) % 4 === 0) spark(ctx, p[0] + palm * 0.15, p[1] - L * 0.6 + bob);
    return true;
  }
}

// A thrown dagger: flies toward the screen (grows), then sticks into it with a small crack.
export class ThrownDagger {
  constructor(from, dir, palm, now, w, delay = 0) {
    this.job = 'rogue';
    this.from = from;
    this.t0 = now + delay;
    this.fly = 200;
    this.stay = 2600;
    this.palm = palm;
    const diag = Math.hypot(w.cw, w.ch);
    const u = norm(dir);
    const spread = (Math.random() - 0.5) * 1.1;
    const uu = [u[0] * Math.cos(spread) - u[1] * Math.sin(spread), u[0] * Math.sin(spread) + u[1] * Math.cos(spread)];
    const p = add(from, mul(uu, diag * (0.16 + Math.random() * 0.16)));
    this.to = [Math.max(w.cw * 0.06, Math.min(w.cw * 0.94, p[0])), Math.max(w.ch * 0.06, Math.min(w.ch * 0.78, p[1]))];
    this.d = norm(sub(this.to, from));
    if (len(sub(this.to, from)) < 2) this.d = [0, -1];
    this.brk = null;      // local glass break, made at impact
  }
  draw(ctx, w) {
    const age = w.now - this.t0;
    if (age < 0) return true;
    if (age > this.fly + this.stay) return false;
    const L0 = this.palm * 0.95;
    if (age < this.fly) {
      const k = age / this.fly;
      const p = lerp2(this.from, this.to, ease(k));
      drawDagger(ctx, p, this.d, L0 * (1 + k * 0.7));
      ctx.globalAlpha = 0.5;
      stroke(ctx, [sub(p, mul(this.d, L0 * 2.4)), sub(p, mul(this.d, L0 * 1.7))], 1, false);
      ctx.globalAlpha = 1;
      return true;
    }
    const st = age - this.fly;
    const L = L0 * 1.5;
    // break radius: ~1.3 palm, but never more than 13% of the screen (3 daggers fly per shake)
    if (!this.brk && w.sfx) w.sfx('stick');
    if (!this.brk) this.brk = makeBreak(this.to, Math.min(Math.max(9, this.palm * 1.3), Math.min(w.cw, w.ch) * 0.13), w);
    const fade = st > this.stay - 500 ? (this.stay - st) / 500 : 1;
    drawBreak(ctx, this.brk, st, fade, w);
    if (blinkOut(st, this.stay)) return true;
    // stuck: tip buried in the glass, so only the hilt and a bit of blade show (foreshortened)
    const wob = st < 260 ? Math.sin(st / 18) * 0.25 * (1 - st / 260) : 0;
    const a = Math.atan2(this.d[1], this.d[0]) + wob;
    const dd = [Math.cos(a), Math.sin(a)];
    drawDagger(ctx, this.to, dd, L * 0.85, 2);
    ctx.fillStyle = BG;
    ctx.fillRect(Math.round(this.to[0]) - 1, Math.round(this.to[1]) - 1, 3, 3);
    return true;
  }
}

// Local glass break around a dagger hit (same idea as the RANGER full-screen shatter, but small):
// the screen image inside the radius cracks, the inner pieces fall away leaving a dark hole,
// the outer ring stays cracked. Pieces carry a snapshot of the video taken at impact.
function makeBreak(c, R, w) {
  const N = 7;
  const box = [Math.floor(c[0] - R * 1.4), Math.floor(c[1] - R * 1.4), Math.ceil(R * 2.8), Math.ceil(R * 2.8)];
  const img = w.snap ? w.snap(box) : null;
  const ang = Array.from({ length: N }, (_, j) => (j / N) * Math.PI * 2 + (Math.random() - 0.5) * 0.6);
  const radii = [0, 0.34, 0.7, 1];
  const V = radii.map((r, i) => ang.map((an) => {
    if (i === 0) return c;
    const rr = r * R * (1 + (Math.random() - 0.5) * 0.3);
    const aa = an + (Math.random() - 0.5) * 0.15;
    return [c[0] + Math.cos(aa) * rr, c[1] + Math.sin(aa) * rr];
  }));
  const shards = [];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < N; j++) {
      const j1 = (j + 1) % N;
      const poly = i === 0 ? [c, V[1][j], V[1][j1]] : [V[i][j], V[i][j1], V[i + 1][j1], V[i + 1][j]];
      const m = poly.reduce((acc, q) => [acc[0] + q[0] / poly.length, acc[1] + q[1] / poly.length], [0, 0]);
      const out = norm(sub(m, c));
      // inner two rings break out; on the outer ring only some pieces drop
      const fall = i < 2 || Math.random() < 0.35;
      shards.push({
        poly, m, fall,
        delay: 90 + i * 80 + Math.random() * 90,
        vx: out[0] * (12 + Math.random() * 22), vy: -Math.random() * 18 + out[1] * 8,
        vr: (Math.random() - 0.5) * 6,
      });
    }
  }
  const cracks = [];
  for (let j = 0; j < N; j++) cracks.push(jag(c, V[3][j], 2, R * 0.08));
  for (let i = 1; i <= 3; i++) cracks.push([...V[i], V[i][0]]);
  // a few hairline cracks running past the break
  for (let k = 0; k < 3; k++) {
    const an = Math.random() * Math.PI * 2;
    const p0 = [c[0] + Math.cos(an) * R, c[1] + Math.sin(an) * R];
    cracks.push(jag(p0, [c[0] + Math.cos(an) * R * 1.7, c[1] + Math.sin(an) * R * 1.7], 2, R * 0.1));
  }
  return { c, R, box, img, shards, cracks };
}

function drawBreak(ctx, b, st, fade, w) {
  const G = 420;   // gravity, fx px / s²
  ctx.globalAlpha = fade;
  // the hole left where pieces fell out
  ctx.fillStyle = '#0a0a0a';
  for (const s of b.shards) if (s.fall && st > s.delay) fillPoly(ctx, s.poly);
  // cracks spread fast from the hit, then stay
  const grow = Math.min(1, st / 140);
  for (const cr of b.cracks) {
    const n = Math.max(2, Math.ceil(cr.length * grow));
    stroke(ctx, cr.slice(0, n), 1);
  }
  // falling pieces of the screen image
  for (const s of b.shards) {
    if (!s.fall || st <= s.delay) continue;
    const dt = (st - s.delay) / 1000;
    const ox = s.vx * dt, oy = s.vy * dt + 0.5 * G * dt * dt;
    if (s.m[1] + oy - b.R > w.ch) continue;
    ctx.save();
    ctx.translate(s.m[0] + ox, s.m[1] + oy);
    ctx.rotate(s.vr * dt);
    ctx.translate(-s.m[0], -s.m[1]);
    ctx.beginPath();
    s.poly.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])));
    ctx.closePath();
    if (b.img) {
      ctx.save();
      ctx.clip();
      ctx.drawImage(b.img, b.box[0], b.box[1]);
      ctx.restore();
    } else {
      ctx.fillStyle = '#9a9a9a';
      ctx.fill();
    }
    ctx.strokeStyle = FG;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }
  // impact flash
  if (st < 90) {
    ctx.globalAlpha = fade * (1 - st / 90);
    ctx.fillStyle = FG;
    fillCircle(ctx, b.c[0], b.c[1], b.R * 0.5);
  }
  ctx.globalAlpha = 1;
}

// ---------------- DICE ----------------
// 3D toon die (see dice3d.js): white / grey faces, black pips, black outline.
export class DiceHold {
  constructor(id, now) {
    this.job = 'dice';
    this.id = id;
    this.ids = [id];
    this.t0 = now;
    this.last = now;
    this.n = 0;
    this.joltT = -1e9;
    this.die = new Die3D();
  }
  shake(n, now) { this.n = n; this.joltT = now; this.die.kick(0.7); }
  spot(w) {
    const t = w.tracks.get(this.id);
    if (!t) return null;
    return { c: palmCenter(w, t), palm: w.palm(t) };
  }
  draw(ctx, w) {
    const g = this.spot(w);
    if (!g) return false;
    const age = w.now - this.t0;
    if (age > CFG.maxFxMs) return false;
    const dt = Math.min(100, w.now - this.last);
    this.last = w.now;
    this.die.step(dt);
    const { c, palm } = g;
    const k = ease(Math.min(1, age / 220));
    const size = palm * 0.5 * k;
    const j = w.now - this.joltT < 160 ? palm * 0.08 : palm * 0.015;
    const p = [c[0] + (Math.random() - 0.5) * j, c[1] + (Math.random() - 0.5) * j - (1 - k) * palm];
    drawDie3D(ctx, p, size, this.die.q);
    if (age < 300) for (let i = 0; i < 3; i++) spark(ctx, p[0] + (Math.random() - 0.5) * palm, p[1] + (Math.random() - 0.5) * palm);
    // shake counter above the hand
    const cells = CFG.diceShakes, sz = 4, gap = 2;
    const x0 = Math.round(c[0] - (cells * (sz + gap)) / 2), y0 = Math.round(c[1] - palm * 1.4);
    for (let i = 0; i < cells; i++) {
      const x = x0 + i * (sz + gap);
      ctx.fillStyle = BG; ctx.fillRect(x - 1, y0 - 1, sz + 2, sz + 2);
      ctx.fillStyle = FG;
      if (i < this.n) ctx.fillRect(x, y0, sz, sz);
      else { ctx.fillRect(x, y0, sz, 1); ctx.fillRect(x, y0 + sz - 1, sz, 1); ctx.fillRect(x, y0, 1, sz); ctx.fillRect(x + sz - 1, y0, 1, sz); }
    }
    return true;
  }
}

// thrown die: arcs to the screen centre tumbling, bounces, settles showing `value`
export class DiceRoll {
  constructor(from, palm, value, now, die) {
    this.job = 'dice';
    this.from = from;
    this.palm = palm;
    this.value = value;
    this.t0 = now;
    this.last = now;
    this.fly = 1300;
    this.stay = 2000;
    this.die = die || new Die3D();
    this.die.kick(1.4);
    this.target = showFace(value);
  }
  draw(ctx, w) {
    const age = w.now - this.t0;
    if (age > this.fly + this.stay) return false;
    const dt = Math.min(100, Math.max(0, w.now - this.last));
    this.last = w.now;
    const to = [w.cw / 2, w.ch * 0.42];
    const big = Math.min(w.cw, w.ch) * 0.2;
    if (age < this.fly) {
      const k = age / this.fly;
      const e = ease(k);
      const p = lerp2(this.from, to, e);
      // a big arc, then two small bounces
      const hop = k < 0.6 ? Math.sin((k / 0.6) * Math.PI) * w.ch * 0.25
        : k < 0.85 ? Math.sin(((k - 0.6) / 0.25) * Math.PI) * w.ch * 0.06
          : Math.sin(((k - 0.85) / 0.15) * Math.PI) * w.ch * 0.015;
      const size = this.palm * 0.5 + (big - this.palm * 0.5) * e;
      this.die.step(dt);
      if (k > 0.55) this.die.settle(this.target, Math.min(1, ((k - 0.55) / 0.45) ** 2 + 0.04));
      // ground shadow
      ctx.fillStyle = BG;
      ctx.globalAlpha = 0.35;
      for (let x = -size * 0.6; x <= size * 0.6; x += 1) ctx.fillRect(Math.round(p[0] + x), Math.round(p[1] + size * 0.75), 1, 2);
      ctx.globalAlpha = 1;
      drawDie3D(ctx, [p[0], p[1] - hop], size, this.die.q);
      return true;
    }
    const st = age - this.fly;
    if (blinkOut(st, this.stay)) return true;
    if (st < 500) ring(ctx, to[0], to[1], big * (0.8 + st / 400), 1);
    drawDie3D(ctx, to, big, this.target);
    if (st < 600 && Math.random() < 0.6) spark(ctx, to[0] + (Math.random() - 0.5) * big * 1.8, to[1] + (Math.random() - 0.5) * big * 1.8, 2);
    return true;
  }
}

// ---------------- manager ----------------
export class FX {
  constructor() { this.list = []; }
  add(e) { this.list.push(e); return e; }
  clear() { this.list = []; }
  removeTrack(id) { this.list = this.list.filter((e) => !(e.ids && e.ids.includes(id))); }
  remove(pred) { this.list = this.list.filter((e) => !pred(e)); }
  find(pred) { return this.list.find(pred); }
  // effects may add new effects while drawing (e.g. an impact) → keep those too
  draw(ctx, w) {
    const cur = this.list;
    this.list = [];
    const keep = cur.filter((e) => e.draw(ctx, w) !== false);
    this.list = keep.concat(this.list);
  }
  liveJobs() { return new Set(this.list.map((e) => e.job)); }
}

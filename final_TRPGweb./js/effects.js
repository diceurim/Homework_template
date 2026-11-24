import { CFG } from './config.js';
import {
  FG, BG, add, sub, mul, len, norm, lerp2, avg, ease,
  line, stroke, ring, smooth, jag, spark,
} from './pixel.js';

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
    const L = palm * 3.2 * ease(Math.min(1, age / 200));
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

    // grip, guard, blade
    stroke(ctx, [sub(base, mul(d, palm * 0.7)), guard], Math.max(2, bw - 1));
    stroke(ctx, [add(guard, mul(n, palm * 0.7)), sub(guard, mul(n, palm * 0.7))], bw);
    stroke(ctx, [guard, sub(tip, mul(d, bw))], bw + 1);
    stroke(ctx, [sub(tip, mul(d, bw * 1.5)), tip], Math.max(1, bw - 1));
    ctx.fillStyle = BG;
    line(ctx, ...add(guard, mul(d, 2)), ...sub(tip, mul(d, palm * 0.4)), 1); // fuller (groove)

    // spawn sparkle
    if (age < 400) {
      for (let k = 0; k < 4; k++) {
        const p = add(lerp2(guard, tip, Math.random()), mul(n, (Math.random() - 0.5) * palm));
        spark(ctx, p[0], p[1]);
      }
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

// ---------------- manager ----------------
export class FX {
  constructor() { this.list = []; }
  add(e) { this.list.push(e); return e; }
  clear() { this.list = []; }
  removeTrack(id) { this.list = this.list.filter((e) => !(e.ids && e.ids.includes(id))); }
  remove(pred) { this.list = this.list.filter((e) => !pred(e)); }
  find(pred) { return this.list.find(pred); }
  draw(ctx, w) { this.list = this.list.filter((e) => e.draw(ctx, w) !== false); }
  liveJobs() { return new Set(this.list.map((e) => e.job)); }
}

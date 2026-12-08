// Intro demos: a synthetic hand skeleton (same 21 landmarks + bones as the live tracking) acts out
// each class gesture in a loop, so players see the motion instead of only reading it.
// Everything is drawn in pixel units on a small canvas that CSS scales up (image-rendering: pixelated).
import { HAND_CONNECTIONS } from './skeleton.js';
import { FG, BG, line, circle, stroke, ring, spark, jag, fillCircle } from './pixel.js';
import { drawDie3D, showFace, qAxis, qMul } from './dice3d.js';
import { drawAxe } from './effects.js';
import { fillPoly as fillPolyLocal } from './pixel.js';

const W = 160, H = 96;
const rad = (d) => (d * Math.PI) / 180;

// ---------- hand model (metres; y down, z toward the viewer) ----------
const MCP = { 5: [0.025, -0.085], 9: [0.005, -0.09], 13: [-0.015, -0.085], 17: [-0.033, -0.075] };
const SEG = { 5: [0.04, 0.025, 0.02], 9: [0.045, 0.028, 0.022], 13: [0.042, 0.026, 0.021], 17: [0.032, 0.02, 0.018] };
const SPLIT = [0.33, 0.42, 0.25];
const FAN = [14, 4, -8, -20];        // spread angle per finger (index … pinky) at sp = 1   // how a finger's total bend is shared by its three joints

// p: { x, y, s, rx, ry, rz, mirror, f: [4 total bends], th: thumb angle, tb: thumb bend, tz: thumb fold 0..1 }
function handPoints(p) {
  const w = new Array(21);
  w[0] = [0, 0, 0];
  [5, 9, 13, 17].forEach((m, fi) => {
    let q = [MCP[m][0], MCP[m][1], 0];
    w[m] = q;
    let phi = 0;
    const fan = rad(FAN[fi] * (p.sp || 0));   // finger spread (abduction) in the palm plane
    for (let k = 0; k < 3; k++) {
      phi += rad(p.f[fi] * SPLIT[k]);
      const c = SEG[m][k] * Math.cos(phi);
      q = [q[0] + c * Math.sin(fan), q[1] - c * Math.cos(fan), q[2] - SEG[m][k] * Math.sin(phi)];
      w[m + k + 1] = q;
    }
  });
  w[1] = [0.025, -0.02, 0];
  let q = w[1], a = rad(p.th);
  [0.035, 0.03, 0.025].forEach((L, k) => {
    a += rad(p.tb / 3);
    q = [q[0] + L * Math.cos(a), q[1] + L * Math.sin(a), q[2] - 0.012 * p.tz];
    w[2 + k] = q;
  });
  const cx = Math.cos(rad(p.rx || 0)), sx = Math.sin(rad(p.rx || 0));
  const cy = Math.cos(rad(p.ry || 0)), sy = Math.sin(rad(p.ry || 0));
  const cz = Math.cos(rad(p.rz || 0)), sz = Math.sin(rad(p.rz || 0));
  const k = 215 * (p.s || 1);
  return w.map(([x, y, z]) => {
    if (p.mirror) x = -x;
    [y, z] = [y * cx - z * sx, y * sx + z * cx];
    [x, z] = [x * cy + z * sy, -x * sy + z * cy];
    [x, y] = [x * cz - y * sz, x * sz + y * cz];
    return [p.x + x * k, p.y + y * k];
  });
}

// ---------- poses ----------
const OPEN = { f: [8, 8, 8, 8], th: -45, tb: 10, tz: 0 };
const FIST = { f: [235, 245, 245, 235], th: 160, tb: 100, tz: 1 };
const L = { f: [8, 245, 245, 235], th: 0, tb: 6, tz: 0 };
const THUMB = { f: [235, 245, 245, 235], th: 0, tb: 6, tz: 0 };      // rotate rz −90 → thumbs-up
const INDEX = { f: [8, 245, 245, 235], th: 160, tb: 100, tz: 1 };
const CUP = { f: [70, 75, 75, 70], th: -25, tb: 30, tz: 0 };
const REST = { f: [40, 45, 45, 40], th: -30, tb: 20, tz: 0 };
const GRAB = { f: [150, 160, 160, 150], th: 140, tb: 60, tz: 0.6 };   // loose claw around the die
const SPREAD = { f: [4, 2, 6, 10], th: -20, tb: 6, tz: 0, sp: 1 };           // wide open, fingers fanned
const DOWN = { f: [35, 40, 40, 45], th: -40, tb: 25, tz: 0, sp: 0.6 };  // lower hand (turned upside down): fingers down, loosely bent
const at = (pose, x, y, extra = {}) => ({ ...pose, x, y, s: 1, rx: 0, ry: 0, rz: 0, ...extra });

// keyframes: [ms, { a?, b? }] — b is the player's other hand (mirrored)
const DEMOS = {
  // Screen-space demonstration: index finger travels left to right, then folds to rearm.
  swipe: {
    dur: 3400,
    keys: [
      [0, { a: at(REST, 53, 83) }],
      [450, { a: at(INDEX, 53, 83) }],
      [1000, { a: at(INDEX, 53, 83) }],
      [1850, { a: at(INDEX, 113, 83, { rz: 18 }) }],
      [2300, { a: at(INDEX, 113, 83, { rz: 18 }) }],
      [2600, { a: at(REST, 113, 83) }],
      [3400, { a: at(REST, 53, 83) }],
    ],
    fx(ctx, t) {
      if (t >= 450 && t < 2600) {
        stroke(ctx, [[55, 12], [111, 12]], 2);
        stroke(ctx, [[103, 5], [111, 12], [103, 19]], 2);
      }
    },
  },
  // one fist anywhere → sword; wait a beat (0.5 s), then swing
  warrior: {
    dur: 3400,
    keys: [
      [0, { a: at(REST, 126, 92) }],
      [600, { a: at(FIST, 112, 66) }],
      [1500, { a: at(FIST, 112, 66) }],
      [1700, { a: at(FIST, 116, 40, { rz: 20 }) }],
      [2050, { a: at(FIST, 72, 78, { rz: -40 }) }],
      [2700, { a: at(FIST, 72, 78, { rz: -40 }) }],
      [3400, { a: at(REST, 126, 92) }],
    ],
    fx(ctx, t, h) {
      const a = h.a; if (!a || t < 550 || t > 2800) return;
      const base = mid(a[5], a[17]), dir = unit(sub(mid(a[5], a[17]), a[0]));
      const tip = add(base, mul(dir, 26));
      stroke(ctx, [base, tip], 2);
      stroke(ctx, [add(base, mul(perp(dir), 5)), sub(base, mul(perp(dir), 5))], 1);
      // the 0.5 s wait, shown as a small bar filling above the fist
      if (t < 1150) { const k = (t - 550) / 600; ctx.fillStyle = FG; ctx.fillRect(Math.round(base[0] - 8), Math.round(base[1] - 34), Math.round(16 * Math.min(1, k)), 2); }
      if (t > 1700 && t < 2300) arcTrail(ctx, [122, 14], [64, 66], (t - 1700) / 450);
    },
  },
  archer: {
    dur: 3600,
    keys: [
      [0, { a: at(REST, 130, 92), b: at(REST, 30, 92, { mirror: 1 }) }],
      [650, { a: at(FIST, 120, 66, { rz: 70 }), b: at(FIST, 100, 66, { mirror: 1, rz: 70 }) }],
      [1100, { a: at(FIST, 120, 66, { rz: 70 }), b: at(FIST, 100, 66, { mirror: 1, rz: 70 }) }],
      [1700, { a: at(FIST, 120, 66, { rz: 70 }), b: at(FIST, 86, 50, { mirror: 1, rz: 70, s: 0.8 }) }],
      [2400, { a: at(FIST, 120, 66, { rz: 70 }), b: at(FIST, 86, 50, { mirror: 1, rz: 70, s: 0.8 }) }],
      [2600, { a: at(FIST, 120, 66, { rz: 70 }), b: at(OPEN, 86, 50, { mirror: 1, rz: 70, s: 0.8 }) }],
      [3000, { a: at(FIST, 120, 66, { rz: 70 }), b: at(OPEN, 86, 50, { mirror: 1, rz: 70, s: 0.8 }) }],
      [3600, { a: at(REST, 130, 92), b: at(REST, 30, 92, { mirror: 1 }) }],
    ],
    fx(ctx, t, h) {
      if (!h.a || !h.b || t < 600 || t > 3100) return;
      const f = palm(h.a), b = palm(h.b);
      const aim = unit(sub(f, b));
      const n = perp(aim);
      const R = 16;
      const bow = [];
      for (let u = -1; u <= 1.001; u += 0.2) bow.push(add(add(f, mul(n, u * R)), mul(aim, (1 - u * u) * R * 0.35)));
      stroke(ctx, bow, 1);
      if (t < 2600) {
        stroke(ctx, [bow[0], b, bow[bow.length - 1]], 1, false);
        stroke(ctx, [b, add(f, mul(aim, 9))], 1);
      } else {
        const k = (t - 2600) / 400;
        const p = add(f, mul(aim, 9 + k * 70));
        stroke(ctx, [sub(p, mul(aim, 12)), p], 1);
        if (k > 0.85) for (let i = 0; i < 6; i++) spark(ctx, 150 + Math.random() * 8, 40 + Math.random() * 30);
      }
    },
  },
  wizard: {
    dur: 3200,
    keys: [
      [0, { a: at(REST, 126, 92) }],
      [600, { a: at(L, 116, 66) }],
      [1300, { a: at(L, 116, 66) }],
      [1800, { a: at(L, 112, 62, { rx: 65 }) }],
      [2600, { a: at(L, 112, 62, { rx: 65 }) }],
      [3200, { a: at(REST, 126, 92) }],
    ],
    fx(ctx, t, h) {
      const a = h.a; if (!a) return;
      const tip = a[8];
      if (t > 600 && t < 1800) for (let k = 0; k < 4; k++) { const an = t / 150 + k * 1.57; spark(ctx, tip[0] + Math.cos(an) * 5, tip[1] + Math.sin(an) * 5, 1); }
      if (t > 1800 && t < 2600 && Math.floor(t / 60) % 2 === 0) {
        for (let k = 0; k < 5; k++) {
          const an = (k / 5) * Math.PI * 2 + t / 300;
          stroke(ctx, jag(tip, [tip[0] + Math.cos(an) * 40, tip[1] + Math.sin(an) * 40], 3, 5), 1);
        }
      }
    },
  },
  monk: {
    dur: 3000,
    keys: [
      [0, { a: at(REST, 130, 92), b: at(REST, 30, 92, { mirror: 1 }) }],
      [800, { a: at(OPEN, 84, 78, { ry: 65 }), b: at(OPEN, 76, 78, { mirror: 1, ry: -65 }) }],
      [2400, { a: at(OPEN, 84, 78, { ry: 65 }), b: at(OPEN, 76, 78, { mirror: 1, ry: -65 }) }],
      [3000, { a: at(REST, 130, 92), b: at(REST, 30, 92, { mirror: 1 }) }],
    ],
    fx(ctx, t) {
      if (t < 900 || t > 2500) return;
      for (let i = 0; i < 3; i++) {
        const k = ((t - 900) / 700 + i / 3) % 1;
        ring(ctx, 80, 64, 6 + k * 60, 1);
      }
    },
  },
  // reference pose: wrists together, upper hand open with fingers up, lower hand turned upside down
  // with fingers pointing down (like open jaws); the fireball gathers where the hands meet — a fireball held in the gap between them
  sorcerer: {
    dur: 4400,
    keys: [
      [0, { a: at(REST, 128, 94), b: at(REST, 32, 94, { mirror: 1 }) }],
      [700, { a: at(SPREAD, 80, 50, { mirror: 1, rz: 4 }), b: at(DOWN, 80, 54, { rz: 180 }) }],
      [1900, { a: at(SPREAD, 80, 49, { mirror: 1, rz: 2 }), b: at(DOWN, 80, 55, { rz: 178 }) }],
      [3100, { a: at(SPREAD, 80, 50, { mirror: 1, rz: 4 }), b: at(DOWN, 80, 54, { rz: 180 }) }],
      [3500, { a: at(SPREAD, 80, 47, { mirror: 1, rz: 4, s: 1.3 }), b: at(DOWN, 80, 57, { rz: 180, s: 1.3 }) }],
      [3900, { a: at(SPREAD, 80, 47, { mirror: 1, rz: 4, s: 1.3 }), b: at(DOWN, 80, 57, { rz: 180, s: 1.3 }) }],
      [4400, { a: at(REST, 128, 94), b: at(REST, 32, 94, { mirror: 1 }) }],
    ],
    fx(ctx, t, h) {
      if (t < 700 || t > 4000 || !h.a || !h.b) return;
      // the ball sits between the upper palm and the back of the lower hand
      const c = mid(h.a[0], h.b[0]);
      const k = Math.min(1, (t - 700) / 2400);
      let r = 2 + k * 8;
      if (t > 3100) r += ((t - 3100) / 800) * 60;
      ctx.fillStyle = BG; fillCircle(ctx, c[0], c[1], r + 1);
      ctx.fillStyle = '#e8390e'; fillCircle(ctx, c[0], c[1], r);
      ctx.fillStyle = '#ff8a1c'; fillCircle(ctx, c[0], c[1], r * 0.7);
      ctx.fillStyle = '#ffd23f'; fillCircle(ctx, c[0], c[1], r * 0.4);
      if (t < 3100) for (let i = 0; i < 3; i++) {
        const an = t / 140 + i * 2.1, rr = r + 6 - ((t / 8 + i * 5) % 6);
        ctx.fillStyle = '#ff8a1c'; ctx.fillRect(Math.round(c[0] + Math.cos(an) * rr), Math.round(c[1] + Math.sin(an) * rr), 2, 2);
      }
      meter(ctx, 66, 6, k);
    },
  },
  cleric: {
    dur: 3600,
    keys: [
      [0, { a: at(REST, 126, 94) }],
      [600, { a: at(OPEN, 118, 66) }],
      [2700, { a: at(OPEN, 118, 66) }],
      [3600, { a: at(REST, 126, 94) }],
    ],
    fx(ctx, t, h) {
      if (t > 600 && t < 2100 && h.a) progressRing(ctx, palm(h.a), 22, (t - 600) / 1500);
      if (t >= 2100 && t < 3300) {
        const k = (t - 2100) / 1200;
        const y = 12 - Math.abs(Math.sin(k * Math.PI * 3)) * 5;
        ctx.fillStyle = FG;
        for (let i = 0; i < 4; i++) spark(ctx, 60 + i * 10, 8 + ((t / 30 + i * 7) % 20), 1);
        stroke(ctx, [[68, y], [94, y]], 3);
        ctx.fillStyle = '#7dffa0';
        for (const [x, yy] of [[60, 24], [100, 20], [96, 34]]) { ctx.fillRect(x - 1, yy - 3 - k * 6, 2, 6); ctx.fillRect(x - 3, yy - 1 - k * 6, 6, 2); }
      }
    },
  },
  // back-of-hand fists crossed in an X (axe hafts cross too) → open into a line → axes fly, screen splits
  barbarian: {
    dur: 4000,
    keys: [
      [0, { a: at(REST, 130, 92), b: at(REST, 30, 92, { mirror: 1 }) }],
      [700, { a: at(FIST, 84, 86, { ry: 180, rz: 24 }), b: at(FIST, 76, 86, { mirror: 1, ry: 180, rz: -24 }) }],
      [1800, { a: at(FIST, 84, 86, { ry: 180, rz: 24 }), b: at(FIST, 76, 86, { mirror: 1, ry: 180, rz: -24 }) }],
      [2200, { a: at(FIST, 108, 76, { ry: 180 }), b: at(FIST, 52, 76, { mirror: 1, ry: 180 }) }],
      [3400, { a: at(FIST, 108, 76, { ry: 180 }), b: at(FIST, 52, 76, { mirror: 1, ry: 180 }) }],
      [4000, { a: at(REST, 130, 92), b: at(REST, 30, 92, { mirror: 1 }) }],
    ],
    fx(ctx, t, h) {
      if (t > 650 && t < 2300) {
        for (const [k, out] of [['a', -1], ['b', 1]]) {
          const p = h[k]; if (!p) continue;
          const base = mid(p[5], p[17]), d = unit(sub(base, p[0]));
          drawAxe(ctx, base, add(base, mul(d, 22)), d, perp(d), 8, 2, out);
        }
      }
      if (t >= 2300 && t < 2650) {
        // axes spin toward the screen
        const k = (t - 2300) / 350;
        for (const [sx, tx, ty, out] of [[44, 74, 34, -1], [116, 86, 58, 1]]) {
          const c = [sx + (tx - sx) * k, 60 + (ty - 60) * k];
          const an = k * Math.PI * 4 * out - Math.PI / 2;
          const d = [Math.cos(an), Math.sin(an)];
          drawAxe(ctx, sub(c, mul(d, 10)), add(c, mul(d, 10)), d, perp(d), 6 + k * 3, 2, out);
        }
      }
      if (t >= 2650 && t < 3700) {
        // the screen cracks top to bottom and the two halves pull apart into darkness
        const k = Math.min(1, (t - 2650) / 700);
        const seam = [[80, 0], [77, 14], [75, 34], [81, 46], [86, 58], [82, 74], [79, 96]];
        const gap = k * 7;
        ctx.fillStyle = BG;
        for (let i = 1; i < seam.length; i++) {
          const a0 = seam[i - 1], a1 = seam[i];
          fillPolyLocal(ctx, [[a0[0] - gap, a0[1]], [a0[0] + gap, a0[1]], [a1[0] + gap, a1[1]], [a1[0] - gap, a1[1]]]);
        }
        for (const side of [-1, 1]) stroke(ctx, seam.map((q) => [q[0] + side * gap, q[1]]), 1);
        for (const [x, y, out] of [[74, 34, -1], [86, 58, 1]]) {
          const d = unit([out * 0.55, -1]);
          drawAxe(ctx, sub([x + out * gap, y], mul(d, 14)), add([x + out * gap, y], mul(d, 4)), d, perp(d), 9, 2, out);
        }
      }
    },
  },
  rogue: {
    dur: 3400,
    keys: [
      [0, { a: at(REST, 126, 92) }],
      [650, { a: at(THUMB, 116, 66, { rz: -90 }) }],
      [1300, { a: at(THUMB, 116, 66, { rz: -90 }) }],
      [1500, { a: at(THUMB, 100, 66, { rz: -90 }) }],
      [1700, { a: at(THUMB, 128, 66, { rz: -90 }) }],
      [1900, { a: at(THUMB, 100, 66, { rz: -90 }) }],
      [2100, { a: at(THUMB, 128, 66, { rz: -90 }) }],
      [2800, { a: at(THUMB, 116, 66, { rz: -90 }) }],
      [3400, { a: at(REST, 126, 92) }],
    ],
    fx(ctx, t, h) {
      const a = h.a; if (!a || t < 600 || t > 3000) return;
      const tip = a[4];
      if (t < 1300) dagger(ctx, [tip[0], tip[1] - 4], [0, -1], 9);
      const stuck = [[40, 30, 1450], [140, 22, 1650], [30, 60, 1850], [150, 50, 2050], [60, 16, 2050]];
      for (const [x, y, t0] of stuck) {
        if (t < t0) continue;
        const k = Math.min(1, (t - t0) / 150);
        const p = [tip[0] + (x - tip[0]) * k, tip[1] + (y - tip[1]) * k];
        dagger(ctx, p, unit(sub([x, y], tip)), 9);
      }
    },
  },
  // not a class: open hand → close around the die → shake 3× → throw
  dice: {
    dur: 4400,
    keys: [
      [0, { a: at(REST, 124, 92) }],
      [500, { a: at(OPEN, 112, 70) }],
      [900, { a: at(OPEN, 112, 70) }],
      [1200, { a: at(GRAB, 112, 70) }],
      [1450, { a: at(GRAB, 112, 58) }],
      [1700, { a: at(GRAB, 112, 76) }],
      [1950, { a: at(GRAB, 112, 58) }],
      [2200, { a: at(GRAB, 112, 76) }],
      [2450, { a: at(GRAB, 112, 58) }],
      [2700, { a: at(GRAB, 112, 72) }],
      [2950, { a: at(OPEN, 104, 66, { rz: -25 }) }],
      [3800, { a: at(OPEN, 108, 70, { rz: -15 }) }],
      [4400, { a: at(REST, 124, 92) }],
    ],
    fx(ctx, t, h) {
      const a = h.a;
      if (t > 1150 && t < 2950 && a) {
        const c = palm(a);
        const spin = qMul(qAxis([1, 1, 0.3], t / 90), showFace(3));
        drawDie3D(ctx, [c[0] - 2, c[1] + 2], 8, spin);
        const n = t > 2700 ? 3 : t > 2200 ? 2 : t > 1700 ? 1 : 0;
        for (let i = 0; i < 3; i++) {
          const x = 104 + i * 6, y = 34;
          ctx.fillStyle = BG; ctx.fillRect(x - 1, y - 1, 5, 5);
          ctx.fillStyle = FG;
          if (i < n) ctx.fillRect(x, y, 3, 3); else { ctx.fillRect(x, y, 3, 1); ctx.fillRect(x, y + 2, 3, 1); }
        }
      }
      if (t >= 2950) {
        const k = Math.min(1, (t - 2950) / 550);
        const from = [100, 60], to = [62, 46];
        const p = [from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k - Math.sin(k * Math.PI) * 18];
        const q = k < 1 ? qMul(qAxis([1, 0.6, 0.2], (1 - k) * 9), showFace(5)) : showFace(5);
        drawDie3D(ctx, p, 8 + k * 10, q);
        if (k >= 1 && t < 3700) ring(ctx, to[0], to[1], 12 + (t - 3500) / 30, 1);
      }
    },
  },
  // not a class: shows how to clear the locked class
  x: {
    dur: 3200,
    keys: [
      [0, { a: at(REST, 130, 92), b: at(REST, 30, 92, { mirror: 1 }) }],
      [700, { a: at(INDEX, 93, 86, { rz: -42 }), b: at(INDEX, 67, 86, { mirror: 1, rz: 42 }) }],
      [2700, { a: at(INDEX, 93, 86, { rz: -42 }), b: at(INDEX, 67, 86, { mirror: 1, rz: 42 }) }],
      [3200, { a: at(REST, 130, 92), b: at(REST, 30, 92, { mirror: 1 }) }],
    ],
    fx(ctx, t) {
      if (t > 700 && t < 2700) progressRing(ctx, [80, 57], 9, (t - 700) / 2000);
    },
  },
};
export const DEMO_MS = Object.fromEntries(Object.entries(DEMOS).map(([k, d]) => [k, d.dur]));

// ---------- small vector helpers ----------
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const mul = (a, k) => [a[0] * k, a[1] * k];
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const unit = (a) => { const l = Math.hypot(a[0], a[1]) || 1; return [a[0] / l, a[1] / l]; };
const perp = (a) => [-a[1], a[0]];
const palm = (p) => mid(mid(p[0], p[9]), mid(p[5], p[17]));

function arcTrail(ctx, from, to, k) {
  const pts = [];
  for (let i = 0; i <= 8; i++) {
    const u = (i / 8) * Math.min(1, k);
    pts.push([from[0] + (to[0] - from[0]) * u + Math.sin(u * Math.PI) * 18, from[1] + (to[1] - from[1]) * u - Math.sin(u * Math.PI) * 6]);
  }
  stroke(ctx, pts, 1);
}
function dagger(ctx, tip, d, L) {
  const n = perp(d), guard = sub(tip, mul(d, L * 0.6));
  stroke(ctx, [guard, tip], 1);
  stroke(ctx, [add(guard, mul(n, 2)), sub(guard, mul(n, 2))], 1);
  stroke(ctx, [guard, sub(tip, mul(d, L))], 1);
}
function progressRing(ctx, c, r, k) {
  for (let a = 0; a < Math.PI * 2; a += 0.09) {
    const x = Math.round(c[0] + Math.sin(a) * r), y = Math.round(c[1] - Math.cos(a) * r);
    ctx.fillStyle = a / (Math.PI * 2) <= k ? FG : '#444';
    ctx.fillRect(x - 1, y - 1, 2, 2);
  }
}
function meter(ctx, x0, y0, k) {
  for (let i = 0; i < 8; i++) {
    const x = x0 + i * 4;
    ctx.fillStyle = BG; ctx.fillRect(x - 1, y0 - 1, 5, 5);
    ctx.fillStyle = FG;
    if (i < Math.round(k * 8)) ctx.fillRect(x, y0, 3, 3);
    else { ctx.fillRect(x, y0, 3, 1); ctx.fillRect(x, y0 + 2, 3, 1); }
  }
}

// ---------- interpolation ----------
const smoothstep = (t) => t * t * (3 - 2 * t);
const NUM = ['x', 'y', 's', 'rx', 'ry', 'rz', 'th', 'tb', 'tz', 'sp'];
function lerpPose(a, b, t) {
  const o = { ...a };
  for (const k of NUM) o[k] = (a[k] ?? 0) + ((b[k] ?? 0) - (a[k] ?? 0)) * t;
  o.f = a.f.map((v, i) => v + (b.f[i] - v) * t);
  return o;
}
function poseAt(keys, hand, t) {
  for (let i = 0; i < keys.length - 1; i++) {
    const [t0, k0] = keys[i], [t1, k1] = keys[i + 1];
    if (t >= t0 && t <= t1) {
      const a = k0[hand], b = k1[hand];
      if (!a || !b) return a || b || null;
      return lerpPose(a, b, smoothstep((t - t0) / Math.max(1, t1 - t0)));
    }
  }
  return keys[keys.length - 1][1][hand] || null;
}

// ---------- drawing ----------
function drawFigure(ctx) {
  ctx.fillStyle = '#787878';
  circle(ctx, 80, 30, 13, 1);
  const body = [[34, 96], [44, 66], [64, 54], [96, 54], [116, 66], [126, 96]];
  for (let i = 1; i < body.length; i++) line(ctx, ...body[i - 1], ...body[i], 1);
}
function drawHand(ctx, P) {
  // the intro box is black: bold white bones (2 px) with a black gap so crossing bones stay readable
  ctx.fillStyle = BG;
  for (const [a, b] of HAND_CONNECTIONS) line(ctx, P[a][0], P[a][1], P[b][0], P[b][1], 4);
  ctx.fillStyle = FG;
  for (const [a, b] of HAND_CONNECTIONS) line(ctx, P[a][0], P[a][1], P[b][0], P[b][1], 2);
  for (let i = 0; i < 21; i++) {
    const x = Math.round(P[i][0]), y = Math.round(P[i][1]);
    const s = i % 4 === 0 && i > 0 ? 4 : 3;
    ctx.fillStyle = FG; ctx.fillRect(x - (s >> 1), y - (s >> 1), s, s);
  }
}

export class Demo {
  constructor(canvas) {
    this.c = canvas;
    this.c.width = W;
    this.c.height = H;
    this.ctx = canvas.getContext('2d');
    this.job = null;
    this.t0 = 0;
  }
  // switch demo (restarts the loop only when it changes)
  play(job, now) {
    if (job === this.job) return;
    this.job = job;
    this.t0 = now;
  }
  draw(now) {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, W, H);
    const d = DEMOS[this.job];
    if (!d) return;
    const t = (now - this.t0) % d.dur;
    drawFigure(ctx);
    const hands = {};
    for (const k of ['b', 'a']) {
      const p = poseAt(d.keys, k, t);
      if (p) { hands[k] = handPoints(p); drawHand(ctx, hands[k]); }
    }
    if (d.fx) d.fx(ctx, t, hands);
  }
}

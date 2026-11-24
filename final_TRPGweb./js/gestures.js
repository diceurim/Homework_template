import { CFG } from './config.js';
import { sub3, unit3, angDeg, dist3, d2 } from './geometry.js';

// ---------- hold / release latch ----------
// Enters after the condition has held for `holdMs` of real time (timestamps, not frame counts).
// A miss shorter than `grace` does not reset the hold, so slow frames never restart the timer.
export class Latch {
  constructor(holdMs = CFG.holdMs) {
    this.holdMs = holdMs;
    this.reset();
  }
  reset() {
    this.since = null;
    this.lastTrue = null;
    this.on = false;
    this.onAt = null;
  }
  update(cond, now, grace) {
    if (cond) {
      if (this.since === null) this.since = now;
      this.lastTrue = now;
      if (!this.on && now - this.since >= this.holdMs) {
        this.on = true;
        this.onAt = now;
        return 'enter';
      }
    } else if (this.since !== null && now - this.lastTrue > grace) {
      const was = this.on;
      this.since = null;
      this.on = false;
      if (was) return 'exit';
    }
    return null;
  }
}

// ---------- per-hand features (3D world landmarks + normalized image landmarks) ----------
const FINGERS = [[5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16], [17, 18, 19, 20]];

export function handFeatures(t) {
  const w = t.wl;
  const palm = dist3(w[0], w[9]) || 1e-6;

  const bends = FINGERS.map(([a, b, c, d]) =>
    angDeg(sub3(w[a], w[0]), sub3(w[b], w[a])) +
    angDeg(sub3(w[b], w[a]), sub3(w[c], w[b])) +
    angDeg(sub3(w[c], w[b]), sub3(w[d], w[c])));
  const tipR = FINGERS.map((f) => dist3(w[f[3]], w[0]) / palm);
  const ext = bends.map((b, i) => b < CFG.extBend && tipR[i] > CFG.extTip);
  const curl = bends.map((b, i) => b > CFG.curlBend || tipR[i] < CFG.curlTip);

  const thumbBend = angDeg(sub3(w[2], w[1]), sub3(w[3], w[2])) + angDeg(sub3(w[3], w[2]), sub3(w[4], w[3]));
  const thumbOut = dist3(w[4], w[5]) / palm;
  const thumbExt = thumbBend < CFG.thumbBend && thumbOut > CFG.thumbOut;

  const thumbDir = unit3(sub3(w[4], w[2]));
  const indexDir = unit3(sub3(w[8], w[5]));
  const lAngle = angDeg(thumbDir, indexDir);

  const fist = curl.every(Boolean);
  const open = thumbExt && ext.every(Boolean);
  const L = thumbExt && ext[0] && curl[1] && curl[2] && curl[3] && lAngle > CFG.lMin && lAngle < CFG.lMax;

  // palm orientation from the image plane (x aspect-corrected). Input frames are NOT mirrored,
  // so MediaPipe's label is swapped: label 'Left' = the user's real right hand.
  const a = t.aspect;
  const img = t.lm.map((p) => [p[0] * a, p[1]]);
  const v1 = [img[5][0] - img[0][0], img[5][1] - img[0][1]];
  const v2 = [img[17][0] - img[0][0], img[17][1] - img[0][1]];
  // sine of the angle wrist→index MCP vs wrist→pinky MCP: ±0.6 facing / back, ≈0 edge-on
  const cz = (v1[0] * v2[1] - v1[1] * v2[0]) / ((Math.hypot(...v1) * Math.hypot(...v2)) || 1e-6);
  const realRight = t.handed === 'Left';
  const palmFacing = realRight ? cz < -CFG.facingMin : cz > CFG.facingMin;

  return {
    bends, tipR, ext, curl, thumbExt, thumbBend, thumbOut, lAngle, indexDir,
    fist, open, L, palmFacing, cz, img, palmImg: t.palmImg, center: t.center,
  };
}

// velocity from a track's history, in (frame-height units)/s, plus palm growth rate
function velocity(hist, now, win, kx, ky) {
  if (hist.length < 2) return null;
  const b = hist[hist.length - 1];
  let a = null;
  for (let i = hist.length - 2; i >= 0; i--) {
    a = hist[i];
    if (now - hist[i].t >= win) break;
  }
  const dt = (b.t - a.t) / 1000;
  if (dt < 0.02) return null;
  return { vx: (b[kx] - a[kx]) / dt, vy: (b[ky] - a[ky]) / dt, grow: (b.palm / a.palm - 1) / dt };
}

// ---------- engine ----------
// Priority: STOP > MONK > ARCHER (two-hand) > WARRIOR / WIZARD (per hand).
// A hand claimed by a two-hand gesture (even while still pending) is excluded from one-hand gestures.
export class GestureEngine {
  constructor() {
    this.gen = 0;
    this.tracks = [];
    this.stop = new Latch();
    this.monk = new Latch();
    this.arch = new Latch();
    this.archer = { phase: 'idle' };
    this.pairKey = '';
    this.lastNow = null;
    this.dt = 33;
    this.stopUntil = 0;
  }

  // forget everything (used by STOP / C key)
  softReset(now = 0, lockMs = 0) {
    this.gen++;
    this.monk.reset();
    this.arch.reset();
    this.archer = { phase: 'idle' };
    this.stopUntil = now + lockMs;
  }

  // Roles whose gesture is recognized right now. A role drops out once its gesture has not been
  // recognized for CFG.graceMs (250 ms) — the latch exit — or immediately when its hand is lost.
  activeJobs() {
    const s = new Set();
    for (const t of this.tracks) {
      if (!t.g || t.g.gen !== this.gen) continue;
      if (t.g.warrior.on) s.add('warrior');
      if (t.g.wizard.on) s.add('wizard');
    }
    if (this.monk.on) s.add('monk');
    if (this.archer.phase === 'ready' || this.archer.phase === 'drawn') s.add('archer');
    return s;
  }

  update(tracks, now) {
    this.tracks = tracks;
    const evs = [];
    this.dt = this.lastNow === null ? 33 : Math.min(1000, Math.max(1, now - this.lastNow));
    this.lastNow = now;
    const grace = Math.max(CFG.graceMs, this.dt * 2.2);
    const win = Math.max(110, this.dt * 2.5);

    for (const t of tracks) {
      t.f = handFeatures(t);
      if (!t.g || t.g.gen !== this.gen) {
        t.g = { gen: this.gen, warrior: new Latch(), wizard: new Latch(), swingCd: 0, fireCd: 0, armed: true };
      }
    }

    const pair = tracks.length === 2 ? tracks : null;
    const key = pair ? pair.map((t) => t.id).sort((x, y) => x - y).join('-') : '';
    if (key !== this.pairKey) {
      if (this.monk.on) evs.push({ type: 'monk:end' });
      if (this.archer.phase === 'ready' || this.archer.phase === 'drawn') evs.push({ type: 'archer:cancel' });
      this.monk.reset();
      this.stop.reset();
      this.arch.reset();
      this.archer = { phase: 'idle' };
      this.pairKey = key;
    }

    const claimed = new Set();
    if (pair) this.twoHand(pair, now, grace, evs, claimed);

    for (const t of tracks) {
      if (claimed.has(t.id)) this.endOneHand(t, evs);
      else this.oneHand(t, now, grace, win, evs);
    }
    return evs;
  }

  twoHand([a, b], now, grace, evs, claimed) {
    const fa = a.f, fb = b.f;
    const palm = (fa.palmImg + fb.palmImg) / 2 || 1e-6;
    const locked = now < this.stopUntil;
    const claim = () => { claimed.add(a.id); claimed.add(b.id); };

    const dTip = (d2(fa.img[8], fb.img[8]) + d2(fa.img[12], fb.img[12])) / 2 / palm;
    const dWr = d2(fa.img[0], fb.img[0]) / palm;

    // STOP: both hands open, palms to camera, hands apart (so prayer hands never count)
    const stopC = fa.open && fb.open && fa.palmFacing && fb.palmFacing && dTip > CFG.monkTip * 1.5;
    if (this.stop.update(stopC, now, grace) === 'enter') {
      evs.push({ type: 'stop' });
      this.softReset(now, CFG.stopLockMs);
      claim();
      return;
    }
    if (stopC || this.stop.on) { claim(); return; }

    // MONK: palms pressed together, fingers straight
    const straight = (f) => !f.fist && (f.ext[0] || f.ext[1]);
    const monkC = straight(fa) && straight(fb) && dTip < CFG.monkTip && dWr < CFG.monkWrist;
    const mr = this.monk.update(monkC && !locked, now, grace);
    if (mr === 'enter') evs.push({ type: 'monk:start', ids: [a.id, b.id] });
    if (mr === 'exit') evs.push({ type: 'monk:end' });
    if (monkC || this.monk.on) { claim(); return; }

    // ARCHER: two fists, pull one back, open it to shoot
    const archC = fa.fist && fb.fist;
    this.updateArcher(a, b, archC && !locked, now, grace, evs);
    const A = this.archer;
    if (archC || A.phase === 'ready' || A.phase === 'drawn') claim();
  }

  updateArcher(a, b, archC, now, grace, evs) {
    const A = this.archer;
    if (A.phase === 'cooldown' && now >= A.until) A.phase = 'idle';
    const r = this.arch.update(archC && A.phase !== 'cooldown', now, A.phase === 'drawn' ? grace * 2 : grace);

    if (r === 'enter' && A.phase === 'idle') {
      A.phase = 'ready';
      A.readyAt = now;
      evs.push({ type: 'archer:ready' });
    }
    if (A.phase !== 'ready' && A.phase !== 'drawn') return;

    const [small, big] = a.f.palmImg < b.f.palmImg ? [a, b] : [b, a];
    if (A.phase === 'ready') {
      if (archC && small.f.palmImg / big.f.palmImg < CFG.drawRatio) {
        A.phase = 'drawn';
        A.backId = small.id;
        A.frontId = big.id;
        A.drawAt = now;
        evs.push({ type: 'archer:draw' });
      }
    } else {
      const back = a.id === A.backId ? a : b;
      const front = back === a ? b : a;
      const opened = !back.f.fist && back.f.ext.filter(Boolean).length >= 3;
      if (opened) {
        const ok = now - A.drawAt >= CFG.minDrawMs;
        evs.push(ok
          ? { type: 'archer:fire', backId: back.id, frontId: front.id }
          : { type: 'archer:fizzle', reason: 'early' });
        Object.assign(A, { phase: 'cooldown', until: now + (ok ? CFG.archerCooldown : 500) });
        this.arch.reset();
        return;
      }
      if (now - A.drawAt > CFG.maxDrawMs) {
        evs.push({ type: 'archer:fizzle', reason: 'late' });
        Object.assign(A, { phase: 'cooldown', until: now + 600 });
        this.arch.reset();
        return;
      }
      if (archC && back.f.palmImg / front.f.palmImg > CFG.drawRatioExit) A.phase = 'ready';
    }
    if (r === 'exit') {
      evs.push({ type: 'archer:cancel' });
      A.phase = 'idle';
    }
  }

  oneHand(t, now, grace, win, evs) {
    const f = t.f, g = t.g;
    const locked = now < this.stopUntil;

    // WARRIOR: fist near the head → sword; once drawn, any fist keeps it
    const high = f.center[1] < CFG.headY;
    const wc = g.warrior.on ? f.fist : (f.fist && high && !locked);
    const wr = g.warrior.update(wc, now, grace);
    if (wr === 'enter') evs.push({ type: 'warrior:start', id: t.id });
    if (wr === 'exit') evs.push({ type: 'warrior:end', id: t.id });
    if (g.warrior.on && now >= g.swingCd) {
      const v = velocity(t.hist, now, win, 'x', 'y');
      if (v) {
        const p = f.palmImg || 1e-6;
        const sp = Math.hypot(v.vx, v.vy) / p;
        const down = v.vy / p;
        if ((sp > CFG.swingSpeed && down > CFG.swingSpeed * 0.4) || v.grow > CFG.swingGrow) {
          // vx is in un-mirrored frame units → flip for screen direction
          evs.push({ type: 'warrior:swing', id: t.id, sx: -v.vx / p, sy: v.vy / p });
          g.swingCd = now + CFG.swingCooldown;
        }
      }
    }

    // WIZARD: clear L → charge; point at the screen (or recoil) → lightning
    const zc = g.wizard.on ? (f.ext[0] && !f.ext[1] && !f.ext[2]) : (f.L && !locked);
    const zr = g.wizard.update(zc, now, grace);
    if (zr === 'enter') { evs.push({ type: 'wizard:start', id: t.id }); g.armed = true; }
    if (zr === 'exit') evs.push({ type: 'wizard:end', id: t.id });
    if (g.wizard.on) {
      const pointing = f.indexDir[2] < -CFG.pointZ;
      const tv = velocity(t.hist, now, win, 'tx', 'ty');
      const flick = !!tv && (-tv.vy / (f.palmImg || 1e-6)) > CFG.flickSpeed;
      if (g.armed && (pointing || flick) && now >= g.fireCd) {
        evs.push({ type: 'wizard:fire', id: t.id, mode: pointing ? 'point' : 'flick' });
        g.armed = false;
        g.fireCd = now + CFG.fireCooldown;
      } else if (!pointing && !flick && now >= g.fireCd) {
        g.armed = true;
      }
    }
  }

  endOneHand(t, evs) {
    const g = t.g;
    if (g.warrior.on) evs.push({ type: 'warrior:end', id: t.id });
    if (g.wizard.on) evs.push({ type: 'wizard:end', id: t.id });
    g.warrior.reset();
    g.wizard.reset();
  }
}

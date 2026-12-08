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
  // blocked: the hold may build up, but it cannot enter yet (another gesture is still active)
  update(cond, now, grace, blocked = false) {
    if (cond) {
      if (this.since === null) this.since = now;
      this.lastTrue = now;
      if (!this.on && !blocked && now - this.since >= this.holdMs) {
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
  const extN = ext.filter(Boolean).length;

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

  // fingers pointing up in the image (middle tip well above the wrist)
  const upright = (t.lm[0][1] - t.lm[12][1]) > t.palmImg * 0.9;
  // palm or back of the hand turned to the camera (handedness labels can be wrong → either sign)
  const flat = Math.abs(cz) > CFG.facingMin;

  // ROGUE: thumbs-up — thumb straight and pointing up, its tip the highest point, fingers folded
  const tv = [img[4][0] - img[2][0], img[4][1] - img[2][1]];
  const tUp = -tv[1] / (Math.hypot(tv[0], tv[1]) || 1e-6);
  let topOther = Infinity;
  for (let i = 5; i < 21; i++) topOther = Math.min(topOther, img[i][1]);
  const thumbUp = thumbBend < CFG.thumbBend + 10 && tUp > CFG.thumbUpDir &&
    img[4][1] < topOther - CFG.thumbUpTop * t.palmImg && extN === 0;
  const rogue = thumbUp;
  // a weapon grip: fist with the thumb wrapped (a raised thumb is the rogue sign)
  const grip = fist && !thumbUp;

  return {
    bends, tipR, ext, curl, thumbExt, thumbBend, thumbOut, lAngle, indexDir,
    fist, grip, open, L, rogue, thumbUp, tUp, extN, flat, upright, palmFacing, cz, img, palmImg: t.palmImg, center: t.center,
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
// Priority: STOP > SORCERER (once charging) > MONK > SORCERER (entry) > BARBARIAN > RANGER (two-hand)
//           > FIGHTER / WIZARD / CLERIC / ROGUE (per hand).
// A hand claimed by a two-hand gesture (even while still pending) is excluded from one-hand gestures.
// Only ONE gesture is active at a time: whichever enters first owns both hands until it ends (see owner()).
// Internal ids: warrior = FIGHTER, archer = RANGER.
const PER_HAND = ['warrior', 'wizard', 'cleric', 'rogue'];
// The first role actually performed locks the player into that class.
const LOCK_ON = {
  'warrior:swung': 'warrior', 'barbarian:throw': 'barbarian', 'archer:draw': 'archer', 'wizard:fire': 'wizard',
  'monk:start': 'monk', 'sorcerer:ready': 'sorcerer',   // sorcerer: only after the full 3 s charge
  'cleric:start': 'cleric', 'rogue:throw': 'rogue',
};

// do segments ab and cd cross? returns the crossing point or null
function crossPoint(a, b, c, d) {
  const r = [b[0] - a[0], b[1] - a[1]], q = [d[0] - c[0], d[1] - c[1]];
  const den = r[0] * q[1] - r[1] * q[0];
  if (Math.abs(den) < 1e-9) return null;
  const t = ((c[0] - a[0]) * q[1] - (c[1] - a[1]) * q[0]) / den;
  const u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
  if (t < -0.1 || t > 1.15 || u < -0.1 || u > 1.15) return null;
  return [a[0] + r[0] * t, a[1] + r[1] * t];
}

// image-space direction wrist → middle knuckle (aspect-corrected), unit length
function handDir(f) {
  const v = [f.img[9][0] - f.img[0][0], f.img[9][1] - f.img[0][1]];
  const l = Math.hypot(v[0], v[1]) || 1e-9;
  return [v[0] / l, v[1] / l];
}
const angle2 = (u, v) => Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1]))) * 180 / Math.PI;

const DICE_IDLE = () => ({ phase: 'idle', openAt: -1e9, strokes: 0, sign: 0, axis: -1, at: 0, until: 0 });

export class GestureEngine {
  constructor() {
    this.gen = 0;
    this.tracks = [];
    this.stop = new Latch();
    this.monk = new Latch();
    this.arch = new Latch();
    this.barb = new Latch();
    this.cup = new Latch();
    this.archer = { phase: 'idle' };
    this.sorc = { phase: 'idle' };
    this.barbIds = null;
    this.barbCd = 0;
    this.barbLine = new Latch(120);
    this.pairKey = '';
    this.lastNow = null;
    this.dt = 33;
    this.stopUntil = 0;
    this.wantFace = false;
    this.role = null;               // locked class
    this.practice = false;          // intro tour: gestures work but never lock a class
    this.xL = new Latch(CFG.xHoldMs);
    this.linger = null;             // { job, until }: ownership kept briefly after a shot / lost hand
    this.now = 0;
    this.xInfo = null;              // { p: [x, y] normalized frame, k: 0..1 } while an X is held
  }

  // practice (intro tour): every class works, nothing locks in
  allow(job) { return !this.role || this.role === job; }
  unlockRole() { this.role = null; }

  // The gesture that is active now: { job, ids } (ids = its hands; null for two-hand gestures), or null.
  owner() {
    for (const t of this.tracks) {
      if (!t.g || t.g.gen !== this.gen) continue;
      if (t.g.dice.phase === 'hold') return { job: 'dice', ids: [t.id] };
      for (const j of PER_HAND) if (t.g[j].on) return { job: j, ids: [t.id] };
    }
    if (this.sorc.phase === 'charging' || this.sorc.phase === 'charged') return { job: 'sorcerer', ids: null };
    if (this.monk.on) return { job: 'monk', ids: null };
    if (this.archer.phase === 'drawn') return { job: 'archer', ids: null };
    if (this.barb.on) return { job: 'barbarian', ids: null };
    if (this.archer.phase === 'ready') return { job: 'archer', ids: null };
    if (this.linger && this.now < this.linger.until) return { job: this.linger.job, ids: null };
    return null;
  }

  // May `job` be recognized now? Not while another gesture owns the hands. Intended hand-overs:
  // a second fist turns FIGHTER into two fists (axes / bow), and two fists may become either of those.
  can(job) {
    if (!this.allow(job)) return false;
    const o = this.owner();
    if (!o || o.job === job) return true;
    if (job === 'barbarian') return o.job === 'warrior' || (o.job === 'archer' && this.archer.phase === 'ready');
    if (job === 'archer') return o.job === 'warrior' || o.job === 'barbarian';
    return false;
  }

  // Per-hand version. 'wait': this same hand is switching from one gesture to the next, so the new
  // hold may build up, but it enters only after the old gesture has ended.
  gate(job, t) {
    if (this.can(job)) return 'go';
    const o = this.owner();
    return this.allow(job) && o && o.ids && o.ids.includes(t.id) ? 'wait' : 'no';
  }

  // 0..1 progress of gestures that are being held but have not entered yet (for the intro)
  pendingJobs(now) {
    const m = new Map();
    const put = (j, l, hold) => {
      if (l.since !== null && !l.on && this.can(j)) m.set(j, Math.max(m.get(j) || 0, Math.min(1, (now - l.since) / hold)));
    };
    for (const t of this.tracks) {
      if (!t.g || t.g.gen !== this.gen) continue;
      for (const j of PER_HAND) put(j, t.g[j], t.g[j].holdMs);
    }
    put('monk', this.monk, this.monk.holdMs);
    put('barbarian', this.barb, this.barb.holdMs);
    if (this.archer.phase === 'idle') put('archer', this.arch, this.arch.holdMs);
    if (this.sorc.phase === 'idle') put('sorcerer', this.cup, this.cup.holdMs);
    if (this.sorc.phase === 'charging') m.set('sorcerer', Math.min(1, (now - this.sorc.at) / CFG.cupChargeMs));
    return m;
  }

  // forget everything (used by STOP / C key)
  softReset(now = 0, lockMs = 0) {
    this.gen++;
    this.monk.reset();
    this.arch.reset();
    this.barb.reset();
    this.cup.reset();
    this.archer = { phase: 'idle' };
    this.sorc = { phase: 'idle' };
    this.barbIds = null;
    this.linger = null;
    this.stopUntil = now + lockMs;
  }

  // Roles whose gesture is recognized right now. A role drops out once its gesture has not been
  // recognized for CFG.graceMs (250 ms) — the latch exit — or immediately when its hand is lost.
  activeJobs() {
    const s = new Set();
    for (const t of this.tracks) {
      if (!t.g || t.g.gen !== this.gen) continue;
      for (const j of PER_HAND) if (t.g[j].on) s.add(j);
    }
    if (this.monk.on) s.add('monk');
    if (this.barb.on) s.add('barbarian');
    // two fists show as BARBARIAN; RANGER lights up once a fist is drawn back (or when barbarian is off)
    if (this.archer.phase === 'drawn' || (this.archer.phase === 'ready' && !this.barb.on)) s.add('archer');
    if (this.sorc.phase === 'charging' || this.sorc.phase === 'charged') s.add('sorcerer');
    return s;
  }

  // ids of hands currently holding the dice
  diceHands() {
    return this.tracks.filter((t) => t.g && t.g.gen === this.gen && t.g.dice.phase === 'hold').map((t) => t.id);
  }

  update(tracks, now) {
    this.tracks = tracks;
    const evs = [];
    this.dt = this.lastNow === null ? 33 : Math.min(1000, Math.max(1, now - this.lastNow));
    this.lastNow = now;
    this.now = now;
    const grace = Math.max(CFG.graceMs, this.dt * 2.2);
    const win = Math.max(110, this.dt * 2.5);
    this.win = win;

    for (const t of tracks) {
      t.f = handFeatures(t);
      if (!t.g || t.g.gen !== this.gen) {
        t.g = {
          gen: this.gen, warrior: new Latch(), wizard: new Latch(), cleric: new Latch(CFG.clericHoldMs), rogue: new Latch(),
          swingCd: 0, fireCd: 0, throwCd: 0, armed: true, dice: DICE_IDLE(),
        };
      }
    }

    const pair = tracks.length === 2 ? tracks : null;
    const key = pair ? pair.map((t) => t.id).sort((x, y) => x - y).join('-') : '';
    if (key !== this.pairKey) {
      const two = this.monk.on ? 'monk' : this.archer.phase === 'drawn' ? 'archer' : this.barb.on ? 'barbarian'
        : this.archer.phase === 'ready' ? 'archer' : (this.sorc.phase === 'charging' || this.sorc.phase === 'charged') ? 'sorcerer' : null;
      if (two) this.keep(two, CFG.pairLostMs);
      if (this.monk.on) evs.push({ type: 'monk:end' });
      if (this.archer.phase === 'ready' || this.archer.phase === 'drawn') evs.push({ type: 'archer:cancel' });
      if (this.barb.on) evs.push({ type: 'barbarian:end', ids: this.barbIds || [] });
      if (this.sorc.phase === 'charging' || this.sorc.phase === 'charged') evs.push({ type: 'sorcerer:end', reason: 'lost' });
      this.monk.reset();
      this.stop.reset();
      this.arch.reset();
      this.barb.reset();
      this.cup.reset();
      this.archer = { phase: 'idle' };
      this.sorc = { phase: 'idle' };
      this.barbIds = null;
      this.barbLine.reset();
      this.xL.reset();
      this.pairKey = key;
    }
    this.xInfo = null;

    // fighter: the class locks when the swing effect has finished
    for (const t of tracks) {
      const g = t.g;
      if (g.swungAt && now >= g.swungAt) { evs.push({ type: 'warrior:swung', id: t.id }); g.swungAt = 0; }
    }

    const claimed = new Set();
    if (pair) this.twoHand(pair, now, grace, evs, claimed);
    this.recover(evs);

    let face = false;
    for (const t of tracks) {
      if (claimed.has(t.id)) this.endOneHand(t, evs);
      else { const n = evs.length; this.oneHand(t, now, grace, win, evs); this.recover(evs.slice(n)); }
      if (t.f.extN >= 4) face = true;
    }
    this.wantFace = face;

    if (!this.role && !this.practice) {
      const e = evs.find((x) => LOCK_ON[x.type]);
      if (e) { this.role = LOCK_ON[e.type]; evs.push({ type: 'role:lock', job: this.role }); }
    }
    return evs;
  }

  keep(job, ms) {
    const until = this.now + ms;
    if (!this.linger || this.linger.job !== job || this.linger.until < until) this.linger = { job, until };
  }
  recover(evs) {
    for (const e of evs) if (CFG.recoverMs[e.type]) this.keep(e.type.split(':')[0], CFG.recoverMs[e.type]);
  }

  // a half-built two-fist hold must not survive a different two-hand gesture and enter instantly later
  dropFists() {
    if (!this.barb.on) this.barb.reset();
    if (this.archer.phase === 'idle') this.arch.reset();
  }

  // X / STOP is being made: whatever two-hand gesture was active runs out instead of freezing on screen
  releasePair(now, grace, evs) {
    if (this.monk.update(false, now, grace) === 'exit') evs.push({ type: 'monk:end' });
    if (this.barb.update(false, now, grace) === 'exit') { evs.push({ type: 'barbarian:end', ids: this.barbIds || [] }); this.barbIds = null; }
    if (this.arch.update(false, now, grace) === 'exit') { evs.push({ type: 'archer:cancel' }); this.archer = { phase: 'idle' }; }
    if (this.cup.update(false, now, grace) === 'exit') { evs.push({ type: 'sorcerer:end', reason: 'drop' }); this.sorc = { phase: 'idle' }; }
  }

  twoHand([a, b], now, grace, evs, claimed) {
    const fa = a.f, fb = b.f;
    const palm = (fa.palmImg + fb.palmImg) / 2 || 1e-6;
    const locked = now < this.stopUntil;
    const claim = () => { claimed.add(a.id); claimed.add(b.id); };

    const dTip = (d2(fa.img[8], fb.img[8]) + d2(fa.img[12], fb.img[12])) / 2 / palm;
    const dWr = d2(fa.img[0], fb.img[0]) / palm;
    const asp = a.aspect || 16 / 9;
    const dx = Math.abs(fa.center[0] - fb.center[0]) * asp / palm;
    const dy = Math.abs(fa.center[1] - fb.center[1]) / palm;

    // X: both index fingers crossed → held 3 s clears the class
    let xp = null;
    if (fa.ext[0] && fb.ext[0] && fa.extN <= 2 && fb.extN <= 2) {
      xp = crossPoint(fa.img[5], fa.img[8], fb.img[5], fb.img[8]);
      if (xp) {
        const ang = Math.acos(Math.max(-1, Math.min(1,
          ((fa.img[8][0] - fa.img[5][0]) * (fb.img[8][0] - fb.img[5][0]) + (fa.img[8][1] - fa.img[5][1]) * (fb.img[8][1] - fb.img[5][1])) /
          ((d2(fa.img[5], fa.img[8]) * d2(fb.img[5], fb.img[8])) || 1e-9)))) * 180 / Math.PI;
        if (ang < CFG.xMinAngle || ang > CFG.xMaxAngle) xp = null;
      }
    }
    const xr = this.xL.update(!!xp, now, grace);
    if (xp) this.xLast = [xp[0] / asp, xp[1]];
    if (xr === 'enter') {
      evs.push({ type: 'role:reset', job: this.role });
      this.softReset(now, 800);
      this.role = null;
      claim();
      return;
    }
    if (this.xL.since !== null && !this.xL.on) {
      this.xInfo = { p: this.xLast, k: Math.min(1, (now - this.xL.since) / CFG.xHoldMs) };
    }
    if (xp || this.xL.since !== null) { this.releasePair(now, grace, evs); claim(); return; }

    // STOP: both hands open, palms to camera, side by side and apart (prayer hands never count)
    const stopC = !this.role && fa.open && fb.open && fa.palmFacing && fb.palmFacing && dTip > CFG.monkTip * 1.5 && dx > dy;
    if (this.stop.update(stopC, now, grace) === 'enter') {
      evs.push({ type: 'stop' });
      this.softReset(now, CFG.stopLockMs);
      claim();
      return;
    }
    if (stopC || this.stop.on) { this.releasePair(now, grace, evs); claim(); return; }

    // SORCERER (already charging): keeps the pair until fire / release
    const S = this.sorc;
    if (S.phase === 'cooldown' && now >= S.until) S.phase = 'idle';
    const bothGrip = fa.grip && fb.grip;
    const cupC = this.can('sorcerer') && !fa.grip && !fb.grip && dy > CFG.cupMinDy && dy < CFG.cupMaxDy && dx < dy * 0.8 && dTip > CFG.monkTip;
    if (S.phase === 'charging' || S.phase === 'charged') {
      this.updateSorcerer(a, b, cupC, !bothGrip && dy > dx * 0.5 && dy < 7, now, grace, evs);
      claim();
      return;
    }

    // MONK: palms pressed together, fingers straight
    const straight = (f) => !f.fist && (f.ext[0] || f.ext[1]);
    const monkC = this.can('monk') && straight(fa) && straight(fb) && dTip < CFG.monkTip && dWr < CFG.monkWrist;
    const mr = this.monk.update(monkC && !locked, now, grace);
    if (mr === 'enter') evs.push({ type: 'monk:start', ids: [a.id, b.id] });
    if (mr === 'exit') evs.push({ type: 'monk:end' });
    if (monkC || this.monk.on) { this.dropFists(); claim(); return; }

    // SORCERER (entry): hands stacked like catching a ball
    if (S.phase === 'idle') {
      this.updateSorcerer(a, b, cupC && !locked, false, now, grace, evs);
      if (cupC || S.phase === 'charging') { this.dropFists(); claim(); return; }
    }

    // TWO FISTS → BARBARIAN axes. From there:
    //   pull ONE fist back (it gets smaller) → RANGER takes over (bow, then open to shoot)
    //   spread the fists apart fast, or swing both at once → the axes are thrown (screen splits)
    // A fist here is lenient (back-of-hand fists hide the fingers): ≥3 curled, none extended, no thumbs-up.
    const fistish = (f) => !f.thumbUp && f.extN === 0 && f.curl.filter(Boolean).length >= 3;
    const twoFists = fistish(fa) && fistish(fb) && (this.can('barbarian') || this.can('archer'));
    const free = now >= this.barbCd;

    // RANGER first: drawing a fist back converts the pair into a bow
    const archC = this.can('archer') && free && (bothGrip || twoFists || (this.archer.phase === 'drawn' && (fa.fist || fb.fist)));
    const wasDrawn = this.archer.phase === 'drawn';
    this.updateArcher(a, b, archC && !locked, now, grace, evs);
    if (!wasDrawn && this.archer.phase === 'drawn' && this.barb.on) {
      evs.push({ type: 'barbarian:end', ids: this.barbIds || [a.id, b.id] });
      this.barb.reset();
      this.barbIds = null;
    }
    if (this.archer.phase === 'drawn') { claim(); return; }

    // BARBARIAN
    const barbC = this.can('barbarian') && free && (this.barb.on ? (twoFists || fa.fist || fb.fist) : (twoFists && !locked));
    const br = this.barb.update(barbC, now, grace);
    if (br === 'enter') {
      this.barbIds = [a.id, b.id];
      this.barbHist = [];
      evs.push({ type: 'barbarian:start', ids: [a.id, b.id] });
    }
    if (br === 'exit') { evs.push({ type: 'barbarian:end', ids: this.barbIds || [a.id, b.id] }); this.barbIds = null; }
    if (this.barb.on) {
      // throw: fists spread apart quickly (opening the X into a line) or both swing at once
      this.barbHist.push({ t: now, d: dWr });
      while (this.barbHist.length && now - this.barbHist[0].t > CFG.barbSpreadMs) this.barbHist.shift();
      const minD = Math.min(...this.barbHist.map((h) => h.d));
      const spread = dWr - minD > CFG.barbSpread;
      const swA = this.swingCheck(a, now, this.win), swB = this.swingCheck(b, now, this.win);
      if (swA) this.barbSwA = now;
      if (swB) this.barbSwB = now;
      const both = Math.abs((this.barbSwA || -1e9) - (this.barbSwB || -2e9)) < 250 && now - Math.max(this.barbSwA || 0, this.barbSwB || 0) < 250;
      this.barbDbg = { twoFists, dWr: +dWr.toFixed(2), spread: +(dWr - minD).toFixed(2), both };
      if (now - this.barb.onAt >= CFG.barbReadyMs && (spread || both)) {
        evs.push({ type: 'barbarian:throw', ids: this.barbIds || [a.id, b.id] });
        this.barb.reset();
        this.barbIds = null;
        this.barbSwA = this.barbSwB = 0;
        this.archer = { phase: 'cooldown', until: now + CFG.barbCooldown };
        this.arch.reset();
        this.barbCd = now + CFG.barbCooldown;
        claim();
        return;
      }
    }
    const A = this.archer;
    if (twoFists || this.barb.on || A.phase === 'ready' || !free) claim();
  }

  updateSorcerer(a, b, cupC, keepC, now, grace, evs) {
    const S = this.sorc;
    const ids = [a.id, b.id];
    const avgPalm = (a.f.palmImg + b.f.palmImg) / 2;
    if (S.phase === 'idle') {
      if (this.cup.update(cupC, now, grace) === 'enter') {
        Object.assign(S, { phase: 'charging', at: now, ids });
        evs.push({ type: 'sorcerer:start', ids });
      }
      return;
    }
    const keep = S.phase === 'charging' ? (cupC || keepC) : (keepC || cupC || !(a.f.grip && b.f.grip));
    const r = this.cup.update(keep, now, grace);
    if (r === 'exit') {
      evs.push({ type: 'sorcerer:end', reason: S.phase === 'charging' ? 'early' : 'drop' });
      Object.assign(S, { phase: 'cooldown', until: now + 400 });
      return;
    }
    if (S.phase === 'charging') {
      if (now - S.at >= CFG.cupChargeMs) {
        Object.assign(S, { phase: 'charged', readyAt: now, base: avgPalm });
        evs.push({ type: 'sorcerer:ready', ids });
      }
      return;
    }
    // charged: push both hands toward the camera
    S.base = Math.min(S.base, avgPalm);
    if (avgPalm / S.base > CFG.pushRatio) {
      evs.push({ type: 'sorcerer:fire', ids });
      Object.assign(S, { phase: 'cooldown', until: now + CFG.sorcCooldown });
      this.cup.reset();
    } else if (now - S.readyAt > CFG.cupReadyMaxMs) {
      evs.push({ type: 'sorcerer:end', reason: 'late' });
      Object.assign(S, { phase: 'cooldown', until: now + 600 });
      this.cup.reset();
    }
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

  // fast downward / toward-camera motion of a weapon hand → swing (sx, sy in screen direction)
  swingCheck(t, now, win) {
    const g = t.g;
    if (now < g.swingCd) return null;
    const v = velocity(t.hist, now, win, 'x', 'y');
    if (!v) return null;
    const p = t.f.palmImg || 1e-6;
    const sp = Math.hypot(v.vx, v.vy) / p;
    const down = v.vy / p;
    if ((sp > CFG.swingSpeed && down > CFG.swingSpeed * 0.4) || v.grow > CFG.swingGrow) {
      g.swingCd = now + CFG.swingCooldown;
      // vx is in un-mirrored frame units → flip for screen direction
      return { sx: -v.vx / p, sy: v.vy / p };
    }
    return null;
  }

  oneHand(t, now, grace, win, evs) {
    const f = t.f, g = t.g;
    const locked = now < this.stopUntil;

    // DICE owns the hand while it holds the die
    if (this.updateDice(t, now, grace, evs, locked)) {
      for (const j of PER_HAND) {
        if (g[j].on) evs.push({ type: `${j}:end`, id: t.id });
        g[j].reset();
      }
      return;
    }

    // FIGHTER: any one fist → sword; 0.5 s later a swing slashes; the class locks once the swing ends
    let q = this.gate('warrior', t);
    const wc = q !== 'no' && (g.warrior.on ? f.grip : (f.grip && !locked));
    const wr = g.warrior.update(wc, now, grace, q === 'wait');
    if (wr === 'enter') evs.push({ type: 'warrior:start', id: t.id });
    if (wr === 'exit') { evs.push({ type: 'warrior:end', id: t.id }); g.swungAt = 0; }
    if (g.warrior.on && now - g.warrior.onAt >= CFG.fighterReadyMs) {
      const sw = this.swingCheck(t, now, win);
      if (sw) {
        evs.push({ type: 'warrior:swing', id: t.id, ...sw });
        if (!g.swungAt) g.swungAt = now + CFG.swingMs;
      }
    }

    // WIZARD: clear L → charge; point at the screen (or recoil) → lightning
    q = this.gate('wizard', t);
    const zc = q !== 'no' && (g.wizard.on ? (f.ext[0] && !f.ext[1] && !f.ext[2]) : (f.L && !locked));
    const zr = g.wizard.update(zc, now, grace, q === 'wait');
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

    // CLERIC: an open palm shown to the camera for 1.5 s → a hand pats your head (heal)
    q = this.gate('cleric', t);
    const cc = q !== 'no' && (g.cleric.on ? f.extN >= 3 : (f.extN >= 4 && f.flat && !locked));
    const cr = g.cleric.update(cc, now, grace, q === 'wait');
    if (cr === 'enter') { evs.push({ type: 'cleric:start', id: t.id }); g.dice.openAt = -1e9; }
    if (cr === 'exit') evs.push({ type: 'cleric:end', id: t.id });

    // ROGUE: thumb out, fingers folded → dagger over the hand; shake it to throw daggers
    // A clear L belongs to Wizard: release Rogue immediately, including its grace period.
    if (f.L) {
      if (g.rogue.on) evs.push({ type: 'rogue:end', id: t.id });
      g.rogue.reset();
    }
    const roguePose = !f.L && f.curl[0] && f.extN === 0;
    q = this.gate('rogue', t);
    const rc = q !== 'no' && roguePose && (g.rogue.on ? f.tUp > 0.3 : (f.thumbUp && !locked));
    const rr = g.rogue.update(rc, now, grace, q === 'wait');
    if (rr === 'enter') evs.push({ type: 'rogue:start', id: t.id });
    if (rr === 'exit') evs.push({ type: 'rogue:end', id: t.id });
    if (g.rogue.on && rc && now >= g.throwCd) {
      const v = velocity(t.hist, now, Math.max(90, this.dt * 2), 'x', 'y');
      if (v) {
        const p = f.palmImg || 1e-6;
        const sp = Math.hypot(v.vx, v.vy) / p;
        if (sp > CFG.rogueShake) {
          evs.push({ type: 'rogue:throw', id: t.id, dx: -v.vx / p, dy: v.vy / p });
          g.throwCd = now + CFG.rogueCooldown;
        }
      }
    }
  }

  // open hand → fingers close (grab) → shake 3 times → roll. Returns true while the die is held.
  updateDice(t, now, grace, evs, locked) {
    const f = t.f, D = t.g.dice;
    // Once a class is chosen, only that class and the X reset gesture remain enabled.
    if (this.role) {
      if (D.phase === 'hold') evs.push({ type: 'dice:drop', id: t.id });
      Object.assign(D, DICE_IDLE());
      return false;
    }
    if (D.phase === 'cool') { if (now < D.until) return false; Object.assign(D, DICE_IDLE()); }
    if (D.phase === 'idle') {
      if (f.extN >= 4) { D.openAt = now; return false; }
      // a loose claw around the die — a tight fist (fighter / ranger grip) does not count
      const meanBend = f.bends.reduce((x, y) => x + y, 0) / 4;
      const closed = f.extN === 0 && !f.thumbUp && meanBend < CFG.diceClawMaxBend;
      if (closed && !locked && this.can('dice') && now - D.openAt < CFG.diceGrabMs && D.openAt > 0) {
        Object.assign(D, { phase: 'hold', at: now, strokes: 0, sign: 0, axis: -1, lastOk: now });
        evs.push({ type: 'dice:grab', id: t.id });
        return true;
      }
      return false;
    }
    // hold: fingers stay mostly closed
    if (f.extN <= 2) D.lastOk = now;
    if (now - D.lastOk > grace || now - D.at > CFG.diceHoldMaxMs) {
      evs.push({ type: 'dice:drop', id: t.id });
      Object.assign(D, DICE_IDLE(), { phase: 'cool', until: now + 400 });
      return false;
    }
    const v = velocity(t.hist, now, Math.max(90, this.dt * 2), 'x', 'y');
    if (v) {
      const p = f.palmImg || 1e-6;
      const vx = v.vx / p, vy = v.vy / p;
      if (D.axis < 0 && Math.hypot(vx, vy) > CFG.diceShake) D.axis = Math.abs(vy) >= Math.abs(vx) ? 1 : 0;
      if (D.axis >= 0) {
        const c = D.axis ? vy : vx;
        if (Math.abs(c) > CFG.diceShake && Math.sign(c) !== D.sign) {
          D.sign = Math.sign(c);
          D.strokes++;
          if (D.strokes % 2 === 0) evs.push({ type: 'dice:shake', id: t.id, n: D.strokes / 2 });
          if (D.strokes >= CFG.diceShakes * 2) {
            evs.push({ type: 'dice:roll', id: t.id, value: 1 + Math.floor(Math.random() * 6) });
            Object.assign(D, DICE_IDLE(), { phase: 'cool', until: now + 1500 });
            return false;
          }
        }
      }
    }
    return true;
  }

  endOneHand(t, evs) {
    const g = t.g;
    if (g.dice.phase === 'hold') evs.push({ type: 'dice:drop', id: t.id });
    g.dice = DICE_IDLE();
    g.swungAt = 0;                 // an interrupted fighter must not lock the class later
    for (const j of PER_HAND) {
      if (g[j].on) evs.push({ type: `${j}:end`, id: t.id });
      g[j].reset();
    }
  }
}

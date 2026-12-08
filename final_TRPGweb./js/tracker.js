import { CFG } from './config.js';
import { OneEuro, palmImgSize, d2 } from './geometry.js';

let NEXT_ID = 1;
const HIST_MS = 400;
const CENTER = [0, 5, 9, 13, 17];

function mkFilters(n, p) {
  return Array.from({ length: n }, () => new OneEuro(p.minCutoff, p.beta, p.dCutoff));
}

// One physical hand across frames. A hand that disappears is dropped at once;
// if it comes back it is a NEW Track with fresh filters/history (no joining to old positions).
export class Track {
  constructor(h, ts, aspect) {
    this.id = NEXT_ID++;
    this.fl = mkFilters(42, CFG.euro);
    this.fw = mkFilters(63, CFG.euroWorld);
    this.vote = 0;
    this.hist = [];
    this.g = null;      // per-hand gesture state (owned by GestureEngine)
    this.f = null;      // per-frame features
    this.apply(h, ts, aspect);
  }

  apply(h, ts, aspect) {
    this.raw = h.lm;
    this.lm = h.lm.map((p, i) => [
      this.fl[i * 2].filter(p[0], ts),
      this.fl[i * 2 + 1].filter(p[1], ts),
      p[2],
    ]);
    this.wl = h.wl.map((p, i) => [
      this.fw[i * 3].filter(p[0], ts),
      this.fw[i * 3 + 1].filter(p[1], ts),
      this.fw[i * 3 + 2].filter(p[2], ts),
    ]);
    // handedness label can flicker; keep a weighted vote
    this.vote = Math.max(-4, Math.min(4, this.vote + (h.handed === 'Left' ? 1 : -1) * (h.score || 0.5)));
    this.handed = this.vote >= 0 ? 'Left' : 'Right';
    this.aspect = aspect;
    this.ts = ts;
    this.palmImg = palmImgSize(this.lm, aspect);

    let cx = 0, cy = 0;
    for (const i of CENTER) { cx += this.lm[i][0]; cy += this.lm[i][1]; }
    cx /= CENTER.length; cy /= CENTER.length;
    this.center = [cx, cy];
    this.hist.push({ t: ts, x: cx * aspect, y: cy, tx: this.lm[8][0] * aspect, ty: this.lm[8][1], palm: this.palmImg });
    while (this.hist.length && ts - this.hist[0].t > HIST_MS) this.hist.shift();
  }
}

export class Tracker {
  constructor() {
    this.tracks = [];
    this.byId = new Map();
  }

  clear() {
    const lost = this.tracks.map((t) => t.id);
    this.tracks = [];
    this.byId.clear();
    return lost;
  }

  // hands: worker output. Returns ids of tracks that disappeared.
  update(hands, ts, aspect) {
    const P = (p) => [p[0] * aspect, p[1]];
    const cand = [];
    this.tracks.forEach((t, ti) => {
      hands.forEach((h, hi) => {
        const d = (d2(P(t.raw[0]), P(h.lm[0])) + d2(P(t.raw[9]), P(h.lm[9]))) / 2;
        cand.push({ ti, hi, d });
      });
    });
    cand.sort((a, b) => a.d - b.d);

    const usedT = new Set();
    const usedH = new Set();
    const next = [];
    for (const c of cand) {
      if (c.d > CFG.matchDist || usedT.has(c.ti) || usedH.has(c.hi)) continue;
      usedT.add(c.ti);
      usedH.add(c.hi);
      const t = this.tracks[c.ti];
      t.apply(hands[c.hi], ts, aspect);
      next.push(t);
    }
    hands.forEach((h, hi) => { if (!usedH.has(hi)) next.push(new Track(h, ts, aspect)); });

    const lost = this.tracks.filter((_, ti) => !usedT.has(ti)).map((t) => t.id);
    // stable order: left-to-right on screen (mirror → larger x first)
    next.sort((a, b) => b.center[0] - a.center[0]);
    this.tracks = next;
    this.byId = new Map(next.map((t) => [t.id, t]));
    return lost;
  }
}

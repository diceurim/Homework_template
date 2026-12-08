// Raw camera x is mirrored on screen, so a rightward swipe decreases landmark x.
export class IntroSwipe {
  constructor() { this.reset(); }
  reset() { this.samples = new Map(); this.blocked = false; this.releaseAt = null; }
  update(tracks, now, enabled) {
    if (!enabled) { this.reset(); return false; }
    const hands = tracks.filter(t => t.f && t.f.ext[0] && t.f.curl.slice(1).every(Boolean) && !t.f.thumbExt);
    if (this.blocked) {
      if (!hands.length) {
        if (this.releaseAt === null) this.releaseAt = now;
        if (now - this.releaseAt >= 200) this.reset();
      } else this.releaseAt = null;
      return false;
    }
    const ids = new Set(hands.map(t => t.id));
    for (const id of this.samples.keys()) if (!ids.has(id)) this.samples.delete(id);
    for (const t of hands) {
      const x = -t.lm[8][0] * t.aspect, y = t.lm[8][1];
      let s = this.samples.get(t.id);
      if (!s || now - s.time > 1000 || x < s.x - 0.03) {
        this.samples.set(t.id, { x, y, time: now }); continue;
      }
      const dx = x - s.x, dy = Math.abs(y - s.y), dt = now - s.time;
      if (dt >= 120 && dx > Math.max(0.10 * t.aspect, t.palmImg * 0.75) && dx > dy * 1.5) {
        this.samples.clear(); this.blocked = true; this.releaseAt = null;
        return true;
      }
    }
    return false;
  }
}

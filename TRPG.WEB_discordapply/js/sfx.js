// Sound effects, synthesized live with the Web Audio API (no audio files).
// Each effect has a sound that matches what is on screen: metal for blades, whooshes for throws,
// noise bursts + high "tinkles" for breaking glass, chimes for healing, and so on.
// Browsers start audio only after the first click / tap / key, so the context is resumed then.

let ac = null, master = null, noiseBuf = null;

function ctx() {
  if (ac) return ac;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  ac = new AC();
  const comp = ac.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.ratio.value = 4;
  master = ac.createGain();
  master.gain.value = 0.55;
  master.connect(comp).connect(ac.destination);
  // 2 s of white noise, reused by every noise-based sound
  noiseBuf = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return ac;
}

export function unlockSfx() {
  const c = ctx();
  if (c && c.state === 'suspended') c.resume().catch(() => {});
}
for (const ev of ['pointerdown', 'keydown', 'touchstart']) window.addEventListener(ev, unlockSfx, { passive: true });

// ---------- building blocks ----------
// tone: oscillator with an attack/decay envelope and optional pitch slide
function tone(f, dur, { type = 'sine', vol = 0.3, at = 0, attack = 0.005, slide = null, curve = 'exp' } = {}) {
  const c = ac, t = c.currentTime + at;
  const o = c.createOscillator(), g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, t);
  if (slide) {
    if (curve === 'exp') o.frequency.exponentialRampToValueAtTime(Math.max(1, slide), t + dur);
    else o.frequency.linearRampToValueAtTime(slide, t + dur);
  }
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.05);
  return o;
}

// filtered noise with an envelope; the filter frequency can sweep (from → to)
function noise(dur, { vol = 0.3, at = 0, type = 'bandpass', f = 1000, to = null, q = 1, attack = 0.005, hold = 0 } = {}) {
  const c = ac, t = c.currentTime + at;
  const src = c.createBufferSource();
  src.buffer = noiseBuf;
  src.loop = true;
  const fl = c.createBiquadFilter();
  fl.type = type;
  fl.Q.value = q;
  fl.frequency.setValueAtTime(f, t);
  if (to) fl.frequency.exponentialRampToValueAtTime(to, t + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + attack);
  if (hold) g.gain.setValueAtTime(vol, t + attack + hold);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(fl).connect(g).connect(master);
  src.start(t, Math.random());
  src.stop(t + dur + 0.05);
}

const tinkles = (n, spread, vol = 0.08, at = 0) => {
  for (let i = 0; i < n; i++) tone(2400 + Math.random() * 4200, 0.06 + Math.random() * 0.1, { vol, at: at + Math.random() * spread, type: 'triangle' });
};
const whoosh = (dur, { f = 500, to = 2200, vol = 0.25, at = 0 } = {}) => noise(dur, { f, to, q: 1.4, vol, at, attack: dur * 0.45 });
const thump = (f = 150, at = 0, vol = 0.4) => tone(f, 0.12, { slide: f * 0.5, vol, at });

// ---------- the sounds ----------
const S = {
  // FIGHTER
  swordDraw() { noise(0.35, { type: 'highpass', f: 3000, to: 7000, vol: 0.18, attack: 0.04 }); tone(2400, 0.4, { slide: 1900, vol: 0.08, type: 'triangle' }); tone(3600, 0.3, { vol: 0.04, at: 0.02 }); },
  swing() { whoosh(0.28, { f: 400, to: 2600, vol: 0.32 }); },

  // RANGER
  nock() { tone(95, 0.45, { type: 'sawtooth', slide: 75, vol: 0.05, attack: 0.1 }); },
  draw() { tone(70, 0.6, { type: 'sawtooth', slide: 110, vol: 0.06, attack: 0.15, curve: 'lin' }); noise(0.5, { type: 'bandpass', f: 600, q: 6, vol: 0.05, attack: 0.2 }); },
  loose() { tone(190, 0.3, { type: 'triangle', slide: 110, vol: 0.3 }); tone(380, 0.15, { type: 'square', slide: 220, vol: 0.06 }); whoosh(0.22, { f: 1500, to: 5000, vol: 0.18, at: 0.02 }); },
  glass() { noise(0.6, { type: 'highpass', f: 1800, to: 900, vol: 0.45, attack: 0.002 }); thump(110, 0, 0.35); tinkles(16, 0.9, 0.07, 0.05); },
  fizzle() { tone(220, 0.35, { type: 'square', slide: 90, vol: 0.06 }); },

  // WIZARD
  charge() { tone(300, 0.8, { slide: 900, vol: 0.06, attack: 0.2, curve: 'lin' }); noise(0.8, { type: 'bandpass', f: 3000, q: 8, vol: 0.03, attack: 0.3 }); },
  lightning() {
    tone(1400, 0.25, { type: 'sawtooth', slide: 180, vol: 0.12 });
    for (let i = 0; i < 7; i++) noise(0.05 + Math.random() * 0.06, { type: 'bandpass', f: 1500 + Math.random() * 2500, q: 2, vol: 0.35, at: Math.random() * 0.6 });
    tone(70, 0.7, { slide: 35, vol: 0.45 });
    noise(0.9, { type: 'lowpass', f: 600, to: 120, vol: 0.25, attack: 0.01 });
  },

  // MONK
  bell() {
    for (const [f, v] of [[196, 0.22], [392, 0.12], [588, 0.07], [1047, 0.04], [1312, 0.03]]) tone(f, 3, { vol: v, attack: 0.01 });
    tone(98, 2.5, { vol: 0.12, attack: 0.3 });
  },

  // SORCERER
  gather() { noise(2.8, { type: 'lowpass', f: 180, to: 900, vol: 0.18, attack: 2.4 }); tone(60, 3, { slide: 120, vol: 0.12, attack: 2.5, curve: 'lin' }); },
  ready() { tone(880, 0.35, { vol: 0.1, type: 'triangle' }); tone(1320, 0.5, { vol: 0.08, at: 0.08, type: 'triangle' }); noise(0.5, { type: 'bandpass', f: 1200, q: 1, vol: 0.12, attack: 0.05 }); },
  fireball() { whoosh(0.45, { f: 200, to: 2400, vol: 0.4 }); noise(0.45, { type: 'lowpass', f: 400, to: 1200, vol: 0.2, attack: 0.3 }); },
  boom() {
    tone(65, 1.2, { slide: 28, vol: 0.6 });
    noise(1.4, { type: 'lowpass', f: 900, to: 80, vol: 0.5, attack: 0.005 });
    for (let i = 0; i < 6; i++) noise(0.08, { type: 'bandpass', f: 800 + Math.random() * 1500, q: 2, vol: 0.12, at: 0.1 + Math.random() * 0.8 });
  },
  melt() {
    const o = tone(130, 3.2, { slide: 60, vol: 0.12, attack: 0.4, curve: 'lin' });
    const lfo = ac.createOscillator(), lg = ac.createGain();
    lfo.frequency.value = 5;
    lg.gain.value = 9;
    lfo.connect(lg).connect(o.frequency);
    lfo.start();
    lfo.stop(ac.currentTime + 3.3);
  },

  // CLERIC
  heal() {
    [1047, 1319, 1568, 2093].forEach((f, i) => tone(f, 0.9, { vol: 0.09, at: i * 0.11, type: 'triangle' }));
    tinkles(8, 1.6, 0.03, 0.5);
    // three soft pats on the head (matches the hand animation)
    for (const at of [0.5, 1.17, 1.83]) thump(170, at, 0.22);
  },

  // BARBARIAN
  axeDraw() { tone(310, 0.25, { type: 'square', vol: 0.06 }); tone(470, 0.3, { type: 'triangle', vol: 0.08, at: 0.01 }); noise(0.08, { type: 'highpass', f: 2500, vol: 0.2 }); },
  axeThrow() {
    for (let i = 0; i < 4; i++) whoosh(0.12, { f: 500, to: 1800, vol: 0.22, at: i * 0.1 });
  },
  split() {
    noise(0.18, { type: 'highpass', f: 1200, vol: 0.6, attack: 0.002 });
    tone(55, 1.6, { slide: 25, vol: 0.7 });
    noise(1.8, { type: 'lowpass', f: 700, to: 60, vol: 0.45, attack: 0.01 });
    tinkles(24, 1.4, 0.06, 0.2);
    for (let i = 0; i < 5; i++) thump(90 + Math.random() * 60, 0.4 + i * 0.22, 0.2);
  },

  // ROGUE
  daggerReady() { noise(0.18, { type: 'highpass', f: 5000, to: 8000, vol: 0.1, attack: 0.02 }); tone(3200, 0.2, { vol: 0.04, type: 'triangle' }); },
  daggerThrow() { whoosh(0.13, { f: 1500, to: 6000, vol: 0.14 }); },
  stick() { thump(260, 0, 0.3); noise(0.03, { type: 'highpass', f: 3000, vol: 0.25 }); noise(0.25, { type: 'highpass', f: 2500, to: 1200, vol: 0.12, at: 0.02 }); tinkles(4, 0.3, 0.05, 0.03); },

  // DICE
  grab() { noise(0.04, { type: 'bandpass', f: 2500, q: 3, vol: 0.25 }); },
  rattle() { for (let i = 0; i < 5; i++) noise(0.03, { type: 'bandpass', f: 2200 + Math.random() * 1600, q: 4, vol: 0.3, at: Math.random() * 0.16 }); },
  roll() {
    let at = 0;
    for (let i = 0; i < 9; i++) { noise(0.035, { type: 'bandpass', f: 1800 + Math.random() * 1500, q: 3, vol: 0.32 - i * 0.02, at }); at += 0.05 + i * 0.022; }
    tone(1319, 0.6, { vol: 0.12, at: 1.3, type: 'triangle' });
    tone(1760, 0.8, { vol: 0.1, at: 1.38, type: 'triangle' });
  },

  // system
  lock() { [392, 523, 659, 784].forEach((f, i) => tone(f, i === 3 ? 0.5 : 0.14, { type: 'square', vol: 0.06, at: i * 0.1 })); },
  xTick() { tone(880, 0.08, { type: 'square', vol: 0.05 }); },
  xDone() { [784, 587, 392].forEach((f, i) => tone(f, 0.16, { type: 'square', vol: 0.06, at: i * 0.1 })); },
  stop() { tone(800, 0.35, { slide: 200, vol: 0.12, type: 'triangle' }); },
  good() { tone(1047, 0.12, { type: 'square', vol: 0.04 }); tone(1568, 0.2, { type: 'square', vol: 0.04, at: 0.08 }); },
};

// play('name') — silently does nothing before the first user interaction
export function sfx(name) {
  const c = ctx();
  if (!c || !S[name]) return;
  if (c.state === 'suspended') { c.resume().catch(() => {}); return; }
  try { S[name](); } catch (e) { console.warn('sfx failed:', name, e); }   // never let audio break the visuals
}

export const sfxNames = () => Object.keys(S);
export const sfxState = () => (ac ? ac.state : 'none');

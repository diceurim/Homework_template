import { IntroSwipe } from './intro-swipe.js';
import { MP, CFG } from './config.js';
import { coverMap, toScreen } from './geometry.js';
import { Tracker } from './tracker.js';
import { GestureEngine } from './gestures.js';
import {
  FX, Sword, Axe, AxeThrow, Charge, Lightning, MonkFx, ArrowShot, drawArcher, archerGeom,
  SorcererFx, FireballShot, MeltFx, HealFx, RogueFx, ThrownDagger, DiceHold, DiceRoll,
} from './effects.js';
import { Shatter } from './shatter.js';
import { Warp } from './warp.js';
import { drawSkeleton } from './skeleton.js';
import { mountIcons, iconSVG } from './icons.js';
import * as ui from './ui.js';
import { Demo, DEMO_MS } from './demo.js';
import { initBgm } from './bgm.js';
import { sfx } from './sfx.js';

// event → sound effect (impacts are triggered where they happen on screen)
const SFX_ON = {
  'warrior:start': 'swordDraw', 'warrior:swing': 'swing',
  'archer:draw': 'draw', 'archer:fire': 'loose', 'archer:fizzle': 'fizzle',
  'wizard:start': 'charge', 'wizard:fire': 'lightning',
  'monk:start': 'bell',
  'sorcerer:start': 'gather', 'sorcerer:ready': 'ready', 'sorcerer:fire': 'fireball',
  'cleric:start': 'heal',
  'barbarian:start': 'axeDraw', 'barbarian:swing': 'swing', 'barbarian:throw': 'axeThrow',
  'rogue:start': 'daggerReady', 'rogue:throw': 'daggerThrow',
  'dice:grab': 'grab', 'dice:shake': 'rattle', 'dice:roll': 'roll',
  'role:lock': 'lock', 'role:reset': 'xDone', 'stop': 'stop',
};
import { ring as pxRing, stroke as pxStroke, FG as PX_FG, BG as PX_BG } from './pixel.js';

const params = new URLSearchParams(location.search);
const DEBUG = params.has('debug');
const TEST_SRC = params.get('test'); // ?test=path/to/image.jpg → feed a still image instead of the webcam
// phones / tablets: lighter camera + inference settings
const MOBILE = matchMedia('(pointer: coarse)').matches || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
const INFER_W = MOBILE ? CFG.inferWidthMobile : CFG.inferWidth;

const $ = (s) => document.querySelector(s);
const video = $('#video');
const fxC = $('#fx');
const bonesC = $('#bones');
const fxCtx = fxC.getContext('2d');
const bonesCtx = bonesC.getContext('2d');
const shatter = new Shatter($('#shatter'), { lite: MOBILE });
const warp = new Warp($('#warp'));
const tracker = new Tracker();
const engine = new GestureEngine();
const fx = new FX();
const JOBS = ['warrior', 'archer', 'wizard', 'monk', 'sorcerer', 'cleric', 'barbarian', 'rogue'];
const jobsBar = $('#jobs');

let W = 0, H = 0, P = CFG.pixel, map = null;
let worker = null, ready = false, busy = false, pending = false, frameId = 0;
let modelTimer = 0;
let bonesDirty = true;
let stats = { n: 0, t0: performance.now(), fps: 0, ms: 0 };
let lastRender = performance.now();

mountIcons();
document.querySelector('#diceBtn .icon').innerHTML = iconSVG('dice');
initBgm(document.querySelector('#bgmBtn'));
if (DEBUG) $('#debug').hidden = false;

// ---------------- layout ----------------
function layout() {
  W = window.innerWidth;
  H = window.innerHeight;
  P = W < 700 ? 3 : CFG.pixel;
  for (const c of [fxC, bonesC]) {
    c.width = Math.ceil(W / P);
    c.height = Math.ceil(H / P);
    c.style.width = `${c.width * P}px`;   // exact integer scale: 1 canvas px = P CSS px
    c.style.height = `${c.height * P}px`;
  }
  fxCtx.imageSmoothingEnabled = false;
  bonesCtx.imageSmoothingEnabled = false;
  shatter.resize(W, H);
  warp.resize(W, H);
  updateMap();
  bonesDirty = true;
  // toast sits just above the role bar, whatever its height (1 or 2 rows)
  document.documentElement.style.setProperty('--bar-top', `${Math.round(H - jobsBar.getBoundingClientRect().top)}px`);
}
function updateMap() {
  map = video.videoWidth ? coverMap(video.videoWidth, video.videoHeight, W, H) : null;
}
window.addEventListener('resize', layout);
if (document.fonts) document.fonts.ready.then(layout);
// mobile: rotating the phone resizes the viewport a moment after the event fires
window.addEventListener('orientationchange', () => setTimeout(layout, 250));
video.addEventListener('loadedmetadata', () => { updateMap(); bonesDirty = true; });
video.addEventListener('resize', () => { updateMap(); bonesDirty = true; });
layout();

// landmark → pixel-canvas coordinates (shared by skeleton and effects)
const pt = (t, i) => {
  const s = toScreen(map, t.lm[i][0], t.lm[i][1]);
  return [s[0] / P, s[1] / P];
};
const palmPx = (t) => (t.palmImg * map.dh) / P;

const world = {
  now: 0, P: 0, cw: 0, ch: 0,
  tracks: tracker.byId, pt, palm: palmPx,
  archer: engine.archer, warp,
  snap: snapFx,
  sfx,
};

// Copy of the (mirrored, cover-cropped) video inside `box` [x, y, w, h] in fx-canvas pixels.
// Used by effects that break the screen image into pieces (ROGUE dagger hits).
function snapFx(box) {
  if (!map || !video.videoWidth) return null;
  const c = document.createElement('canvas');
  c.width = Math.max(1, box[2]);
  c.height = Math.max(1, box[3]);
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = false;
  g.setTransform(-1, 0, 0, 1, W / P - box[0], -box[1]);
  g.drawImage(video, map.ox / P, map.oy / P, map.dw / P, map.dh / P);
  return c;
}

// ---------------- head position (CLERIC) ----------------
// Face box from the worker (normalized, un-mirrored frame). Without a face, guess: above the
// cleric's hand side of the screen centre, upper third.
let lastFace = null;      // { x, y, w, h, t }
function headPx() {
  if (map && lastFace && performance.now() - lastFace.t < 1500) {
    const f = lastFace;
    const top = toScreen(map, f.x + f.w / 2, f.y - f.h * 0.28);
    const wpx = (f.w * map.dw) / P;
    return { x: top[0] / P, y: top[1] / P, w: wpx * 1.25 };
  }
  return { x: fxC.width / 2, y: fxC.height * 0.16, w: fxC.width * 0.2 };
}
function refreshWorld(now) {
  world.now = now;
  world.P = P;
  world.cw = fxC.width;
  world.ch = fxC.height;
  world.tracks = tracker.byId;
  world.archer = engine.archer;
  world.barbOn = engine.barb.on;
}

// ---------------- camera ----------------
async function testStream(src) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = src;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const g = c.getContext('2d');
  const paint = () => { g.drawImage(img, 0, 0); requestAnimationFrame(paint); };
  paint();
  return c.captureStream(30);
}

async function startCamera() {
  ui.status('cam', 'CAMERA: REQUESTING', { busy: true });
  try {
    if (!TEST_SRC && !(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)) {
      throw Object.assign(new Error('getUserMedia unavailable'), { name: 'NotSupportedError' });
    }
    const stream = TEST_SRC ? await testStream(TEST_SRC) : await openCamera();
    video.srcObject = stream;
    await video.play();
    updateMap();
    ui.status('cam', `CAMERA: ON ${video.videoWidth}x${video.videoHeight}`);
    scheduleFrame();
    return true;
  } catch (e) {
    const msg = {
      NotAllowedError: 'CAMERA BLOCKED. ALLOW CAMERA ACCESS IN THE ADDRESS BAR, THEN RETRY.',
      SecurityError: 'CAMERA BLOCKED. OPEN THIS PAGE FROM HTTPS OR LOCALHOST.',
      NotFoundError: 'NO CAMERA FOUND. CONNECT A WEBCAM, THEN RETRY.',
      NotReadableError: 'CAMERA IS BUSY. CLOSE OTHER APPS USING IT (DISCORD, ZOOM...), THEN RETRY.',
      OverconstrainedError: 'CAMERA DOES NOT SUPPORT THE REQUESTED MODE.',
      NotSupportedError: 'THIS BROWSER CANNOT ACCESS THE CAMERA. USE A RECENT CHROME OR SAFARI.',
    }[e.name] || `CAMERA ERROR: ${String(e.message || e).toUpperCase()}`;
    ui.status('cam', 'CAMERA: FAILED', { error: true, action: { label: 'RETRY', fn: retryCamera } });
    ui.showError(msg, retryCamera);
    return false;
  }
}
// Front camera. Phones get a smaller request (less heat / battery); if the device rejects
// the constraints, fall back to whatever front camera it offers.
async function openCamera() {
  const size = MOBILE ? { width: { ideal: 960 }, height: { ideal: 540 } } : { width: { ideal: 1280 }, height: { ideal: 720 } };
  try {
    return await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', ...size, frameRate: { ideal: 30 } },
      audio: false,
    });
  } catch (e) {
    if (e.name !== 'OverconstrainedError') throw e;
    return navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
  }
}

function retryCamera() {
  ui.hideError();
  const s = video.srcObject;
  if (s) s.getTracks().forEach((t) => t.stop());
  video.srcObject = null;
  startCamera();
}

// ---------------- worker ----------------
const STAGE = { sdk: 'LOADING SDK', wasm: 'LOADING WASM', model: 'LOADING MODEL', fallback: 'GPU FAILED, USING CPU' };

function startWorker() {
  if (worker) worker.terminate();
  ready = false;
  busy = false;
  pending = false;
  ui.status('model', 'MODEL: LOADING', { busy: true });
  worker = new Worker(new URL('./worker.js', import.meta.url));
  worker.onmessage = onWorker;
  worker.onerror = (e) => modelFailed(e.message || 'worker error');
  worker.postMessage({ type: 'init', base: MP.base, model: MP.model, faceModel: MP.faceModel, gpuTimeoutMs: CFG.gpuInitTimeoutMs });
  clearTimeout(modelTimer);
  modelTimer = setTimeout(() => { if (!ready) modelFailed('MODEL LOAD TIMED OUT. CHECK YOUR CONNECTION.'); }, CFG.modelTimeoutMs);
}

function modelFailed(msg) {
  clearTimeout(modelTimer);
  ready = false;
  ui.status('model', 'MODEL: FAILED', { error: true, action: { label: 'RETRY', fn: startWorker } });
  ui.showError(`HAND MODEL ERROR: ${String(msg).toUpperCase()}`, startWorker);
}

function onWorker({ data: m }) {
  if (m.type === 'status') {
    ui.status('model', `MODEL: ${STAGE[m.stage] || m.stage}`, { busy: m.stage !== 'fallback' });
  } else if (m.type === 'ready') {
    clearTimeout(modelTimer);
    ready = true;
    ui.status('model', `MODEL: READY (${m.delegate})`);
    if (video.readyState >= 2 && !busy) sendFrame();
  } else if (m.type === 'face-error') {
    console.warn('face detector unavailable, CLERIC uses a guessed head position:', m.msg);
  } else if (m.type === 'error') {
    modelFailed(m.msg);
  } else if (m.type === 'result') {
    busy = false;
    onResult(m);
    if (pending && ready) sendFrame();   // jump straight to the newest frame
  }
}

// ---------------- frame pump: one frame in flight, newest wins ----------------
const HAS_RVFC = 'requestVideoFrameCallback' in HTMLVideoElement.prototype;
function scheduleFrame() {
  if (HAS_RVFC) video.requestVideoFrameCallback(onVideoFrame);
  else requestAnimationFrame(() => onVideoFrame());
}
function onVideoFrame() {
  scheduleFrame();
  if (!ready || video.readyState < 2) return;
  if (busy) { pending = true; return; }
  sendFrame();
}
async function sendFrame() {
  busy = true;
  pending = false;
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw) { busy = false; return; }
  const iw = Math.min(INFER_W, vw);
  const ih = Math.round((vh * iw) / vw);
  const ts = performance.now();
  try {
    const bmp = await grabFrame(iw, ih);
    const wantFace = engine.wantFace || !!fx.find((x) => x instanceof HealFx);
    worker.postMessage({ type: 'frame', bitmap: bmp, ts, id: ++frameId, wantFace }, [bmp]);
  } catch (e) {
    busy = false;
  }
}

// Downscaled ImageBitmap of the current video frame. Some mobile browsers (older Safari)
// reject createImageBitmap's resize options; then scale through a small canvas instead.
let resizeOpts = true;
let scaleCanvas = null;
async function grabFrame(iw, ih) {
  if (resizeOpts) {
    try {
      return await createImageBitmap(video, { resizeWidth: iw, resizeHeight: ih, resizeQuality: 'low' });
    } catch (e) {
      resizeOpts = false;
    }
  }
  if (!scaleCanvas) {
    scaleCanvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(iw, ih) : document.createElement('canvas');
  }
  if (scaleCanvas.width !== iw || scaleCanvas.height !== ih) {
    scaleCanvas.width = iw;
    scaleCanvas.height = ih;
  }
  scaleCanvas.getContext('2d').drawImage(video, 0, 0, iw, ih);
  return createImageBitmap(scaleCanvas);
}

// ---------------- results → tracks → gestures → effects ----------------
function onResult(m) {
  if (!map) updateMap();
  if (m.faceChecked && m.face) lastFace = { ...m.face, t: performance.now() };
  const aspect = video.videoWidth / video.videoHeight || 16 / 9;
  const lost = m.skipped ? [] : tracker.update(m.hands, m.ts, aspect);
  for (const id of lost) fx.removeTrack(id);          // hand gone → its effects stop now
  if (!m.skipped) {
    refreshWorld(performance.now());
    const evs = engine.update(tracker.tracks, m.ts);
    const navigating = intro.mode === 'welcome' || intro.mode === 'tour';
    if (introSwipe.update(tracker.tracks, m.ts, ready && navigating && performance.now() >= intro.diceUntil)) {
      tourNext(performance.now());
    }
    for (const e of evs) handle(e);
  }
  bonesDirty = true;
  if (tracker.tracks.length === 0) drawBonesNow();     // clear immediately

  stats.n++;
  stats.ms = stats.ms * 0.8 + (m.ms || 0) * 0.2;
  const now = performance.now();
  if (now - stats.t0 > 1000) {
    stats.fps = Math.round((stats.n * 1000) / (now - stats.t0));
    stats.n = 0;
    stats.t0 = now;
    ui.status('perf', `TRACK: ${stats.fps} FPS / ${Math.round(stats.ms)} MS`);
  }
}

function handle(e) {
  const now = performance.now();
  refreshWorld(now);
  introNote(e, now);
  if (SFX_ON[e.type]) sfx(SFX_ON[e.type]);
  else if (e.type === 'archer:ready' && !engine.barb.on) sfx('nock');
  switch (e.type) {
    case 'warrior:start':
      fx.add(new Sword(e.id, now));
      ui.toast('FIGHTER: 검을 쥐었어요! 휘두르세요');
      break;
    case 'warrior:swing': {
      const s = fx.find((x) => x instanceof Sword && !(x instanceof Axe) && x.id === e.id);
      if (s) s.swing(now, e.sx, world);
      break;
    }
    case 'warrior:end':
      fx.remove((x) => x instanceof Sword && !(x instanceof Axe) && x.id === e.id);
      break;
    case 'archer:ready':
      if (!engine.barb.on) ui.toast('RANGER: 한 주먹을 뒤로 당기세요');
      break;
    case 'archer:fire': {
      const G = archerGeom(world) || archerFallback(e);
      if (G) {
        fx.add(new ArrowShot(G.f, G.aim, G.palm, now, (target) => {
          shatter.start([target[0] * P, target[1] * P], performance.now(), video, map, fxC, P);
          sfx('glass');
        }));
      }
      ui.toast('RANGER: LOOSE!');
      break;
    }
    case 'archer:fizzle':
      ui.toast(e.reason === 'early' ? 'RANGER: 조금 더 당기세요' : 'RANGER: 너무 오래 당겼어요');
      break;
    case 'wizard:start':
      fx.add(new Charge(e.id, now));
      ui.toast('WIZARD: CHARGING');
      break;
    case 'wizard:fire':
      fx.add(new Lightning(e.id, now));
      ui.toast('WIZARD: LIGHTNING!');
      break;
    case 'wizard:end':
      fx.remove((x) => x instanceof Charge && x.id === e.id);
      break;
    case 'monk:start':
      fx.add(new MonkFx(e.ids, now));
      ui.toast('MONK: RESONANCE');
      break;
    case 'monk:end':
      fx.remove((x) => x instanceof MonkFx);
      break;
    case 'sorcerer:start':
      fx.add(new SorcererFx(e.ids, now));
      ui.toast('SORCERER: GATHERING FIRE');
      break;
    case 'sorcerer:ready': {
      const s = fx.find((x) => x instanceof SorcererFx);
      if (s) s.ready(now);
      ui.toast('SORCERER: 앞으로 미세요!');
      break;
    }
    case 'sorcerer:fire': {
      const s = fx.find((x) => x instanceof SorcererFx);
      const g = s && s.center(world);
      fx.remove((x) => x instanceof SorcererFx);
      if (g) {
        fx.add(new FireballShot(g.c, g.palm, now, (c) => {
          const t = performance.now();
          warp.melt(t, [c[0] * P, c[1] * P]);
          sfx('boom');
          sfx('melt');
          fx.add(new MeltFx(c, t));
        }));
      }
      ui.toast('SORCERER: FIREBALL!');
      break;
    }
    case 'sorcerer:end':
      fx.remove((x) => x instanceof SorcererFx);
      if (e.reason === 'early') ui.toast('SORCERER: 3초 동안 유지하세요');
      else if (e.reason === 'late') ui.toast('SORCERER: 불꽃이 꺼졌어요');
      break;
    case 'cleric:start':
      fx.remove((x) => x instanceof HealFx);
      fx.add(new HealFx(now, headPx));
      ui.toast('CLERIC: HEAL +20 HP');
      break;
    case 'barbarian:start':
      fx.remove((x) => x instanceof Sword);
      for (const id of e.ids) fx.add(new Axe(id, now));
      ui.toast('두 주먹! 벌리면 도끼 투척 / 한 손 당기면 활');
      break;
    case 'barbarian:swing': {
      const s = fx.find((x) => x instanceof Axe && x.id === e.id);
      if (s) s.swing(now, e.sx, world);
      break;
    }
    case 'barbarian:end':
      fx.remove((x) => x instanceof Axe);
      break;
    case 'barbarian:throw': {
      // both axes fly into the screen and bite in; the screen splits in half
      const axes = fx.list.filter((x) => x instanceof Axe && x.last)
        .map((x) => {
          const L = x.last;
          const c = [(L.base[0] + L.tip[0]) / 2, (L.base[1] + L.tip[1]) / 2];
          // cap the size so big hands in frame don't give screen-filling axes
          const palm = Math.min(L.palm, fxC.height * 0.08);
          return { c, ang: Math.atan2(L.d[1], L.d[0]), palm, bw: Math.min(L.bw, 3), outward: 0 };
        })
        .sort((a, b) => a.c[0] - b.c[0]);
      fx.remove((x) => x instanceof Axe);
      if (axes.length) {
        axes.forEach((a, i) => { a.outward = axes.length === 1 ? 1 : (i === 0 ? -1 : 1); });
        const cw = fxC.width, ch = fxC.height;
        const hits = axes.length === 1 ? [[cw * 0.5, ch * 0.4]]
          : [[cw * 0.46, ch * 0.34], [cw * 0.54, ch * 0.6]];
        fx.add(new AxeThrow(axes, hits, now, (hs) => {
          shatter.split(hs.map((p) => [p[0] * P, p[1] * P]), performance.now(), video, map, fxC, P);
          sfx('split');
        }));
      }
      ui.toast('BARBARIAN: 도끼 투척!');
      break;
    }
    case 'rogue:start':
      fx.add(new RogueFx(e.id, now));
      ui.toast('ROGUE: DAGGER READY');
      break;
    case 'rogue:throw': {
      const r = fx.find((x) => x instanceof RogueFx && x.id === e.id);
      const g = r && r.spot(world);
      if (g && now >= r.reload) {
        // a volley: several daggers fan out along the shake direction
        for (let i = 0; i < CFG.daggersPerThrow; i++) {
          const n = fx.list.filter((x) => x instanceof ThrownDagger);
          if (n.length >= CFG.maxDaggers) fx.remove((x) => x === n[0]);
          fx.add(new ThrownDagger(g.p, [e.dx, e.dy], g.palm, now, world, i * 70));
        }
        r.thrown(now);
      }
      break;
    }
    case 'rogue:end':
      fx.remove((x) => x instanceof RogueFx && x.id === e.id);
      break;
    case 'dice:grab':
      fx.remove((x) => x instanceof DiceHold && x.id === e.id);
      fx.add(new DiceHold(e.id, now));
      ui.toast('주사위: 3번 흔드세요');
      break;
    case 'dice:shake': {
      const d = fx.find((x) => x instanceof DiceHold && x.id === e.id);
      if (d) d.shake(e.n, now);
      break;
    }
    case 'dice:roll': {
      const d = fx.find((x) => x instanceof DiceHold && x.id === e.id);
      const g = d && d.spot(world);
      fx.remove((x) => x instanceof DiceHold && x.id === e.id);
      fx.remove((x) => x instanceof DiceRoll);
      const from = g ? g.c : [fxC.width / 2, fxC.height * 0.7];
      fx.add(new DiceRoll(from, g ? g.palm : fxC.height * 0.08, e.value, now, d && d.die));
      setTimeout(() => ui.toast(`주사위: ${e.value}`), 1300);
      break;
    }
    case 'dice:drop':
      fx.remove((x) => x instanceof DiceHold && x.id === e.id);
      break;
    case 'role:lock':
      // the class is fixed: other roles' leftovers go away (dice is not a class)
      fx.remove((x) => x.job !== e.job && x.job !== 'dice');
      ui.setLocked(e.job);
      ui.toast(`CLASS: ${ui.JOB_NAME[e.job]}`, 1800);
      break;
    case 'role:reset':
      intro.quiet = true;            // after the first class, resets just reset — no guide again
      stopAll();
      ui.setLocked(null);
      ui.toast('직업이 해제됐어요', 1800);
      break;
    case 'stop':
      stopAll();
      ui.toast('STOP');
      break;
    default:
      break;
  }
}

// archer:fire is emitted after the engine moved to cooldown, so rebuild geometry from ids
function archerFallback(e) {
  const front = tracker.byId.get(e.frontId), back = tracker.byId.get(e.backId);
  if (!front || !back) return null;
  const c = (t) => {
    let x = 0, y = 0;
    for (const i of [0, 5, 9, 13, 17]) { const p = pt(t, i); x += p[0]; y += p[1]; }
    return [x / 5, y / 5];
  };
  const f = c(front), b = c(back);
  const d = [f[0] - b[0], f[1] - b[1]];
  const l = Math.hypot(d[0], d[1]) || 1;
  return { f, aim: l < 1 ? [1, 0] : [d[0] / l, d[1] / l], palm: palmPx(front) };
}

function stopAll() {
  fx.clear();
  shatter.clear();
  warp.off();
  fxCtx.clearRect(0, 0, fxC.width, fxC.height);
}

// ---------------- render loop (60 fps; reuses the latest inference) ----------------
function drawBonesNow() {
  bonesDirty = false;
  if (!map) { bonesCtx.clearRect(0, 0, bonesC.width, bonesC.height); return; }
  drawSkeleton(bonesCtx, tracker.tracks, pt);
}

function render(now) {
  requestAnimationFrame(render);
  const dt = now - lastRender;
  lastRender = now;
  if (bonesDirty) drawBonesNow();

  refreshWorld(now);
  fxCtx.clearRect(0, 0, fxC.width, fxC.height);
  let archerLive = false;
  if (map) {
    archerLive = drawArcher(fxCtx, world);
    fx.draw(fxCtx, world);
  }
  shatter.draw(now);
  warp.render(video, map, now, dt);

  const act = engine.activeJobs();
  const live = fx.liveJobs();
  if (archerLive || (shatter.active && shatter.mode !== 'split')) live.add('archer');
  if (shatter.active && shatter.mode === 'split') live.add('barbarian');
  for (const j of JOBS) ui.setJob(j, { active: act.has(j), live: live.has(j) });

  drawX(now);
  updateIntro(now);
  if (!introEl.hidden) demo.draw(now);
  if (DEBUG) debugPanel();
}

// ---------------- X (clear class) progress ----------------
function drawX() {
  const x = engine.xInfo;
  if (!x || !map) { drawX.left = null; return; }
  const s = toScreen(map, x.p[0], x.p[1]);
  const c = [s[0] / P, s[1] / P];
  const r = Math.max(12, fxC.height * 0.1);
  // loading ring around the X: a dark track, and a solid white stroke that fills clockwise over 3 s
  const steps = Math.ceil(Math.PI * 2 * r * 1.5);
  const end = x.k * Math.PI * 2;
  fxCtx.fillStyle = PX_BG;
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    fxCtx.fillRect(Math.round(c[0] + Math.sin(a) * r) - 2, Math.round(c[1] - Math.cos(a) * r) - 2, 5, 5);
  }
  fxCtx.fillStyle = '#555';
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    fxCtx.fillRect(Math.round(c[0] + Math.sin(a) * r) - 1, Math.round(c[1] - Math.cos(a) * r) - 1, 3, 3);
  }
  fxCtx.fillStyle = PX_FG;
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    if (a > end) break;
    fxCtx.fillRect(Math.round(c[0] + Math.sin(a) * r) - 1, Math.round(c[1] - Math.cos(a) * r) - 1, 3, 3);
  }
  // leading head of the bar
  fxCtx.fillRect(Math.round(c[0] + Math.sin(end) * r) - 2, Math.round(c[1] - Math.cos(end) * r) - 2, 5, 5);
  // remaining seconds in the middle
  const left = Math.max(1, Math.ceil((CFG.xHoldMs / 1000) * (1 - x.k)));
  const k = r * 0.35;
  pxStroke(fxCtx, [[c[0] - k, c[1] - k], [c[0] + k, c[1] + k]], 2);
  pxStroke(fxCtx, [[c[0] + k, c[1] - k], [c[0] - k, c[1] + k]], 2);
  if (x.k > 0.98) pxRing(fxCtx, c[0], c[1], r * 1.35, 1);
  if (left !== drawX.left) { drawX.left = left; ui.toast(`X 유지: ${left}초`, 700); sfx('xTick'); }
}

// ---------------- intro ----------------
// 1) TOUR (practice): each class demo plays twice while the player copies it. Nothing locks in.
// 2) PICK: from now on the first class actually performed locks in.
// 3) LOCKED: shows the class, then how to clear it (X).
// The dice button can show the dice demo at any time.
const GUIDE = {
  warrior: '한 손으로 주먹을 쥐고, 0.5초 뒤에 휘두르세요',
  archer: '두 주먹을 쥔 뒤, 한 손만 뒤로 당겼다가 펴세요',
  wizard: '엄지와 검지로 L자를 만들고 화면을 겨누세요',
  monk: '기도하듯 두 손바닥을 맞대세요',
  sorcerer: '손목을 맞대고 위아래로 손을 벌려 3초, 앞으로 미세요',
  cleric: '펼친 손바닥을 1.5초 동안 보여주세요',
  barbarian: '두 주먹을 쥐면 도끼! 양옆으로 확 벌리거나 함께 휘둘러 던지세요',
  rogue: '엄지를 척 올리고, 손을 흔드세요',
  dice: '손을 폈다가 오므려 주사위를 쥐고, 3번 흔들어 던지세요',
};
// events that count as "you did it" for the practice feedback
const DID = {
  'warrior:start': 'warrior', 'archer:draw': 'archer', 'archer:fire': 'archer', 'wizard:start': 'wizard',
  'wizard:fire': 'wizard', 'monk:start': 'monk', 'sorcerer:start': 'sorcerer', 'cleric:start': 'cleric',
  'barbarian:start': 'barbarian', 'barbarian:throw': 'barbarian', 'rogue:start': 'rogue', 'dice:grab': 'dice', 'dice:roll': 'dice',
};
// Dice practice follows all class demonstrations without becoming a selectable class.
const TOUR_STEPS = [...JOBS, 'dice'];
const introSwipe = new IntroSwipe();
const SWIPE_HINT = '검지만 펴서 화면 오른쪽으로 넘기세요. 다시 넘길 때는 손을 접었다 펴세요.';
const introEl = $('#intro');
const demo = new Demo($('#demo'));
const skipBtn = $('#skipIntro');
const nextBtn = $('#nextIntro');
// quiet: the guide runs once per page load (tour → pick → first class). After a class reset it stays hidden.
const WELCOME = [
  'GM의 안내에 따라 우리는 지금부터 직업을 선택해야 합니다.',
  '다음의 동작들을 익히고',
  '당신에게 가장 잘 맞는 직업을 선택하세요.',
].join('\n');
const intro = { mode: 'welcome', welcomeAt: null, i: 0, itemAt: null, lockedAt: 0, closed: false, goodUntil: 0, diceUntil: 0, quiet: false, cache: {} };
engine.practice = true;              // until the tour ends, gestures are practice only

function introSet(key, text) {
  if (intro.cache[key] === text) return;
  intro.cache[key] = text;
  if (key === 'meter') introEl.querySelector('.meter i').style.transform = `scaleX(${text})`;
  else if (key === 'title') introEl.querySelector('.title').innerHTML = text;
  else if (key === 'skip') skipBtn.textContent = text;
  else if (key === 'next') nextBtn.hidden = !text;
  else introEl.querySelector(`.${key}`).textContent = text;
}
function introNote(e, now) {
  const j = DID[e.type];
  if (j && intro.mode === 'tour' && j === TOUR_STEPS[intro.i]) {
    if (now >= intro.goodUntil) sfx('good');
    intro.goodUntil = now + 1500;
  }
}
function endTour(now) {
  intro.mode = 'pick';
  engine.practice = false;
  stopAll();
  engine.softReset(now, 400);        // a gesture still held from practice must be made again
  ui.toast('이제 직업을 골라요!', 1800);
}
function tourNext(now) {
  if (intro.mode !== 'welcome' && intro.mode !== 'tour') return;
  introSwipe.samples.clear();
  introSwipe.blocked = true;
  introSwipe.releaseAt = null;
  intro.goodUntil = 0;
  if (intro.mode === 'welcome') { intro.mode = 'tour'; intro.i = 0; intro.itemAt = now; return; }
  intro.i++;
  intro.itemAt = now;
  if (intro.i >= TOUR_STEPS.length) endTour(now);
}
function startTour(now) {
  introSwipe.reset();
  resetRoles();
  intro.quiet = false;             // INTRO button in help: the guide plays again on request
  intro.mode = 'welcome';
  intro.welcomeAt = now;
  intro.i = 0;
  intro.itemAt = now;
  intro.closed = false;
  engine.practice = true;
}
function updateIntro(now) {
  const show = (on) => { if (introEl.hidden === on) introEl.hidden = !on; };
  if (!ready) { show(false); ui.setSpot(null); return; }

  // dice demo (dice button) — shown over everything else
  if (now < intro.diceUntil) {
    show(true);
    demo.play('dice', now);
    introSet('title', '&gt;주사위 굴리기');
    introSet('line', GUIDE.dice);
    introSet('meter', (1 - (intro.diceUntil - now) / (DEMO_MS.dice * 2)).toFixed(2));
    introSet('sub', '주사위는 직업과 상관없이 언제든 쓸 수 있어요');
    introSet('skip', '닫기');
    introSet('next', '');
    return;
  }

  if (intro.quiet && intro.mode !== 'tour' && intro.mode !== 'welcome') { show(false); ui.setSpot(null); return; }
  introEl.classList.toggle('welcome', intro.mode === 'welcome');

  if (intro.mode === 'welcome') {
    if (intro.welcomeAt === null) intro.welcomeAt = now;
    show(true);
    introSet('title', '<span class="brand-type">TRPG.WEB</span>에 오신 것을 환영합니다.');
    demo.play('swipe', now);
    introSet('line', '검지만 펴서 화면 오른쪽으로 넘기면\n다음 단계로 이동합니다.');
    introSet('meter', 0);
    introSet('sub', '다시 넘길 때는 손을 접었다 펴세요.');
    introSet('skip', '건너뛰기');
    introSet('next', '1');
    ui.setSpot(null);
    return;
  }

  if (intro.mode === 'tour') {
    if (intro.itemAt === null) intro.itemAt = now;
    const j = TOUR_STEPS[intro.i];
    const progress = (intro.i + 1) / TOUR_STEPS.length;
    show(true);
    demo.play(j, intro.itemAt);
    introSet('title', `&gt;따라 해보세요 ${intro.i + 1}/${TOUR_STEPS.length}`);
    introSet('line', `${j === 'dice' ? '주사위 굴리기' : ui.JOB_NAME[j]}: ${GUIDE[j]}`);
    introSet('meter', progress.toFixed(2));
    introSet('sub', SWIPE_HINT);
    introSet('skip', '건너뛰기');
    introSet('next', '1');
    ui.setSpot(j === 'dice' ? null : j, null);
    return;
  }

  introSet('next', '');
  if (engine.role) {
    if (intro.mode !== 'locked' || intro.lockedJob !== engine.role) {
      intro.mode = 'locked';
      intro.lockedJob = engine.role;
      intro.lockedAt = now;
      intro.closed = false;
      introSet('title', `&gt;당신은 ${ui.JOB_NAME[engine.role]}!`);
      introSet('line', GUIDE[engine.role]);
      introSet('meter', 1);
      introSet('sub', '바꾸려면 두 검지로 X자를 2초 만들거나 RESET을 누르세요');
      introSet('skip', '닫기');
      ui.setSpot(null);
    }
    // the class's own move first, then how to clear it (X)
    demo.play(now - intro.lockedAt < DEMO_MS[engine.role] ? engine.role : 'x', now);
    show(!intro.closed && now - intro.lockedAt < DEMO_MS[engine.role] + DEMO_MS.x);
    return;
  }

  if (intro.mode === 'locked') { intro.mode = 'pick'; intro.closed = false; }
  show(!intro.closed);
  introSet('title', '&gt;이제 직업을 고르세요');
  introSet('sub', '처음 해낸 동작으로 직업이 정해져요');
  introSet('skip', '닫기');
  const pend = engine.pendingJobs(now);
  let best = null, bk = 0.04;
  for (const [j, k] of pend) if (k > bk) { best = j; bk = k; }
  if (best) {
    introSet('line', `${ui.JOB_NAME[best]}: ${GUIDE[best]}`);
    introSet('meter', bk.toFixed(2));
    ui.setSpot(best, bk);
    demo.play(best, now);
    intro.nextAt = now + 1200;
    return;
  }
  if (!intro.nextAt || now >= intro.nextAt) {
    intro.idx = ((intro.idx ?? -1) + 1) % JOBS.length;
    intro.nextAt = now + DEMO_MS[JOBS[intro.idx]];
  }
  const j = JOBS[intro.idx];
  demo.play(j, now);
  introSet('line', `${ui.JOB_NAME[j]}: ${GUIDE[j]}`);
  introSet('meter', 0);
  ui.setSpot(intro.closed ? null : j, null);
}
requestAnimationFrame(render);

function debugPanel() {
  const r = (v) => Math.round(v);
  const lines = tracker.tracks.map((t) => {
    const f = t.f;
    if (!f) return `#${t.id}`;
    return [
      `#${t.id} ${t.handed === 'Left' ? 'R' : 'L'}-HAND palm=${f.palmImg.toFixed(3)} y=${f.center[1].toFixed(2)}`,
      ` bend ${f.bends.map(r).join(' ')} thumb ${r(f.thumbBend)} out ${f.thumbOut.toFixed(2)}`,
      ` ext ${f.ext.map((x) => (x ? 1 : 0)).join('')} curl ${f.curl.map((x) => (x ? 1 : 0)).join('')} tExt ${f.thumbExt ? 1 : 0}`,
      ` GRIP ${f.grip ? 1 : 0} ROGUE ${f.rogue ? 1 : 0} UP ${f.upright ? 1 : 0}`,
      ` FIST ${f.fist ? 1 : 0} OPEN ${f.open ? 1 : 0} L ${f.L ? 1 : 0}(${r(f.lAngle)}) FACE ${f.palmFacing ? 1 : 0}(${f.cz.toFixed(2)})`,
      ` idxZ ${f.indexDir[2].toFixed(2)}`,
    ].join('\n');
  });
  lines.push(`face ${lastFace ? Math.round(performance.now() - lastFace.t) + 'ms' : '-'}  want ${engine.wantFace ? 1 : 0}`);
  lines.push(`owner ${(engine.owner() || {}).job || '-'}`);
  lines.push(`class ${engine.role || '-'}  x ${engine.xInfo ? engine.xInfo.k.toFixed(2) : '-'}`);
  lines.push(`archer ${engine.archer.phase}  sorc ${engine.sorc.phase}  fx ${fx.list.map((e) => e.constructor.name).join(',')}`);
  $('#debug').textContent = lines.join('\n');
}

// ---------------- keys ----------------
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { ui.closePopups(); return; }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'c' || e.key === 'C') {
    resetRoles();
  } else if (e.key === '?' || e.key === 'h' || e.key === 'H') {
    ui.toggleHelp();
  }
});

function resetRoles() {
  if (intro.mode !== 'tour' && intro.mode !== 'welcome') intro.quiet = true;   // RESET / C: just clear the class, no guide again
  stopAll();
  engine.softReset(performance.now(), 300);
  engine.unlockRole();
  ui.setLocked(null);
  ui.toast('직업 초기화');
}
// touch devices have no keyboard: same actions as buttons in the help popup
$('#resetBtn').addEventListener('click', () => { ui.toggleHelp(false); resetRoles(); });
$('#closeHelpBtn').addEventListener('click', () => ui.toggleHelp(false));
$('#roleBtn').addEventListener('click', resetRoles);
$('#introBtn').addEventListener('click', () => { ui.toggleHelp(false); startTour(performance.now()); });
skipBtn.addEventListener('click', () => {
  const now = performance.now();
  if (now < intro.diceUntil) { intro.diceUntil = 0; return; }
  if (intro.mode === 'tour' || intro.mode === 'welcome') endTour(now);     // skip the practice tour → choosing starts now
  else intro.closed = true;
});
nextBtn.addEventListener('click', () => tourNext(performance.now()));
$('#diceBtn').addEventListener('click', () => {
  const now = performance.now();
  intro.diceUntil = now < intro.diceUntil ? 0 : now + DEMO_MS.dice * 2;
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    for (const id of tracker.clear()) fx.removeTrack(id);
    engine.softReset();
    engine.tracks = [];
    stopAll();
    bonesDirty = true;
  } else if (!TEST_SRC && video.srcObject) {
    // mobile OSes often stop the camera while the app is in the background
    const track = video.srcObject.getVideoTracks()[0];
    if (!track || track.readyState === 'ended') retryCamera();
    else if (video.paused) video.play().catch(() => {});
  }
});

// ?debug exposes internals for manual testing in DevTools (e.g. __trpg.handle({type:'monk:start', ids:[1,2]}))
if (DEBUG) window.__trpg = { handle, tracker, engine, fx, shatter, warp, render };

// ---------------- boot ----------------
startWorker();
startCamera();

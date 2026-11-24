import { MP, CFG } from './config.js';
import { coverMap, toScreen } from './geometry.js';
import { Tracker } from './tracker.js';
import { GestureEngine } from './gestures.js';
import { FX, Sword, Charge, Lightning, MonkFx, ArrowShot, drawArcher, archerGeom } from './effects.js';
import { Shatter } from './shatter.js';
import { Warp } from './warp.js';
import { drawSkeleton } from './skeleton.js';
import { mountIcons } from './icons.js';
import * as ui from './ui.js';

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
const JOBS = ['warrior', 'archer', 'wizard', 'monk'];

let W = 0, H = 0, P = CFG.pixel, map = null;
let worker = null, ready = false, busy = false, pending = false, frameId = 0;
let modelTimer = 0;
let bonesDirty = true;
let stats = { n: 0, t0: performance.now(), fps: 0, ms: 0 };
let lastRender = performance.now();

mountIcons();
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
}
function updateMap() {
  map = video.videoWidth ? coverMap(video.videoWidth, video.videoHeight, W, H) : null;
}
window.addEventListener('resize', layout);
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
};
function refreshWorld(now) {
  world.now = now;
  world.P = P;
  world.cw = fxC.width;
  world.ch = fxC.height;
  world.tracks = tracker.byId;
  world.archer = engine.archer;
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
  worker.postMessage({ type: 'init', base: MP.base, model: MP.model, gpuTimeoutMs: CFG.gpuInitTimeoutMs });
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
    worker.postMessage({ type: 'frame', bitmap: bmp, ts, id: ++frameId }, [bmp]);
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
  const aspect = video.videoWidth / video.videoHeight || 16 / 9;
  const lost = m.skipped ? [] : tracker.update(m.hands, m.ts, aspect);
  for (const id of lost) fx.removeTrack(id);          // hand gone → its effects stop now
  if (!m.skipped) {
    refreshWorld(performance.now());
    const evs = engine.update(tracker.tracks, m.ts);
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
  switch (e.type) {
    case 'warrior:start':
      fx.add(new Sword(e.id, now));
      ui.toast('WARRIOR: SWORD DRAWN');
      break;
    case 'warrior:swing': {
      const s = fx.find((x) => x instanceof Sword && x.id === e.id);
      if (s) s.swing(now, e.sx, world);
      break;
    }
    case 'warrior:end':
      fx.remove((x) => x instanceof Sword && x.id === e.id);
      break;
    case 'archer:ready':
      ui.toast('ARCHER: NOCK');
      break;
    case 'archer:fire': {
      const G = archerGeom(world) || archerFallback(e);
      if (G) {
        fx.add(new ArrowShot(G.f, G.aim, G.palm, now, (target) => {
          shatter.start([target[0] * P, target[1] * P], performance.now(), video, map, fxC, P);
        }));
      }
      ui.toast('ARCHER: LOOSE!');
      break;
    }
    case 'archer:fizzle':
      ui.toast(e.reason === 'early' ? 'ARCHER: TOO EARLY' : 'ARCHER: ARM TIRED');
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
  if (archerLive || shatter.active) live.add('archer');
  for (const j of JOBS) ui.setJob(j, { active: act.has(j), live: live.has(j) });

  if (DEBUG) debugPanel();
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
      ` FIST ${f.fist ? 1 : 0} OPEN ${f.open ? 1 : 0} L ${f.L ? 1 : 0}(${r(f.lAngle)}) FACE ${f.palmFacing ? 1 : 0}(${f.cz.toFixed(2)})`,
      ` idxZ ${f.indexDir[2].toFixed(2)}`,
    ].join('\n');
  });
  lines.push(`archer ${engine.archer.phase}  fx ${fx.list.map((e) => e.constructor.name).join(',')}`);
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
  stopAll();
  engine.softReset(performance.now(), 300);
  ui.toast('ROLES RESET');
}
// touch devices have no keyboard: same actions as buttons in the help popup
$('#resetBtn').addEventListener('click', () => { ui.toggleHelp(false); resetRoles(); });
$('#closeHelpBtn').addEventListener('click', () => ui.toggleHelp(false));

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

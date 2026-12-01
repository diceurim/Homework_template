/* Inference worker (classic, not module: the MediaPipe WASM loader needs importScripts).
 * Receives one downscaled ImageBitmap at a time and returns hand landmarks.
 * The main thread never sends a new frame while one is in flight, so no queue builds up. */

let HandLandmarker = null;
let fileset = null;
let landmarker = null;
let delegate = null;
let cfg = null;
let lastTs = 0;
let FaceDetector = null;
let face = null;          // created in the background after the hand model is ready
let faceLoading = false;

const post = (m) => self.postMessage(m);

self.onmessage = ({ data: m }) => {
  if (m.type === 'init') init(m);
  else if (m.type === 'frame') detect(m);
};

function create(d) {
  return HandLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: cfg.model, delegate: d },
    runningMode: 'VIDEO',
    numHands: 2,
    minHandDetectionConfidence: 0.6,
    minHandPresenceConfidence: 0.55,
    minTrackingConfidence: 0.5,
  });
}

async function init(m) {
  cfg = m;
  try {
    post({ type: 'status', stage: 'sdk' });
    self.exports = {};                       // CJS bundle writes its exports here
    importScripts(`${m.base}/vision_bundle.cjs`);
    ({ HandLandmarker, FaceDetector } = self.exports);
    const { FilesetResolver } = self.exports;

    post({ type: 'status', stage: 'wasm' });
    fileset = await FilesetResolver.forVisionTasks(`${m.base}/wasm`);

    post({ type: 'status', stage: 'model' });
    try {
      if (typeof OffscreenCanvas === 'undefined') throw new Error('OffscreenCanvas unavailable');
      landmarker = await Promise.race([
        create('GPU'),
        new Promise((_, rej) => setTimeout(() => rej(new Error('GPU init timed out')), m.gpuTimeoutMs || 15000)),
      ]);
      delegate = 'GPU';
    } catch (gpuErr) {
      post({ type: 'status', stage: 'fallback', msg: String(gpuErr && gpuErr.message || gpuErr) });
      landmarker = await create('CPU');
      delegate = 'CPU';
    }
    post({ type: 'ready', delegate });
    initFace();
  } catch (e) {
    post({ type: 'error', msg: String(e && e.message || e) });
  }
}

// Face box for the CLERIC head-pat. Optional: if it fails, the main thread falls back to a guess.
async function initFace() {
  if (faceLoading || face || !FaceDetector || !cfg.faceModel) return;
  faceLoading = true;
  try {
    face = await FaceDetector.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: cfg.faceModel, delegate: 'CPU' },
      runningMode: 'VIDEO',
      minDetectionConfidence: 0.5,
    });
    post({ type: 'face-ready' });
  } catch (e) {
    face = null;
    post({ type: 'face-error', msg: String(e && e.message || e) });
  }
}

function detectFace(bitmap, t) {
  try {
    const r = face.detectForVideo(bitmap, t);
    let best = null;
    for (const d of r.detections || []) {
      const b = d.boundingBox;
      if (b && (!best || b.width * b.height > best.width * best.height)) best = b;
    }
    if (!best) return null;
    const W = bitmap.width, H = bitmap.height;
    return { x: best.originX / W, y: best.originY / H, w: best.width / W, h: best.height / H };
  } catch (e) {
    return null;
  }
}

async function detect({ bitmap, ts, id, wantFace }) {
  if (!landmarker) {
    bitmap.close();
    post({ type: 'result', id, ts, hands: [], skipped: true });
    return;
  }
  // VIDEO mode needs strictly increasing integer timestamps (ms)
  const t = Math.max(Math.round(ts), lastTs + 1);
  lastTs = t;
  const t0 = performance.now();
  let r;
  try {
    r = landmarker.detectForVideo(bitmap, t);
  } catch (e) {
    bitmap.close();
    if (delegate === 'GPU') {
      // GPU failed at run time → rebuild on CPU once
      try { landmarker.close(); } catch (_) { /* ignore */ }
      landmarker = null;
      try {
        landmarker = await create('CPU');
        delegate = 'CPU';
        post({ type: 'ready', delegate, fallback: true });
      } catch (e2) {
        post({ type: 'error', msg: String(e2 && e2.message || e2) });
      }
    } else {
      post({ type: 'error', msg: String(e && e.message || e) });
    }
    post({ type: 'result', id, ts, hands: [], skipped: true });
    return;
  }
  let faceBox, faceChecked = false;
  if (wantFace && face) { faceBox = detectFace(bitmap, t); faceChecked = true; }
  bitmap.close();

  const hands = r.landmarks.map((lm, i) => {
    const h = r.handedness && r.handedness[i] && r.handedness[i][0];
    return {
      lm: lm.map((p) => [p.x, p.y, p.z]),
      wl: r.worldLandmarks[i].map((p) => [p.x, p.y, p.z]),
      handed: h ? h.categoryName : 'Right',
      score: h ? h.score : 0.5,
    };
  });
  post({ type: 'result', id, ts, hands, ms: performance.now() - t0, face: faceBox || null, faceChecked });
}

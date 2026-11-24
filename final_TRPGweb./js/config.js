// SDK (JS) and WASM are loaded from the SAME pinned package version.
const MP_VERSION = '0.10.21';

export const MP = {
  version: MP_VERSION,
  // unpkg: serves vision_bundle.cjs as text/javascript (jsDelivr sends application/node,
  // which importScripts rejects). SDK + /wasm come from this one URL → always the same version.
  base: `https://unpkg.com/@mediapipe/tasks-vision@${MP_VERSION}`,
  model: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
};

export const CFG = {
  // pipeline
  inferWidth: 512,          // frames are downscaled to this width before inference
  inferWidthMobile: 384,    // phones / tablets
  gpuInitTimeoutMs: 15000,  // GPU delegate init hangs on some mobile GPUs → fall back to CPU
  pixel: 4,                 // CSS px per pixel-art pixel (fx + bones layers)
  modelTimeoutMs: 45000,

  // timing
  holdMs: 250,              // gesture must hold this long to enter
  graceMs: 250,             // gesture must be unrecognized this long before it is released
                            // (also: misses shorter than this don't reset an entry hold)
  maxFxMs: 5000,            // every effect ends within 5 s
  stopLockMs: 800,          // after STOP, nothing re-enters for this long

  // finger state (world landmarks; angles in degrees, distances in palm units)
  extBend: 75,              // total MCP+PIP+DIP bend below this → extended
  extTip: 1.35,             // and wrist→tip distance above this
  curlBend: 140,            // total bend above this → curled
  curlTip: 1.1,             // or wrist→tip distance below this
  thumbBend: 55,
  thumbOut: 0.7,            // thumb tip ↔ index MCP distance
  lMin: 45, lMax: 135,      // thumb/index angle for the L shape
  facingMin: 0.3,           // |sin| of the knuckle fan in the image; ~0.6 when the palm faces the camera

  // warrior
  headY: 0.45,              // fist centre above this (normalized frame y) = near head
  swingSpeed: 5.5,          // palm widths / s
  swingGrow: 1.6,           // relative palm growth / s (moving toward camera)
  swingCooldown: 450,
  swingMs: 380,

  // archer
  drawRatio: 0.84,          // back fist palm size / front fist palm size
  drawRatioExit: 0.92,
  minDrawMs: 450,           // the "right timing": hold the draw at least this long
  maxDrawMs: 4500,
  archerCooldown: 1500,

  // wizard
  pointZ: 0.55,             // index direction z toward camera
  flickSpeed: 7,            // upward recoil, palm widths / s
  fireCooldown: 700,

  // monk
  monkTip: 0.6,
  monkWrist: 1.5,

  // tracking / smoothing
  matchDist: 0.22,
  euro: { minCutoff: 1.4, beta: 8, dCutoff: 1.0 },
  euroWorld: { minCutoff: 2.5, beta: 40, dCutoff: 1.0 },
};

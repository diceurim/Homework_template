// SDK (JS) and WASM are loaded from the SAME pinned package version.
const MP_VERSION = '0.10.21';

export const MP = {
  version: MP_VERSION,
  // unpkg: serves vision_bundle.cjs as text/javascript (jsDelivr sends application/node,
  // which importScripts rejects). SDK + /wasm come from this one URL → always the same version.
  base: `https://unpkg.com/@mediapipe/tasks-vision@${MP_VERSION}`,
  model: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
  // CLERIC needs the head position; loaded in the background after the hand model, run only on demand
  faceModel: 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite',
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

  // fighter (warrior): any one fist → sword; swing after a short ready time
  headY: 0.45,              // (legacy) no longer used for the fighter
  fighterReadyMs: 500,      // the sword must be out this long before a swing counts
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

  // sorcerer: hands stacked one above the other (catching a ball)
  cupMinDy: 0.9, cupMaxDy: 4.5,   // vertical gap between the hand centres, palm units
  cupChargeMs: 3000,        // hold this long → fireball ready
  cupReadyMaxMs: 1900,      // then push within this window (whole effect stays ≤ 5 s)
  pushRatio: 1.3,           // hands grow this much (moving toward the camera) → fire
  sorcCooldown: 1500,

  // cleric: one open palm shown to the camera
  clericHoldMs: 1500,

  // rogue: thumbs-up; shake to throw
  thumbUpDir: 0.7,          // thumb (2→4) must point this much upward in the image (−y component)
  thumbUpTop: 0.25,         // thumb tip above every other landmark by this many palm sizes
  rogueShake: 4.0,          // palm widths / s
  rogueCooldown: 220,
  daggersPerThrow: 3,
  maxDaggers: 18,

  // dice: open palm → close fingers (grab) → shake 3× → roll
  diceGrabMs: 800,          // fingers must close within this long after the hand was open
  diceShake: 2.6,           // palm widths / s for one shake stroke
  diceShakes: 3,
  diceHoldMaxMs: 5000,
  diceClawMaxBend: 200,     // mean finger bend (deg); tighter than this is a fist, not a dice grip

  // barbarian: back-of-hand fists crossed (X) → crossed axes; uncross into a line → throw
  // X pose (measured on a real capture): wrists almost touching at the bottom (~0.45 palm),
  // fists leaning outward and up like a V (~48° apart), knuckles ~1.2 palm apart
  barbXWrist: 1.8,          // wrists closer than this (palm units) …
  barbXSpread: 0.3,         // … and knuckles at least this much further apart than the wrists
  barbXAngle: 28,           // the two hand directions diverge by at least this (deg)
  barbXOut: 0.12,           // each fist leans outward (x component of wrist→knuckle direction)
  barbLineAngle: 40,        // line: hand directions roughly parallel (deg) …
  barbLineDy: 1.3,          // … fists at about the same height (palm units) …
  barbLineWrist: 1.6,       // … and wrists apart (palm units)
  barbReadyMs: 400,         // axes must be out this long before the throw counts
  barbSpread: 0.9,          // throw: wrists move apart by this much (palm units) …
  barbSpreadMs: 500,        // … within this time
  barbCooldown: 1500,

  // one gesture at a time: after these moments the gesture keeps ownership this long (ms), so the
  // follow-through (an opened hand, a leftover fist, a blurred frame) is not read as another class
  recoverMs: {
    'warrior:swing': 500, 'wizard:fire': 700, 'rogue:throw': 400, 'cleric:start': 1000,
    'archer:fire': 1500, 'archer:fizzle': 500, 'sorcerer:fire': 1500, 'barbarian:throw': 1500, 'dice:roll': 1300,
  },
  pairLostMs: 500,          // a two-hand gesture whose hand dropped out keeps ownership this long

  // class lock: cross both index fingers (X) this long to clear the class
  xHoldMs: 2000,
  xMinAngle: 35, xMaxAngle: 145,

  // tracking / smoothing
  matchDist: 0.22,
  euro: { minCutoff: 1.4, beta: 8, dCutoff: 1.0 },
  euroWorld: { minCutoff: 2.5, beta: 40, dCutoff: 1.0 },
};

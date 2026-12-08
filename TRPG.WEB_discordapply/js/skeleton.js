import { line, FG, BG } from './pixel.js';

// Same topology as HandLandmarker.HAND_CONNECTIONS (21 landmarks).
export const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];
const TIPS = new Set([4, 8, 12, 16, 20]);

// Draws on its own canvas only. Called when a new inference result arrives (reuses it; no re-inference).
export function drawSkeleton(ctx, tracks, pt) {
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  for (const t of tracks) {
    const P = [];
    for (let i = 0; i < 21; i++) P.push(pt(t, i));
    ctx.fillStyle = BG;
    for (const [a, b] of HAND_CONNECTIONS) line(ctx, P[a][0], P[a][1], P[b][0], P[b][1], 3);
    ctx.fillStyle = FG;
    for (const [a, b] of HAND_CONNECTIONS) line(ctx, P[a][0], P[a][1], P[b][0], P[b][1], 1);
    for (let i = 0; i < 21; i++) {
      const x = Math.round(P[i][0]), y = Math.round(P[i][1]);
      const s = TIPS.has(i) ? 3 : 2;
      ctx.fillStyle = BG; ctx.fillRect(x - 1 - (s >> 1), y - 1 - (s >> 1), s + 2, s + 2);
      ctx.fillStyle = FG; ctx.fillRect(x - (s >> 1), y - (s >> 1), s, s);
    }
  }
}

const game = document.getElementById('game');
const appUrl = `app.html${location.search}${location.hash}`;
game.src = appUrl;
let activeViewport = game.parentElement;
function fitViewport(viewport) {
  const frame = viewport.querySelector('iframe');
  if (!frame) return;
  const scale = Math.min(viewport.clientWidth / 1280, viewport.clientHeight / 800);
  frame.style.transform = `scale(${scale})`;
  frame.style.left = `${(viewport.clientWidth - 1280 * scale) / 2}px`;
  frame.style.top = `${(viewport.clientHeight - 800 * scale) / 2}px`;
}
const observer = new ResizeObserver(entries => {
  for (const entry of entries) fitViewport(entry.target);
});
document.querySelectorAll('.game-viewport').forEach(viewport => observer.observe(viewport));
document.getElementById('joinPlayer').addEventListener('click', () => {
  const viewport = document.getElementById('secondViewport');
  const frame = document.createElement('iframe');
  frame.title = '플레이어 2 · TRPG.WEB 웹캠 인터랙션';
  frame.allow = 'camera; autoplay; fullscreen';
  frame.allowFullscreen = true;
  frame.src = appUrl;
  viewport.replaceChildren(frame);
  activeViewport = viewport;
  fitViewport(viewport);
  frame.addEventListener('load', () => frame.focus(), { once: true });
});
document.getElementById('expand').addEventListener('click', async () => {
  if (!activeViewport.requestFullscreen) return;
  try { await activeViewport.requestFullscreen(); activeViewport.querySelector('iframe')?.focus(); }
  catch (error) { console.warn('Fullscreen unavailable:', error); }
});

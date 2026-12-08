// Background music: Avalon.mp3, looped from start to end for as long as the page is open.
// Browsers block sound until the visitor interacts with the page, so playback is tried at load and,
// if blocked, starts on the first click / tap / key press. The top-right button turns it on and off.
import { iconSVG } from './icons.js';

const SRC = 'audio/avalon.mp3';
// Half of the skill SFX master gain (0.55 in sfx.js).
const VOLUME = 0.55 * 0.5;
const PREF_KEY = 'trpg.bgm';

export function initBgm(btn) {
  const audio = new Audio(SRC);
  audio.loop = true;
  audio.preload = 'auto';
  audio.volume = VOLUME;

  let wanted = true;
  try { wanted = localStorage.getItem(PREF_KEY) !== 'off'; } catch (e) { /* storage blocked: default on */ }
  let blocked = false;

  const icon = btn.querySelector('.icon');
  const paint = () => {
    const on = wanted && !audio.paused;
    icon.innerHTML = iconSVG(wanted ? 'sound' : 'mute');
    btn.classList.toggle('waiting', wanted && blocked);
    btn.setAttribute('aria-label', on ? 'BGM 끄기' : 'BGM 켜기');
    btn.setAttribute('aria-pressed', String(wanted));
  };

  const play = () => {
    if (!wanted || document.hidden) return;
    audio.play().then(() => { blocked = false; paint(); }).catch(() => { blocked = true; paint(); });
  };

  // first interaction anywhere unlocks audio
  const unlock = () => { if (wanted && audio.paused) play(); };
  for (const ev of ['pointerdown', 'keydown', 'touchstart']) window.addEventListener(ev, unlock, { passive: true });

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    wanted = !wanted;
    try { localStorage.setItem(PREF_KEY, wanted ? 'on' : 'off'); } catch (err) { /* ignore */ }
    if (wanted) play(); else audio.pause();
    paint();
  });

  // pause in the background, resume when the tab comes back
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) audio.pause();
    else play();
  });

  audio.addEventListener('play', paint);
  audio.addEventListener('pause', paint);
  paint();
  play();
  return audio;
}

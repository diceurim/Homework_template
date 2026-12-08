// Small DOM helpers: status lines, toast, popups, role bar.
const $ = (s) => document.querySelector(s);

// The on-screen status box was removed (clean screen). status() is kept as a no-op hook so callers
// stay unchanged; real failures still open the #error popup with a RETRY button.
const statusEl = $('#status');
const lines = new Map();

export function status(key, text, opts = {}) {
  if (!statusEl) return;
  let el = lines.get(key);
  if (!el) {
    el = document.createElement('div');
    el.className = 'line';
    statusEl.appendChild(el);
    lines.set(key, el);
  }
  el.classList.toggle('err', !!opts.error);
  el.textContent = '>' + text;
  if (opts.busy) {
    const c = document.createElement('span');
    c.className = 'cursor';
    c.textContent = '_';
    el.appendChild(c);
  }
  if (opts.action) {
    const b = document.createElement('button');
    b.className = 'btn';
    b.type = 'button';
    b.textContent = opts.action.label;
    b.onclick = opts.action.fn;
    el.appendChild(b);
  }
}

export function clearStatus(key) {
  const el = lines.get(key);
  if (el) { el.remove(); lines.delete(key); }
}

// ---- toast ----
const toastEl = $('#toast');
let toastTimer = 0;
export function toast(text, ms = 1400) {
  toastEl.textContent = '>' + text;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, ms);
}

// ---- popups ----
const helpEl = $('#help');
const errEl = $('#error');
let retryFn = null;

export function toggleHelp(force) {
  helpEl.hidden = force === undefined ? !helpEl.hidden : !force;
}

export function showError(msg, onRetry) {
  $('#errMsg').textContent = msg;
  retryFn = onRetry;
  errEl.hidden = false;
  $('#retryBtn').focus();
}

export function hideError() { errEl.hidden = true; }

$('#retryBtn').addEventListener('click', () => {
  errEl.hidden = true;
  if (retryFn) retryFn();
});
$('#helpBtn').addEventListener('click', () => toggleHelp());

export function closePopups() {
  helpEl.hidden = true;
  errEl.hidden = true;
  toastEl.hidden = true;
}

// ---- role bar ----
const jobEls = new Map([...document.querySelectorAll('.job')].map((el) => [el.dataset.job, el]));
const jobState = new Map();

export function setJob(job, { active, live }) {
  const el = jobEls.get(job);
  const key = `${active}|${live}`;
  if (!el || jobState.get(job) === key) return;
  jobState.set(job, key);
  el.classList.toggle('on', active);
  el.classList.toggle('live', live);
}

// ---- class lock ----
export const JOB_NAME = {
  warrior: 'FIGHTER', archer: 'RANGER', wizard: 'WIZARD', monk: 'MONK',
  sorcerer: 'SORCERER', cleric: 'CLERIC', barbarian: 'BARBARIAN', rogue: 'ROGUE',
};
const barEl = $('#jobs');
const roleBtn = $('#roleBtn');
export function setLocked(job) {
  barEl.classList.toggle('locked', !!job);
  for (const [j, el] of jobEls) el.classList.toggle('lock', j === job);
  roleBtn.hidden = !job;
  if (job) roleBtn.querySelector('.who').textContent = JOB_NAME[job];
}

// spotlight / progress on a bar card (intro)
export function setSpot(job, k = null) {
  for (const [j, el] of jobEls) {
    el.classList.toggle('spot', j === job);
    const bar = el.querySelector('.prog');
    if (bar) bar.style.transform = `scaleX(${j === job && k !== null ? k : 0})`;
  }
}

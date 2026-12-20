import { applyLocale, language, t } from './locale.js';

// Start reading while the larger WebGL module graph and model are loading.
const dialog = document.getElementById('entry');
const world = document.getElementById('world');
const accept = document.getElementById('entry-accept');
const count = document.getElementById('entry-count');
const status = document.getElementById('entry-status');
const duration = 10_000;
let remaining = duration;
let started = null;
let timer;

function update() {
  clearTimeout(timer);
  const now = performance.now();
  if (started !== null) remaining = Math.max(0, remaining - (now - started));
  started = null;
  if (remaining > 0) {
    const seconds = Math.ceil(remaining / 1000);
    count.textContent = language === 'en' ? ' (' + seconds + 's)' : '（' + seconds + ' 秒）';
    if (!document.hidden) {
      started = now;
      timer = setTimeout(update, remaining - (seconds - 1) * 1000);
    }
  } else {
    accept.disabled = false;
    count.hidden = true;
    status.textContent = t('现在可以选择同意并进入漫游。');
  }
}

applyLocale();
dialog.addEventListener('cancel', (event) => event.preventDefault());
dialog.addEventListener('close', () => {
  if (world.inert) dialog.showModal();
});
dialog.showModal();

// The fixed action must stay reachable on small or zoomed screens.
const terms = dialog.querySelector('.entry-terms');
function showOverflow() {
  terms.classList.toggle('more', terms.scrollHeight - terms.scrollTop > terms.clientHeight + 1);
}
new ResizeObserver(showOverflow).observe(terms);
terms.addEventListener('scroll', showOverflow);
document.getElementById('entry-language').addEventListener('click', () => {
  applyLocale(true);
  showOverflow();
  update();
});
document.addEventListener('visibilitychange', update);
update();

export const accepted = new Promise((resolve) => {
  accept.addEventListener('click', (event) => {
    if (!event.isTrusted || remaining > 0 || document.hidden || !dialog.open) return;
    document.removeEventListener('visibilitychange', update);
    dialog.close();
    world.inert = false;
    document.getElementById('stage').focus({ preventScroll: true });
    resolve();
  });
});

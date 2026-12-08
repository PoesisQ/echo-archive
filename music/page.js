import { art, createApp, esc, sourceLink } from '../app.js?v=10';
import { setMusicSize } from '../music-navigation.js';
import { bindMusicShare } from '../share-actions.js?v=16';
import { applyPalette } from './palette.js';
import { applyTone, bindPosterDetail } from './poster-detail.js?v=3';

const board = document.body.dataset.board;
const isAlbum = board === 'albums';
const posterWindow = document.querySelector('#poster-window');
const rail = document.querySelector('.poster-rail');
const count = document.querySelector('#count');
const progress = document.querySelector('.poster-progress');
const nav = document.querySelector('#poster-nav-controls');
const previous = document.querySelector('#previous');
const next = document.querySelector('#next');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const viewer = bindPosterDetail(document.querySelector('#poster-detail'), { fallbackFocus: rail, anotherDialogOpen: () => document.querySelector('#dialog').open });
const nativeWidget = 'input, select, textarea, audio[controls], video[controls], [role="textbox"], [role="slider"], [role="menu"], [role="tablist"], [role="listbox"], [role="combobox"]';

const cover = (item, eager = false) => `${art(item, 'poster-art', eager)}<span class="poster-label">${esc(item.title)}</span>`;

function showPosition() {
  const maximum = Math.max(0, rail.scrollWidth - rail.clientWidth);
  const offset = Math.min(maximum, Math.max(0, rail.scrollLeft));
  const atStart = offset < 2;
  const atEnd = maximum - offset < 2;
  posterWindow.classList.toggle('can-left', !atStart);
  posterWindow.classList.toggle('can-right', !atEnd);
  previous.disabled = atStart;
  next.disabled = atEnd;
  nav.hidden = maximum < 2;
  if (rail.scrollWidth) {
    progress.style.setProperty('--progress-start', `${100 * offset / rail.scrollWidth}%`);
    progress.style.setProperty('--progress-width', `${100 * rail.clientWidth / rail.scrollWidth}%`);
  }
}

function scrollGroup(direction) {
  const card = rail.querySelector('.poster-card');
  if (!card) return;
  const cell = card.offsetWidth + parseFloat(getComputedStyle(rail).columnGap);
  const visible = Math.max(1, Math.floor((rail.clientWidth - 45) / cell) - 1);
  rail.scrollBy({ left: direction * cell * visible, behavior: reducedMotion.matches ? 'instant' : 'smooth' });
}

previous.addEventListener('click', () => scrollGroup(-1));
next.addEventListener('click', () => scrollGroup(1));
rail.addEventListener('scroll', showPosition, { passive: true });
new ResizeObserver(showPosition).observe(rail);
document.addEventListener('wheel', (event) => {
  if (!event.cancelable || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const { deltaMode, deltaX, deltaY, deltaZ } = event;
  if (deltaZ || Math.abs(deltaX) >= Math.abs(deltaY) || document.querySelector('dialog[open]')) return;

  const target = event.target instanceof Element ? event.target : document.activeElement;
  if (target?.isContentEditable || target?.closest(nativeWidget)) return;
  const page = document.scrollingElement;
  if (!rail.contains(target) && page && page.scrollHeight - page.clientHeight > 1) return;

  const maximum = Math.max(0, rail.scrollWidth - rail.clientWidth);
  const offset = Math.min(maximum, Math.max(0, rail.scrollLeft));
  const unit = deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
    : deltaMode === WheelEvent.DOM_DELTA_PAGE ? rail.clientWidth
    : 1;
  const position = Math.min(maximum, Math.max(0, offset + deltaY * unit));
  if (position === offset) return;

  event.preventDefault();
  rail.scrollLeft = position;
}, { passive: false });

document.addEventListener('keydown', (event) => {
  const { key } = event;
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return;
  if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (document.querySelector('dialog[open]') || rail.scrollWidth - rail.clientWidth < 2) return;

  const target = event.target instanceof Element ? event.target : document.activeElement;
  if (target?.isContentEditable || target?.closest(nativeWidget)) return;

  if (key === 'Home' || key === 'End') {
    if (!rail.contains(target)) return;
    event.preventDefault();
    rail.scrollTo({ left: key === 'Home' ? 0 : rail.scrollWidth, behavior: reducedMotion.matches ? 'instant' : 'smooth' });
    return;
  }

  const control = key === 'ArrowLeft' ? previous : next;
  if (control.disabled || nav.hidden) return;

  event.preventDefault();
  control.click();
});

let drag;
let draggedAt = -Infinity;
rail.addEventListener('pointerdown', (event) => {
  if (event.pointerType === 'mouse' && event.button === 0 && rail.scrollWidth > rail.clientWidth) {
    drag = { id: event.pointerId, start: event.clientX, left: rail.scrollLeft, active: false };
  }
});
rail.addEventListener('pointermove', (event) => {
  if (!drag || event.pointerId !== drag.id) return;
  const offset = event.clientX - drag.start;
  if (!drag.active && Math.abs(offset) < 7) return;
  if (!drag.active) {
    rail.setPointerCapture(event.pointerId);
    drag.active = true;
    rail.classList.add('dragging');
  }
  event.preventDefault();
  rail.scrollLeft = drag.left - offset;
});
function finishDrag(event) {
  if (drag?.id !== event.pointerId) return;
  if (drag.active) draggedAt = performance.now();
  drag = undefined;
  rail.classList.remove('dragging');
}
window.addEventListener('pointerup', finishDrag);
window.addEventListener('pointercancel', finishDrag);
rail.addEventListener('click', (event) => {
  if (performance.now() - draggedAt < 140) {
    event.preventDefault();
    event.stopPropagation();
  }
}, true);

const app = createApp(board, ({ items }) => {
  const offset = rail.scrollLeft;
  count.textContent = `${items.length} / ${app.limit}`;
  rail.innerHTML = items.length ? items.map((item) => `<button class="poster-card" data-action="poster" data-id="${esc(item.id)}" aria-haspopup="dialog">${cover(item)}</button>`).join('') : `<p class="poster-empty">${isAlbum ? '专辑' : '音乐人'}收藏为空。</p>`;
  rail.scrollLeft = offset;
  for (const card of rail.querySelectorAll('.poster-card')) {
    viewer.refreshOpener(card);
    applyPalette(card, (palette) => applyTone(card, palette));
  }
  showPosition();
});

app.on('poster', (_id, item, card) => {
  viewer.open({ ...item, photoLink: isAlbum ? '' : sourceLink(item.imageSourceUrl, '照片原站') }, card, {
    isAlbum,
    renderArt: art,
    footer: `${sourceLink(item.url, item.source)}<button type="button" data-action="edit" data-id="${esc(item.id)}">编辑</button><button type="button" data-action="remove" data-id="${esc(item.id)}">移除</button>`,
  });
});

setMusicSize(app.limit);
bindMusicShare(app, board);
app.start();

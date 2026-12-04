import { art, createApp, esc, sourceLink } from '../app.js?v=8';
import { setMusicSize } from '../music-navigation.js';
import { bindMusicShare } from '../share-actions.js?v=8';
import { applyPalette } from './palette.js';

const board = document.body.dataset.board;
const isAlbum = board === 'albums';
const posterWindow = document.querySelector('#poster-window');
const rail = document.querySelector('.poster-rail');
const count = document.querySelector('#count');
const progress = document.querySelector('.poster-progress');
const nav = document.querySelector('#poster-nav-controls');
const previous = document.querySelector('#previous');
const next = document.querySelector('#next');
const detail = document.querySelector('#poster-detail');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const nativeWidget = 'input, select, textarea, audio[controls], video[controls], [role="textbox"], [role="slider"], [role="menu"], [role="tablist"], [role="listbox"], [role="combobox"]';
let opener;
let detailMotion;

const cover = (item, eager = false) => `${art(item, 'poster-art', eager)}<span class="poster-label">${esc(item.title)}</span>`;

function applyTone(target, { color, ink }) {
  target.style.setProperty('--poster-color', color);
  target.style.setProperty('--poster-ink', ink);
}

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
  const openerId = opener?.dataset.id;
  count.textContent = `${items.length} / ${app.limit}`;
  rail.innerHTML = items.length ? items.map((item) => `<button class="poster-card" data-action="poster" data-id="${esc(item.id)}" aria-haspopup="dialog">${cover(item)}</button>`).join('') : `<p class="poster-empty">${isAlbum ? '专辑' : '音乐人'}收藏为空。</p>`;
  rail.scrollLeft = offset;
  for (const card of rail.querySelectorAll('.poster-card')) {
    if (openerId && card.dataset.id === openerId) opener = card;
    applyPalette(card, (palette) => applyTone(card, palette));
  }
  showPosition();
});

function relateRects(from, to) {
  return `translate(${to.left - from.left}px, ${to.top - from.top}px) scale(${to.width / from.width}, ${to.height / from.height})`;
}

function playDetailMotion(motion) {
  const startTime = document.timeline.currentTime;
  if (startTime !== null) for (const animation of motion) animation.startTime = startTime;
  detailMotion = motion;
  return Promise.all(motion.map((animation) => animation.finished)).catch((error) => {
    if (error.name !== 'AbortError') throw error;
  });
}

async function animateDetail(pair, start) {
  const front = pair.querySelector('.poster-front');
  const info = pair.querySelector('.poster-info');
  const actions = info.querySelector('.poster-detail-actions');
  const end = front.getBoundingClientRect();
  const infoBounds = info.getBoundingClientRect();
  const startTransform = relateRects(end, start);
  const slideDistance = end.left - infoBounds.left;
  const flightDuration = 410;
  const overlap = 78;
  const easing = 'cubic-bezier(.2,.73,.22,1)';
  const motion = [
    front.animate([{ transform: startTransform }, { transform: 'none' }], { duration: flightDuration, easing, fill: 'backwards' }),
    info.animate([
      { transform: `translateX(${slideDistance}px) scale(.91)`, opacity: 0, visibility: 'hidden', filter: 'blur(3px)', boxShadow: '0 8px 17px #02070c55' },
      { transform: 'none', opacity: 1, visibility: 'visible', filter: 'none', boxShadow: '0 16px 38px #02070c75' },
    ], { duration: 360, delay: flightDuration - overlap, easing, fill: 'backwards' }),
  ];
  actions.inert = true;
  try {
    await playDetailMotion(motion);
  } finally {
    if (detailMotion === motion) {
      actions.inert = false;
      detailMotion = undefined;
    }
  }
}

function cancelDetailMotion() {
  const motion = detailMotion;
  detailMotion = undefined;
  motion?.forEach((animation) => animation.cancel());
}

function closeDetailImmediately() {
  cancelDetailMotion();
  delete detail.dataset.closing;
  detail.close();
}

async function animateDetailClose() {
  if (!detail.open || 'closing' in detail.dataset) return;
  const destination = opener?.isConnected ? opener.getBoundingClientRect() : null;
  if (reducedMotion.matches || !destination?.width || !destination.height) {
    closeDetailImmediately();
    return;
  }

  const front = detail.querySelector('.poster-front');
  const info = detail.querySelector('.poster-info');
  const actions = info.querySelector('.poster-detail-actions');
  const visibleFront = front.getBoundingClientRect();
  const { transform: frontTransform } = getComputedStyle(front);
  const { transform, opacity, visibility, filter, boxShadow } = getComputedStyle(info);
  const { opacity: backdropOpacity, backdropFilter } = getComputedStyle(detail, '::backdrop');

  cancelDetailMotion();
  const frontBounds = front.getBoundingClientRect();
  const infoBounds = info.getBoundingClientRect();
  const tuckX = visibleFront.left - infoBounds.left + (visibleFront.width - infoBounds.width) / 2;
  const tuckY = visibleFront.top - infoBounds.top + (visibleFront.height - infoBounds.height) / 2;
  const tuckScale = .91 * Math.min(visibleFront.width / infoBounds.width, visibleFront.height / infoBounds.height);
  const tuckDuration = visibility === 'visible' && Number(opacity) > 0 ? 220 : 0;
  const returnDuration = 310;
  const easing = 'cubic-bezier(.36,0,.36,1)';

  detail.style.setProperty('--poster-close-duration', `${tuckDuration + returnDuration}ms`);
  detail.style.setProperty('--poster-backdrop-opacity', backdropOpacity);
  detail.style.setProperty('--poster-backdrop-filter', backdropFilter);
  detail.dataset.closing = '';
  actions.inert = true;
  const motion = [
    info.animate([
      { transform, opacity, visibility, filter, boxShadow },
      { transform: `translate(${tuckX}px, ${tuckY}px) scale(${tuckScale})`, opacity: 0, visibility: 'hidden', filter: 'blur(3px)', boxShadow: '0 8px 17px #02070c55' },
    ], { duration: tuckDuration, easing, fill: 'both' }),
    front.animate([
      { transform: frontTransform },
      { transform: relateRects(frontBounds, destination) },
    ], { duration: returnDuration, delay: tuckDuration, easing, fill: 'both' }),
  ];
  try {
    await playDetailMotion(motion);
  } finally {
    if (detailMotion === motion) closeDetailImmediately();
  }
}

app.on('poster', (_id, item, card) => {
  if (detail.open) return;
  cancelDetailMotion();
  opener = card;
  const start = card.getBoundingClientRect();
  const origin = isAlbum ? item.creator : item.subtitle || item.creator;
  const date = item.date ? `<time class="poster-date" datetime="${esc(item.date)}">${esc(item.date)}</time>` : '';
  detail.innerHTML = `<div class="poster-pair"><button class="poster-close" type="button" aria-label="关闭详情">×</button>
    <div class="poster-card poster-front">${art(item, 'poster-art', true)}${date}</div>
    <article class="poster-card poster-info"><div class="poster-copy"><div class="poster-identity">
    ${origin ? `<p class="poster-origin">${esc(origin)}</p>` : ''}<h2 id="poster-title">${esc(item.title)}</h2>
    <div class="poster-facts">${item.genre ? `<p class="poster-genre">${esc(item.genre)}</p>` : ''}
    ${!isAlbum && item.creator !== origin && item.creator ? `<p class="poster-fact">${esc(item.creator)}</p>` : ''}
    ${item.note ? `<p class="poster-note">${esc(item.note)}</p>` : ''}
    ${!isAlbum && item.imageSourceUrl ? `<p class="poster-fact">${sourceLink(item.imageSourceUrl, '照片原站')}</p>` : ''}
    </div></div></div><div class="poster-detail-actions">${sourceLink(item.url, item.source)}<button type="button" data-action="edit" data-id="${esc(item.id)}">编辑</button><button type="button" data-action="remove" data-id="${esc(item.id)}">移除</button></div></article></div>`;
  const pair = detail.querySelector('.poster-pair');
  const front = detail.querySelector('.poster-front');
  const computed = getComputedStyle(card);
  const color = computed.getPropertyValue('--poster-color').trim();
  const ink = computed.getPropertyValue('--poster-ink').trim();
  if (color && ink) applyTone(pair, { color, ink });
  applyPalette(front, (palette) => applyTone(pair, palette));
  detail.showModal();
  detail.querySelector('.poster-close').focus({ preventScroll: true });
  if (!reducedMotion.matches) return animateDetail(pair, start);
});

detail.addEventListener('click', (event) => {
  if (event.target.closest('[data-action=edit], [data-action=remove]')) closeDetailImmediately();
  else if (!event.target.closest('.poster-card')) void animateDetailClose();
});
detail.addEventListener('cancel', (event) => {
  if (reducedMotion.matches) return;
  event.preventDefault();
  void animateDetailClose();
});
detail.addEventListener('close', () => {
  if (detail.open) return;
  cancelDetailMotion();
  delete detail.dataset.closing;
  if (!document.querySelector('#dialog').open) (opener?.isConnected ? opener : rail).focus({ preventScroll: true });
});

reducedMotion.addEventListener('change', ({ matches }) => {
  if (!matches || !detail.open) return;
  if ('closing' in detail.dataset) {
    closeDetailImmediately();
    return;
  }
  cancelDetailMotion();
  const actions = detail.querySelector('.poster-detail-actions');
  if (actions) actions.inert = false;
});

setMusicSize(app.limit);
bindMusicShare(app, board);
app.start();

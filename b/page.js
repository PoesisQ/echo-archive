import { art, createApp, esc, sourceLink } from '../app.js';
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
document.addEventListener('keydown', (event) => {
  const { key } = event;
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return;
  if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (document.querySelector('dialog[open]') || rail.scrollWidth - rail.clientWidth < 2) return;

  const target = event.target instanceof Element ? event.target : document.activeElement;
  const arrowWidget = 'input, select, textarea, audio[controls], video[controls], [role="textbox"], [role="slider"], [role="menu"], [role="tablist"], [role="listbox"], [role="combobox"]';
  if (target?.isContentEditable || target?.closest(arrowWidget)) return;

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
  count.textContent = `${items.length} / 10`;
  rail.innerHTML = items.length ? items.map((item) => `<button class="poster-card" data-action="poster" data-id="${esc(item.id)}" aria-haspopup="dialog">${cover(item)}</button>`).join('') : `<p class="poster-empty">${isAlbum ? '专辑' : '音乐人'}收藏为空。</p>`;
  rail.scrollLeft = offset;
  for (const card of rail.querySelectorAll('.poster-card')) applyPalette(card, (palette) => applyTone(card, palette));
  showPosition();
});

async function animateDetail(pair, start) {
  const front = pair.querySelector('.poster-front');
  const info = pair.querySelector('.poster-info');
  const actions = info.querySelector('.poster-detail-actions');
  const end = front.getBoundingClientRect();
  const infoBounds = info.getBoundingClientRect();
  const startTransform = `translate(${start.left - end.left}px, ${start.top - end.top}px) scale(${start.width / end.width}, ${start.height / end.height})`;
  const slideDistance = end.left - infoBounds.left;
  const flightDuration = 410;
  const overlap = 78;
  const easing = 'cubic-bezier(.2,.73,.22,1)';
  const startTime = document.timeline.currentTime;
  const motion = [
    front.animate([{ transform: startTransform }, { transform: 'none' }], { duration: flightDuration, easing, fill: 'backwards' }),
    info.animate([
      { transform: `translateX(${slideDistance}px) scale(.91)`, opacity: 0, visibility: 'hidden', filter: 'blur(3px)', boxShadow: '0 8px 17px #02070c55' },
      { transform: 'none', opacity: 1, visibility: 'visible', filter: 'none', boxShadow: '0 16px 38px #02070c75' },
    ], { duration: 360, delay: flightDuration - overlap, easing, fill: 'backwards' }),
  ];
  if (startTime !== null) for (const animation of motion) animation.startTime = startTime;
  detailMotion = motion;
  actions.inert = true;
  try {
    await Promise.all(motion.map((animation) => animation.finished));
  } catch (error) {
    if (error.name !== 'AbortError') throw error;
  } finally {
    actions.inert = false;
    if (detailMotion === motion) detailMotion = undefined;
  }
}

function cancelDetailMotion() {
  detailMotion?.forEach((animation) => animation.cancel());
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
  if (!event.target.closest('.poster-card') || event.target.closest('[data-action=edit], [data-action=remove]')) detail.close();
});
detail.addEventListener('close', () => {
  if (detail.open) return;
  cancelDetailMotion();
  if (!document.querySelector('#dialog').open) opener?.focus({ preventScroll: true });
});

reducedMotion.addEventListener('change', ({ matches }) => {
  if (matches) cancelDetailMotion();
});

app.start();

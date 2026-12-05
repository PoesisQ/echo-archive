import { esc } from '../markup.js';
import { applyPalette } from './palette.js';

export function applyTone(target, { color, ink }) {
  target.style.setProperty('--poster-color', color);
  target.style.setProperty('--poster-ink', ink);
}

export function bindPosterDetail(detail, { fallbackFocus, anotherDialogOpen = () => false } = {}) {
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let opener;
  let anchor;
  let detailMotion;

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
    const destination = anchor?.isConnected ? anchor.getBoundingClientRect() : null;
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
  function open(item, card, { isAlbum, renderArt, footer = '', cover = card }) {
    if (detail.open) return;
    cancelDetailMotion();
    opener = card;
    anchor = cover;
    const start = anchor.getBoundingClientRect();
    const origin = isAlbum ? item.creator : item.subtitle || item.creator;
    const date = item.date ? `<time class="poster-date" datetime="${esc(item.date)}">${esc(item.date)}</time>` : '';
    detail.innerHTML = `<div class="poster-pair"><button class="poster-close" type="button" aria-label="关闭详情">×</button>
      <div class="poster-card poster-front">${renderArt(item, 'poster-art', true)}${date}</div>
      <article class="poster-card poster-info"><div class="poster-copy"><div class="poster-identity">
      ${origin ? `<p class="poster-origin">${esc(origin)}</p>` : ''}<h2 id="poster-title">${esc(item.title)}</h2>
      <div class="poster-facts">${item.genre ? `<p class="poster-genre">${esc(item.genre)}</p>` : ''}
      ${!isAlbum && item.creator !== origin && item.creator ? `<p class="poster-fact">${esc(item.creator)}</p>` : ''}
      ${item.note ? `<p class="poster-note">${esc(item.note)}</p>` : ''}
      ${item.photoLink ? `<p class="poster-fact">${item.photoLink}</p>` : ''}
      </div></div></div><div class="poster-detail-actions">${footer}</div></article></div>`;
    const pair = detail.querySelector('.poster-pair');
    const front = detail.querySelector('.poster-front');
    const computed = getComputedStyle(card);
    const color = computed.getPropertyValue('--poster-color').trim();
    const ink = computed.getPropertyValue('--poster-ink').trim();
    if (color && ink) applyTone(pair, { color, ink });
    applyPalette(front, (palette) => applyTone(pair, palette));
    detail.showModal();
    detail.querySelector('.poster-close').focus({ preventScroll: true });
    if (!reducedMotion.matches) void animateDetail(pair, start);
    return pair.querySelector('.poster-detail-actions');
  }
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
    if (!anotherDialogOpen()) (opener?.isConnected ? opener : fallbackFocus)?.focus({ preventScroll: true });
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
  function refreshOpener(card) {
    if (!opener?.dataset.id || card.dataset.id !== opener.dataset.id) return;
    opener = card;
    anchor = card;
  }

  return { open, closeImmediately: closeDetailImmediately, refreshOpener };
}

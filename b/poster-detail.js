import { esc } from '../markup.js';
import { applyPalette } from './palette.js';

const motionDuration = 650;
const coverEasing = 'cubic-bezier(.2,.72,.22,1)';
const panelEasing = 'cubic-bezier(.26,.66,.27,1)';

export function applyTone(target, { color, ink }) {
  target.style.setProperty('--poster-color', color);
  target.style.setProperty('--poster-ink', ink);
}

function coverPosition(pair, face, destination, coverOnly) {
  const pairBounds = pair.getBoundingClientRect();
  const cover = coverOnly ? face.querySelector('.poster-art') : face;
  const coverBounds = cover.getBoundingClientRect();
  if (!coverBounds.width || !destination.width || !destination.height) return null;
  const scale = destination.width / coverBounds.width;
  const left = destination.left - pairBounds.left - (coverBounds.left - pairBounds.left) * scale;
  const top = destination.top - pairBounds.top - (coverBounds.top - pairBounds.top) * scale;
  if (!coverOnly) return { transform: `translate(${left}px, ${top}px) scale(${scale})`, clip: 'inset(0px)' };
  const faceBounds = face.getBoundingClientRect();
  const inset = [coverBounds.top - faceBounds.top, faceBounds.right - coverBounds.right,
    faceBounds.bottom - coverBounds.bottom, coverBounds.left - faceBounds.left];
  return { transform: `translate(${left}px, ${top}px) scale(${scale})`, clip: `inset(${inset.map((value) => `${Math.max(0, value)}px`).join(' ')})` };
}

function pairFrames(transform) {
  return [
    { transform, easing: coverEasing },
    { transform: 'none', offset: .58 },
    { transform: 'none' },
  ];
}

function faceFrames(clipPath) {
  return [
    { clipPath },
    { clipPath, offset: .05, easing: coverEasing },
    { clipPath: 'inset(0px)', offset: .58 },
    { clipPath: 'inset(0px)' },
  ];
}

function infoFrames(front, info) {
  const travel = info.getBoundingClientRect().left - front.getBoundingClientRect().left;
  const behind = { transform: `translateX(${-travel}px) scale(.96)`, filter: 'blur(2.5px)', boxShadow: '0 0 0 transparent' };
  return [
    behind,
    { ...behind, offset: .54, easing: panelEasing },
    { transform: 'none', filter: 'blur(0px)', boxShadow: getComputedStyle(info).boxShadow },
  ];
}

export function bindPosterDetail(detail, { fallbackFocus, anotherDialogOpen = () => false } = {}) {
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let opener;
  let anchor;
  let detailMotion;

  function waitForMotion(animations, finish) {
    void Promise.all(animations.map((animation) => animation.finished)).then(() => {
      if (detailMotion?.animations === animations) finish();
    }).catch((error) => {
      if (error.name !== 'AbortError') throw error;
    });
  }

  function animateDetail(pair, front, start, coverOnly) {
    const face = front.querySelector('.poster-face');
    const info = pair.querySelector('.poster-info');
    const actions = info.querySelector('.poster-detail-actions');
    const source = coverPosition(pair, face, start, coverOnly);
    if (!source) return;

    // The whole pair travels in one coordinate space. The window beside the face hides the parked information card.
    const panel = infoFrames(front, info);
    const shadow = getComputedStyle(front).filter;
    const timing = { duration: motionDuration, fill: 'both' };
    const animations = [
      pair.animate(pairFrames(source.transform), timing),
      face.animate(faceFrames(source.clip), timing),
      info.animate(panel, timing),
      front.animate([{ filter: 'drop-shadow(0 0 0 transparent)', easing: coverEasing },
        { filter: shadow, offset: .58 }, { filter: shadow }], timing),
      pair.querySelector('.poster-close').animate([{ opacity: 0 }, { opacity: 0, offset: .55 }, { opacity: 1, offset: .75 }, { opacity: 1 }], timing),
    ];
    actions.inert = true;
    detailMotion = { animations, pair, face, front, info, actions, coverOnly };
    const startTime = document.timeline.currentTime;
    if (startTime !== null) for (const animation of animations) animation.startTime = startTime;
    waitForMotion(animations, () => {
      if (!('closing' in detail.dataset)) actions.inert = false;
    });
  }

  function cancelDetailMotion() {
    const motion = detailMotion;
    detailMotion = undefined;
    motion?.animations.forEach((animation) => animation.cancel());
  }

  function revealAnchor() {
    anchor?.removeAttribute('data-poster-lifted');
  }

  function closeDetailImmediately() {
    cancelDetailMotion();
    revealAnchor();
    delete detail.dataset.closing;
    detail.close();
  }

  function animateDetailClose() {
    if (!detail.open || 'closing' in detail.dataset) return;
    const destination = anchor?.isConnected ? anchor.getBoundingClientRect() : null;
    const motion = detailMotion;
    const progress = Math.min(motion?.animations[0].currentTime || 0, motionDuration);
    if (reducedMotion.matches || !destination?.width || !destination.height || progress < 20) {
      closeDetailImmediately();
      return;
    }

    const { animations, pair, face, front, info, actions, coverOnly } = motion;
    if (progress === motionDuration) {
      const source = coverPosition(pair, face, destination, coverOnly);
      if (source) {
        animations[0].effect.setKeyframes(pairFrames(source.transform));
        animations[1].effect.setKeyframes(faceFrames(source.clip));
        animations[2].effect.setKeyframes(infoFrames(front, info));
      }
    }
    const { opacity: backdropOpacity, backdropFilter } = getComputedStyle(detail, '::backdrop');
    detail.style.setProperty('--poster-close-duration', `${progress}ms`);
    detail.style.setProperty('--poster-backdrop-opacity', backdropOpacity);
    detail.style.setProperty('--poster-backdrop-filter', backdropFilter);
    detail.dataset.closing = '';
    actions.inert = true;
    for (const animation of animations) {
      animation.currentTime = progress;
      animation.reverse();
    }
    waitForMotion(animations, closeDetailImmediately);
  }
  function open(item, card, { isAlbum, renderArt, footer = '', cover = card }) {
    if (detail.open) return;
    cancelDetailMotion();
    revealAnchor();
    opener = card;
    anchor = cover;
    const start = anchor.getBoundingClientRect();
    const origin = isAlbum ? item.creator : item.subtitle || item.creator;
    const date = item.date ? `<time class="poster-date" datetime="${esc(item.date)}">${esc(item.date)}</time>` : '';
    detail.innerHTML = `<div class="poster-pair"><button class="poster-close" type="button" aria-label="关闭详情">×</button>
      <div class="poster-front"><div class="poster-card poster-face">${renderArt(item, 'poster-art', true)}${date}</div></div>
      <div class="poster-info-slot"><article class="poster-card poster-info"><div class="poster-copy"><div class="poster-identity">
      ${origin ? `<p class="poster-origin">${esc(origin)}</p>` : ''}<h2 id="poster-title">${esc(item.title)}</h2>
      <div class="poster-facts">${item.genre ? `<p class="poster-genre">${esc(item.genre)}</p>` : ''}
      ${!isAlbum && item.creator !== origin && item.creator ? `<p class="poster-fact">${esc(item.creator)}</p>` : ''}
      ${item.note ? `<p class="poster-note">${esc(item.note)}</p>` : ''}
      ${item.photoLink ? `<p class="poster-fact">${item.photoLink}</p>` : ''}
      </div></div></div><div class="poster-detail-actions">${footer}</div></article></div></div>`;
    const pair = detail.querySelector('.poster-pair');
    const front = detail.querySelector('.poster-front');
    const computed = getComputedStyle(card);
    const color = computed.getPropertyValue('--poster-color').trim();
    const ink = computed.getPropertyValue('--poster-ink').trim();
    if (color && ink) applyTone(pair, { color, ink });
    applyPalette(front, (palette) => applyTone(pair, palette));
    detail.showModal();
    anchor.setAttribute('data-poster-lifted', '');
    detail.querySelector('.poster-close').focus({ preventScroll: true });
    if (!reducedMotion.matches) animateDetail(pair, front, start, cover !== card);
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
    revealAnchor();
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
    revealAnchor();
    opener = card;
    anchor = card;
    if (detail.open) anchor.setAttribute('data-poster-lifted', '');
  }

  return { open, closeImmediately: closeDetailImmediately, refreshOpener };
}

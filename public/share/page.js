import { readShareFragment } from '../share-codec.js?v=2';
import { bindPosterDetail } from '../music/poster-detail.js?v=3';
import { esc } from '../markup.js';
import { savedMusicLinks } from '../music-sources.js';
import { readPublishedFragment } from '../short-share.js?v=1';

const title = document.querySelector('#collection-title');
const siteName = document.title;
const status = document.querySelector('#share-status');
const gallery = document.querySelector('#share-gallery');
const list = document.querySelector('#share-items');
const create = document.querySelector('#create-collection');
const detail = document.querySelector('#poster-detail');
const viewer = bindPosterDetail(detail, { fallbackFocus: create });
const boardLabels = { albums: '专辑', artists: '音乐人' };
const bundledCover = /^\/media\/[\w.-]+\.(?:jpe?g|png|webp|gif|avif)$/i;
let collectionLoad;
let detailLoad;

function element(tag, className, value = '') {
  const node = document.createElement(tag);
  node.className = className;
  if (value) node.textContent = value;
  return node;
}

function imageUrl(value) {
  if (bundledCover.test(value)) return new URL('..' + value, import.meta.url).href;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
}

function externalLink({ source, url }, className = '') {
  const link = element('a', className, source);
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

function displayCover(cover, src, eager, onFailure) {
  if (!src) return;
  const image = document.createElement('img');
  image.alt = '';
  image.loading = eager ? 'eager' : 'lazy';
  image.decoding = 'async';
  image.addEventListener('error', () => {
    image.remove();
    onFailure?.(src);
  }, { once: true });
  image.src = src;
  cover.replaceChildren(image);
}

function showDetails(item, board, card, cover) {
  if (detail.open) return;
  const controller = new AbortController();
  detailLoad = controller;
  const actions = viewer.open(item, card, {
    isAlbum: board === 'albums',
    cover,
    renderArt: (record, extra) => {
      const src = imageUrl(record.image);
      const img = src ? `<img src="${esc(src)}" alt="">` : '';
      return '<span class="artwork ' + extra + '" aria-hidden="true">' + img + '</span>';
    },
  });
  if (!actions) return;
  const platforms = element('div', 'share-platforms');
  platforms.setAttribute('role', 'group');
  platforms.setAttribute('aria-label', '打开平台详情');
  const message = element('p', 'share-platform-status', '正在查找平台详情…');
  message.setAttribute('role', 'status');
  actions.append(platforms, message);
  function showLinks(links) {
    if (controller.signal.aborted || !actions.isConnected) return;
    const current = platforms.contains(document.activeElement) ? document.activeElement.href : '';
    platforms.replaceChildren(...links.map((link) => externalLink(link)));
    if (current) [...platforms.children].find((link) => link.href === current)?.focus({ preventScroll: true });
  }
  const original = savedMusicLinks(item, board);
  showLinks(original);
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]);
  import('../music-link-resolver.js?v=1')
    .then(({ findMusicLinks }) => findMusicLinks(item, board, { signal, onUpdate: showLinks }))
    .then(showLinks).catch(() => {})
    .finally(() => {
      if (controller.signal.aborted || !actions.isConnected) return;
      message.hidden = platforms.children.length > 0;
      if (!message.hidden) message.textContent = '暂未找到平台详情链接';
    });
}

function showCard(item, index, board, coverQueue) {
  const entry = document.createElement('li');
  const card = element('button', 'share-card-trigger');
  card.type = 'button';
  card.setAttribute('aria-haspopup', 'dialog');
  card.setAttribute('aria-label', '查看' + item.title + '详情');
  const cover = element('span', 'share-cover');
  card.append(cover);
  const caption = element('span', 'share-card-caption');
  caption.append(element('span', 'share-card-name', item.title));
  if (item.subtitle && item.subtitle !== item.title) caption.append(element('span', 'share-card-subtitle', item.subtitle));
  const year = String(item.date ?? '').match(/^\d{4}/)?.[0];
  const metadata = [item.creator, year, item.genre].filter(Boolean).join(' · ');
  if (metadata) caption.append(element('span', 'share-card-meta', metadata));
  card.append(caption);
  card.addEventListener('click', () => showDetails(item, board, card, cover));
  entry.append(card);
  const [source] = savedMusicLinks(item, board);
  if (source) entry.append(externalLink(source, 'share-card-source'));
  const view = { item, entry, cover, eager: index < 5 };
  const src = imageUrl(item.image);
  if (src) displayCover(cover, src, view.eager, (failed) => coverQueue.schedule(view, [failed]));
  return view;
}

function artworkQueue(board, signal) {
  const tasks = [];
  const searched = new WeakSet();
  let active = 0;
  function next() {
    while (!signal.aborted && active < 3 && tasks.length) {
      const { view, exclude } = tasks.shift();
      active++;
      import('../share-artwork.js?v=9')
        .then(({ findAlternateCovers }) => findAlternateCovers(view.item, board, { signal, exclude }))
        .then(([url]) => {
          if (signal.aborted || !imageUrl(url)) return;
          view.item.image = url;
          displayCover(view.cover, url, view.eager);
        }).catch(() => {})
        .finally(() => { active--; next(); });
    }
  }
  function schedule(view, exclude = []) {
    if (searched.has(view) || signal.aborted) return;
    searched.add(view);
    tasks.push({ view, exclude });
    next();
  }
  async function start(views) {
    const missing = views.filter((view) => !imageUrl(view.item.image));
    if (board === 'albums' && missing.length) {
      const { linkedAlbumCovers } = await import('../share-artwork.js?v=9');
      const images = await linkedAlbumCovers(missing.map(({ item }) => item), { signal });
      if (signal.aborted) return;
      for (const view of missing) {
        const url = images.get(view.item);
        if (!url) continue;
        view.item.image = url;
        displayCover(view.cover, url, view.eager, (failed) => schedule(view, [failed]));
      }
    }
    if (signal.aborted) return;
    const checked = new Map(missing.filter(({ item }) => !imageUrl(item.image)).map((view) => [view.entry, view]));
    if (!checked.size) return;
    if (typeof IntersectionObserver !== 'function') {
      for (const view of checked.values()) schedule(view);
      return;
    }
    const observer = new IntersectionObserver((rows) => {
      for (const row of rows) if (row.isIntersecting) {
        observer.unobserve(row.target);
        schedule(checked.get(row.target));
      }
    }, { rootMargin: '280px' });
    for (const entry of checked.keys()) observer.observe(entry);
    signal.addEventListener('abort', () => observer.disconnect(), { once: true });
  }
  return { schedule, start };
}

function setCreateLink(board, limit) {
  create.href = '../' + board + '/?limit=' + limit;
  create.textContent = '做我的 Top ' + limit;
  create.setAttribute('aria-label', '创建我的 Top ' + limit + ' ' + boardLabels[board] + '收藏');
}

async function showCollection() {
  collectionLoad?.abort();
  const controller = new AbortController();
  collectionLoad = controller;
  if (detail.open) viewer.closeImmediately();
  const { hash, searchParams } = new URL(window.location.href);
  const code = searchParams.get('s');
  title.textContent = '音乐收藏';
  document.title = siteName;
  gallery.hidden = true;
  list.replaceChildren();
  status.hidden = false;
  setCreateLink('albums', 10);

  if (code === null && hash.length < 2) {
    status.textContent = '打开朋友发来的完整分享链接，即可查看对方的收藏。';
    return;
  }

  status.textContent = '正在打开收藏…';
  let collection;
  try {
    const fragment = code === null ? hash : await readPublishedFragment(code, controller.signal);
    collection = await readShareFragment(fragment);
  } catch (error) {
    if (controller.signal.aborted) return;
    status.textContent = error?.message || '这份收藏暂时无法打开，请检查分享链接。';
    return;
  }
  if (controller.signal.aborted) return;

  const { board, limit, name, items } = collection;
  const boardTitle = board === 'albums' ? 'Album' : 'Artist';
  const size = `Top ${limit}`;
  const defaultHeading = `${boardTitle} ${size}`;
  const heading = !name || name === `${boardLabels[board]} ${size}` ? defaultHeading : name;
  if (heading === defaultHeading) {
    title.replaceChildren(boardTitle + ' ', element('span', 'music-heading-limit', size));
  } else {
    title.textContent = heading;
  }
  document.title = heading === siteName ? siteName : heading + ' · ' + siteName;
  setCreateLink(board, limit);
  if (!items.length) {
    status.textContent = '这份收藏还没有条目。';
    return;
  }

  const queue = artworkQueue(board, controller.signal);
  const views = items.map((item, index) => showCard(item, index, board, queue));
  list.replaceChildren(...views.map(({ entry }) => entry));
  gallery.hidden = false;
  status.hidden = true;
  void queue.start(views).catch(() => {});
}

detail.addEventListener('close', () => {
  if (!detail.open) detailLoad?.abort();
});
document.querySelector('.skip').addEventListener('click', (event) => {
  event.preventDefault();
  document.querySelector('#main').focus();
});
window.addEventListener('hashchange', showCollection);
void showCollection();

import { readShareFragment } from '../share-codec.js';

const title = document.querySelector('#collection-title');
const kind = document.querySelector('#share-kind');
const count = document.querySelector('#share-count');
const status = document.querySelector('#share-status');
const gallery = document.querySelector('#share-gallery');
const list = document.querySelector('#share-items');
const create = document.querySelector('#create-collection');

const boardLabels = {
  albums: { name: '专辑', measure: '张' },
  artists: { name: '音乐人', measure: '位' },
};
const bundledCover = /^\/media\/[\w.-]+\.(?:jpe?g|png|webp|gif|avif)$/i;

function addText(parent, tag, className, value) {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = value;
  parent.append(element);
  return element;
}

function webUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
}

function showCard(item, index) {
  const entry = document.createElement('li');
  const cover = document.createElement('div');
  cover.className = 'share-cover';
  const image = bundledCover.test(item.image) ? new URL(`..${item.image}`, import.meta.url).href : webUrl(item.image);
  if (image) {
    const thumbnail = document.createElement('img');
    thumbnail.alt = '';
    thumbnail.loading = index < 5 ? 'eager' : 'lazy';
    thumbnail.decoding = 'async';
    thumbnail.addEventListener('error', () => thumbnail.remove(), { once: true });
    thumbnail.src = image;
    cover.append(thumbnail);
  }
  entry.append(cover);

  const caption = document.createElement('div');
  caption.className = 'share-card-caption';
  addText(caption, 'h2', 'share-card-name', item.title);
  if (item.subtitle && item.subtitle !== item.title) addText(caption, 'p', 'share-card-subtitle', item.subtitle);
  const year = String(item.date ?? '').match(/^\d{4}/)?.[0];
  const metadata = [item.creator, year, item.genre].filter(Boolean).join(' · ');
  if (metadata) addText(caption, 'p', 'share-card-meta', metadata);
  const source = webUrl(item.url);
  if (source) {
    const link = addText(caption, 'a', 'share-card-source', item.source || '来源');
    link.href = source;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
  }
  entry.append(caption);
  return entry;
}

function setCreateLink(board, limit) {
  create.href = `../b/${board}/?limit=${limit}`;
  create.textContent = `做我的 Top ${limit}`;
  create.setAttribute('aria-label', `创建我的 Top ${limit} ${boardLabels[board].name}收藏`);
}

async function showCollection() {
  const fragment = window.location.hash;
  title.textContent = '音乐收藏';
  document.title = '音乐收藏';
  kind.hidden = true;
  count.hidden = true;
  gallery.hidden = true;
  list.replaceChildren();
  status.hidden = false;
  setCreateLink('albums', 10);

  if (fragment.length < 2) {
    status.textContent = '打开朋友发来的完整分享链接，即可查看对方的收藏。';
    return;
  }

  status.textContent = '正在打开收藏…';
  let collection;
  try {
    collection = await readShareFragment(fragment);
  } catch (error) {
    if (window.location.hash !== fragment) return;
    status.textContent = error?.message || '这份收藏暂时无法打开，请检查分享链接。';
    return;
  }
  if (window.location.hash !== fragment) return;

  const { board, limit, name, items } = collection;
  const label = boardLabels[board];
  title.textContent = name || `${label.name}收藏`;
  document.title = `${title.textContent} · 音乐收藏`;
  kind.textContent = `${label.name}收藏 · Top ${limit}`;
  kind.hidden = false;
  count.textContent = `${items.length} ${label.measure}${label.name}`;
  count.hidden = false;
  setCreateLink(board, limit);
  if (!items.length) {
    status.textContent = '这份收藏还没有条目。';
    return;
  }

  list.replaceChildren(...items.map(showCard));
  gallery.hidden = false;
  status.hidden = true;
}

window.addEventListener('hashchange', showCollection);
showCollection();

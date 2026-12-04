import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { musicSelectionField, normalizeMusicSelections } from '../public/album-selection.js';

export class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const formats = new Map([
  ['image/jpeg', '.jpg'], ['image/png', '.png'], ['image/webp', '.webp'],
  ['image/gif', '.gif'], ['image/avif', '.avif'],
]);
const imageHosts = [
  'mzstatic.com', 'music.126.net', '126.net', 'qpic.cn', 'gtimg.cn', 'qq.com',
  'archive.org', 'coverartarchive.org', 'wikimedia.org', 'bgm.tv', 'bcbits.com',
  'wikidata.org', 'sonemic.com', 'discogs.com', 'bgmimg.anibt.net',
  'images.microcms-assets.io', 'img1.wsimg.com',
];
const bundledImage = /^\/media\/[\w.-]+$/;
const cachedImage = /^\/artwork\/[a-f0-9]{32}\.(jpg|png|webp|gif|avif)$/;
const maxArtwork = 10 * 1024 * 1024;

function string(value, max = 300) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function publicUrl(input) {
  try {
    const url = new URL(input);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

function imageUrl(input) {
  return bundledImage.test(input) || cachedImage.test(input) ? input : publicUrl(input)?.href ?? '';
}

function normalizeHistory(history) {
  if (!Array.isArray(history) || history.length > 3000) {
    throw new RequestError(400, '评分记录格式有误或已达到 3000 条。');
  }
  return history.map((event) => {
    const timestamp = Date.parse(event?.at);
    if (!Number.isFinite(timestamp) || typeof event.score !== 'number' || !Number.isFinite(event.score) || event.score < 0 || event.score > 10) {
      throw new RequestError(400, '评分需要在 0–10 之间，并带有有效的记录日期。');
    }
    return { at: new Date(timestamp).toISOString(), score: Math.round(event.score * 10) / 10, note: string(event.note, 500) };
  }).sort((a, b) => a.at.localeCompare(b.at));
}

function normalizeItem(item, board) {
  const title = string(item?.title);
  if (!title) throw new RequestError(400, '请填写名称。');
  const normalized = { id: string(item.id, 80) || randomUUID(), title };
  for (const field of ['subtitle', 'creator', 'genre', 'date', 'source', 'externalId', 'category', 'imageSource']) {
    normalized[field] = string(item[field]);
  }
  normalized.description = string(item.description, 3000);
  normalized.note = string(item.note, 1000);
  normalized.url = publicUrl(item.url)?.href ?? '';
  if (item.imageSourceUrl) normalized.imageSourceUrl = publicUrl(item.imageSourceUrl)?.href ?? '';
  if (Array.isArray(item.relatedSources)) {
    normalized.relatedSources = item.relatedSources.slice(0, 8).flatMap((entry) => {
      const source = string(entry?.source, 100);
      const url = publicUrl(entry?.url)?.href;
      return source && url ? [{ source, url }] : [];
    });
  }
  normalized.image = imageUrl(item.image);
  normalized.remoteImage = publicUrl(item.remoteImage)?.href ?? '';
  if (item.imageUpload) normalized.imageUpload = item.imageUpload;
  if (board === 'works') normalized.history = normalizeHistory(item.history ?? []);
  return normalized;
}

async function fetchArtwork(address) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const url = publicUrl(address);
    if (!url || url.port || !imageHosts.some((site) => url.hostname === site || url.hostname.endsWith(`.${site}`))) return null;
    const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(6500) });
    if (response.status >= 300 && response.status < 400 && response.headers.has('location')) {
      await response.body?.cancel();
      address = new URL(response.headers.get('location'), url).href;
      continue;
    }
    const type = response.headers.get('content-type')?.split(';')[0];
    if (!response.ok || !formats.has(type) || Number(response.headers.get('content-length')) > maxArtwork) {
      await response.body?.cancel();
      return null;
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > maxArtwork) return null;
      chunks.push(chunk);
    }
    return { type, bytes: Buffer.concat(chunks, size) };
  }
  return null;
}

function uploadedArtwork(value) {
  const match = typeof value === 'string' && value.match(/^data:(image\/(?:jpeg|png|webp|gif|avif));base64,([\w+/=]+)$/);
  if (!match) throw new RequestError(400, '图片格式需要为 JPG、PNG、WebP、GIF 或 AVIF。');
  const bytes = Buffer.from(match[2], 'base64');
  if (bytes.length === 0 || bytes.length > maxArtwork) throw new RequestError(400, '图片大小需要在 10 MB 以内。');
  return { type: match[1], bytes };
}

export function createStore(dataPath, publicPath) {
  const artworkPath = join(dataPath, 'artwork');

  function read(board) {
    try {
      return JSON.parse(readFileSync(join(dataPath, `${board}.json`), 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const items = JSON.parse(readFileSync(join(publicPath, 'data', `${board}.json`), 'utf8'));
      return { revision: 0, demo: true, items };
    }
  }

  function ensureRevision(board, revision) {
    const current = read(board);
    if (current.revision !== revision) throw new RequestError(409, '榜单已在另一个页面更新。请刷新后重试。');
    return current;
  }

  async function cacheImage(item) {
    const upload = item.imageUpload;
    delete item.imageUpload;
    if (!upload && !item.image.startsWith('http')) return;
    const file = upload ? uploadedArtwork(upload) : await fetchArtwork(item.image).catch(() => null);
    if (!file) return;
    const hash = createHash('sha256').update(file.bytes).digest('hex').slice(0, 32);
    const name = `${hash}${formats.get(file.type)}`;
    mkdirSync(artworkPath, { recursive: true });
    try {
      writeFileSync(join(artworkPath, name), file.bytes, { flag: 'wx' });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    item.remoteImage = upload ? '' : item.image;
    item.image = `/artwork/${name}`;
  }

  async function write(board, input) {
    const limit = board === 'works' ? 250 : 30;
    if (!Array.isArray(input?.items) || input.items.length > limit) throw new RequestError(400, `此榜单最多可保存 ${limit} 条。`);
    ensureRevision(board, input.revision);
    const items = input.items.map((item) => normalizeItem(item, board));
    if (new Set(items.map((item) => item.id)).size !== items.length) throw new RequestError(400, '存在重复的条目编号。');
    await Promise.all(items.map(cacheImage));
    const previous = ensureRevision(board, input.revision);

    const next = { revision: input.revision + 1, demo: Boolean(input.demo), items };
    const selectionField = musicSelectionField(board);
    if (selectionField) {
      const selections = {
        ...normalizeMusicSelections(previous[selectionField], items),
        ...normalizeMusicSelections(input[selectionField], items),
      };
      if (Object.keys(selections).length) next[selectionField] = selections;
    }
    const pending = join(dataPath, `${board}-${randomUUID()}.tmp`);
    mkdirSync(dataPath, { recursive: true });
    try {
      writeFileSync(pending, JSON.stringify(next, null, 2), 'utf8');
      renameSync(pending, join(dataPath, `${board}.json`));
    } finally {
      rmSync(pending, { force: true });
    }
    return next;
  }

  return { read, write, artworkPath };
}

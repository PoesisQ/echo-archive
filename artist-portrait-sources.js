import { musicKey } from './music-match.js';

const bandcampHost = /^[a-z0-9-]+\.bandcamp\.com$/i;
const bandcampImage = /^https:\/\/f\d+\.bcbits\.com\/img\/\d+_\d+\.(?:jpe?g|png|webp)$/i;
const previewCacheKey = 'echo-artist-page-portraits';
const portraitCache = new Map();
const pendingPages = new Map();
let previewQueue = Promise.resolve();
let previewRetryAt = 0;

const bandcampFields = {
  name: ['#band-name-location .title', 'text'],
  photo: ['#bio-container .artists-bio-pic-uploaded a.popupImage', 'href'],
  thumbnail: ['#bio-container .artists-bio-pic-uploaded img.band-photo', 'src'],
};
const officialFields = {
  name: ['meta[property="og:title"]', 'content'],
  type: ['meta[property="og:type"]', 'content'],
  photo: ['meta[property="og:image"]', 'content'],
  heading: ['h1', 'text'],
  portrait: ['img.artist-photo, .artist-portrait img, img.press-photo, img.profile-image', 'src'],
  structured: ['script[type="application/ld+json"]', 'text'],
};

function publicAddress(value, base) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value, base);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || !url.hostname.includes('.')
      || /^(?:\d+\.){3}\d+$/.test(url.hostname) || /\.(?:local|localhost|internal|invalid|test)$/.test(url.hostname)) return null;
    url.hash = '';
    return url;
  } catch {
    return null;
  }
}

export function resizedPortraitUrl(image) {
  return 'https://wsrv.nl/?' + new URLSearchParams({ url: image, w: 640, output: 'jpg' });
}

export function bandcampProfileUrl(value) {
  const url = publicAddress(value);
  return url && bandcampHost.test(url.hostname) ? new URL('/music', url).href : '';
}

function readCache() {
  try {
    return JSON.parse(globalThis.localStorage?.getItem(previewCacheKey) || '{}') || {};
  } catch {
    return {};
  }
}

function saveCache(key, data) {
  try {
    const entries = Object.entries(readCache()).filter(([name, value]) => name !== key && value?.until > Date.now()).slice(-79);
    entries.push([key, { data, until: Date.now() + 7 * 86_400_000 }]);
    globalThis.localStorage?.setItem(previewCacheKey, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Portraits still work when storage is unavailable.
  }
}

async function directPage(address, fields, signal) {
  if (typeof document === 'undefined' || signal?.aborted) return null;
  try {
    const timeout = AbortSignal.timeout(1_400);
    const response = await fetch(address, {
      credentials: 'omit', signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    });
    if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) return null;
    const template = document.createElement('template');
    template.innerHTML = await response.text();
    const data = { url: response.url };
    for (const [key, [selector, attr]] of Object.entries(fields)) {
      const node = template.content.querySelector(selector);
      data[key] = attr === 'text' ? node?.textContent?.trim() : node?.getAttribute(attr);
    }
    return data;
  } catch {
    return null;
  }
}

async function pagePreview(address, fields, signal) {
  const url = new URL('https://api.microlink.io/');
  url.searchParams.set('url', address);
  url.searchParams.set('meta', 'false');
  for (const [key, [selector, attr]] of Object.entries(fields)) {
    url.searchParams.set(`data.${key}.selector`, selector);
    url.searchParams.set(`data.${key}.attr`, attr);
  }
  // Public metadata lookups share the preview service's concurrency allowance.
  const request = previewQueue.then(async () => {
    if (signal?.aborted || Date.now() < previewRetryAt) return null;
    const timeout = AbortSignal.timeout(3_600);
    const response = await fetch(url, { credentials: 'omit', signal: signal ? AbortSignal.any([timeout, signal]) : timeout });
    if (response.status === 429) {
      const retry = Number(response.headers.get('retry-after'));
      previewRetryAt = Date.now() + (retry > 0 ? retry * 1_000 : 60_000);
    }
    if (!response.ok) return null;
    const body = await response.json();
    return body.status === 'success' ? body.data : null;
  }).catch(() => null);
  previewQueue = request;
  return request;
}

function structuredPortrait(value, names) {
  let data;
  try {
    data = typeof value === 'string' ? JSON.parse(value) : value;
  } catch {
    return '';
  }
  const roots = Array.isArray(data) ? data : [data];
  const profiles = roots.flatMap((root) => [root, ...(Array.isArray(root?.['@graph']) ? root['@graph'] : []), root?.mainEntity]);
  for (const profile of profiles) {
    const types = [profile?.['@type']].flat();
    if (!types.some((type) => ['Person', 'MusicGroup', 'PerformingGroup'].includes(type?.split?.('/').at(-1)))) continue;
    if (!names.has(musicKey(profile.name))) continue;
    const [image] = [profile.image].flat();
    if (typeof image === 'string') return image;
    if (image?.url || image?.contentUrl) return image.url || image.contentUrl;
  }
  return '';
}

function portraitData(data, address, bandcamp, names) {
  if (!data) return null;
  const resolved = publicAddress(data.url);
  if (!resolved || resolved.hostname.replace(/^www\./, '') !== address.hostname.replace(/^www\./, '')) return null;
  if (bandcamp) {
    const image = [data.photo, data.thumbnail].find((value) => bandcampImage.test(value));
    return image && names.has(musicKey(data.name)) ? { image, sourceUrl: resolved.href } : null;
  }
  const explicitProfile = names.has(musicKey(data.name)) && data.type === 'profile' ? data.photo : '';
  const labelledPortrait = [data.heading, data.name].some((name) => names.has(musicKey(name))) ? data.portrait : '';
  const image = publicAddress(structuredPortrait(data.structured, names) || explicitProfile || labelledPortrait, resolved);
  return image ? { image: image.href, sourceUrl: resolved.href } : null;
}

export async function canDrawPortrait(image, signal) {
  try {
    const timeout = AbortSignal.timeout(2_200);
    const response = await fetch(image, {
      method: 'HEAD', mode: 'cors', credentials: 'omit', signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    });
    return response.ok && /^image\/(?:jpeg|png|webp|gif|avif)$/i.test(response.headers.get('content-type')?.split(';')[0] || '');
  } catch {
    return false;
  }
}

async function findPagePortrait(address, bandcamp, names, signal) {
  const key = [address.href, ...[...names].sort()].join('|');
  const cached = portraitCache.get(key) || readCache()[key];
  if (cached?.until > Date.now()) return cached.data;
  if (pendingPages.has(key)) return pendingPages.get(key);

  const request = (async () => {
    const fields = bandcamp ? bandcampFields : officialFields;
    const direct = await directPage(address.href, fields, signal);
    const match = portraitData(direct, address, bandcamp, names)
      || portraitData(await pagePreview(address.href, fields, signal), address, bandcamp, names);
    if (!match || signal?.aborted) return null;
    const original = bandcamp ? resizedPortraitUrl(match.image) : match.image;
    let image = await canDrawPortrait(original, signal) ? original : '';
    if (!image && !bandcamp && !new URL(match.image).search && !signal?.aborted) {
      const resized = resizedPortraitUrl(match.image);
      if (await canDrawPortrait(resized, signal)) image = resized;
    }
    if (!image) return null;
    const data = { image, imageSource: bandcamp ? 'Bandcamp' : '音乐人官网', imageSourceUrl: match.sourceUrl };
    portraitCache.set(key, { data, until: Date.now() + 7 * 86_400_000 });
    if (portraitCache.size > 80) portraitCache.delete(portraitCache.keys().next().value);
    saveCache(key, data);
    return data;
  })().finally(() => pendingPages.delete(key));
  pendingPages.set(key, request);
  return request;
}

export async function artistPagePortrait(link, names, signal) {
  if (signal?.aborted) return null;
  const bandcamp = link.type === 'bandcamp';
  const address = publicAddress(bandcamp ? bandcampProfileUrl(link.url) : link.url);
  if (!address) return null;
  address.search = '';
  const exactNames = new Set(names.map(musicKey).filter(Boolean));
  return exactNames.size ? findPagePortrait(address, bandcamp, exactNames, signal) : null;
}

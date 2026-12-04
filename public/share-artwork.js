import { localServer } from './runtime.js';

const appleHosts = new Set(['music.apple.com', 'itunes.apple.com']);
const appleImageHost = /^(?:is\d+(?:-ssl)?|a\d+)\.mzstatic\.com$/i;
const artworkData = /^data:image\/(?:jpeg|png|webp|gif|avif);base64,[\w+/=]+$/i;

function webUrl(value) {
  try {
    const url = new URL(value);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url;
  } catch {
    return null;
  }
  return null;
}

function appleImageAt600(url) {
  if (url?.port || !appleImageHost.test(url?.hostname || '')) return '';
  const thumbnail = new URL(url);
  thumbnail.protocol = 'https:';
  thumbnail.pathname = thumbnail.pathname.replace(/\/\d+x\d+bb(\.(?:jpe?g|png|webp))$/i, '/600x600bb$1');
  return thumbnail.href;
}

export function coverSources(item, displayed) {
  const sources = new Set();
  if (artworkData.test(item.imageData)) sources.add(item.imageData);
  for (const address of [displayed?.currentSrc || displayed?.src, item.image, item.remoteImage]) {
    if (/^\/media\/[\w.-]+$/.test(address) || (localServer && /^\/artwork\/[\w.-]+$/.test(address))) {
      sources.add(new URL(address.slice(1), import.meta.url).href);
    } else if (artworkData.test(address)) {
      sources.add(address);
    } else {
      const url = webUrl(address);
      if (!url) continue;
      const thumbnail = appleImageAt600(url);
      if (thumbnail) sources.add(thumbnail);
      sources.add(url.href);
    }
  }
  return sources;
}

function sourcesFor(item) {
  const related = Array.isArray(item.relatedSources) ? item.relatedSources : [];
  return [item.url, ...related.map((source) => source?.url)].map(webUrl).filter(Boolean);
}

function appleRelease(item) {
  for (const link of sourcesFor(item)) {
    if (link.port || !appleHosts.has(link.hostname)) continue;
    const match = link.pathname.match(/^\/(?:(\w{2})\/)?album\/(?:[^/]+\/)?(\d{1,18})\/?$/i);
    if (match) return { id: match[2], country: match[1]?.toUpperCase() || 'US' };
  }
  if (item.source === 'Apple Music' && /^\d{1,18}$/.test(item.externalId)) return { id: item.externalId, country: 'US' };
  return null;
}

export async function linkedAlbumCover(item, { signal } = {}) {
  const release = appleRelease(item);
  if (!release || signal?.aborted) return '';
  try {
    const timer = AbortSignal.timeout(2_200);
    const url = new URL('https://itunes.apple.com/lookup');
    url.search = new URLSearchParams(release);
    const response = await fetch(url, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: signal ? AbortSignal.any([timer, signal]) : timer,
    });
    if (!response.ok) return '';
    const { results } = await response.json();
    const album = results?.find((entry) => entry.wrapperType === 'collection' && String(entry.collectionId) === String(release.id));
    return appleImageAt600(webUrl(album?.artworkUrl100 || album?.artworkUrl60));
  } catch {
    return '';
  }
}

function archiveSource(item) {
  for (const link of sourcesFor(item)) {
    if (link.port || (link.hostname !== 'musicbrainz.org' && link.hostname !== 'www.musicbrainz.org')) continue;
    const path = link.pathname.match(/^\/(release|release-group)\/([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})\/?$/i);
    if (path) return `https://coverartarchive.org/${path[1]}/${path[2]}/front-500`;
  }
  return '';
}

function alternateImage(value) {
  const url = webUrl(value);
  if (url?.protocol !== 'https:' || url.port) return '';
  if (url.hostname === 'coverartarchive.org') url.pathname = url.pathname.replace(/\/front-1200$/, '/front-500');
  return appleImageAt600(url) || url.href;
}

async function lookupCatalogArtwork(options) {
  try {
    const { findCatalogArtwork } = await import('./music-browser.js?v=8');
    return await findCatalogArtwork?.(options) ?? [];
  } catch {
    return [];
  }
}

export async function findAlternateCovers(item, board, { signal, exclude } = {}) {
  if (!item || !['albums', 'artists'].includes(board) || signal?.aborted) return [];
  const timer = AbortSignal.timeout(board === 'artists' ? 9_000 : 6_500);
  const deadline = signal ? AbortSignal.any([timer, signal]) : timer;
  const seen = coverSources(item);
  for (const address of exclude || []) seen.add(address);
  const unique = (values) => [...new Set(values.map(alternateImage).filter((url) => url && !seen.has(url)))];
  const album = board === 'albums';
  const archive = album ? archiveSource(item) : '';
  const preferred = album ? await linkedAlbumCover(item, { signal: deadline }) : '';
  if (preferred && !seen.has(preferred)) return unique([preferred, archive]);
  if (deadline.aborted) return unique([archive]);
  const discovered = await lookupCatalogArtwork({
    type: album ? 'album' : 'artist', item, title: item.title, creator: item.creator, date: item.date, signal: deadline,
    accept: (value) => { const url = alternateImage(value); return Boolean(url && !seen.has(url)); },
  });
  return unique([...discovered, archive]).slice(0, 4);
}

const labels = {
  apple: 'Apple Music',
  musicbrainz: 'MusicBrainz',
  netease: '网易云音乐',
  qq: 'QQ 音乐',
  rym: 'Rate Your Music',
};
const supported = ['apple', 'musicbrainz'];
const cache = new Map();
let portraitIndex;
let nextMusicBrainzRequest = 0;

function endpoint(address, params) {
  const url = new URL(address);
  url.search = new URLSearchParams(params).toString();
  return url.href;
}

const text = (value) => typeof value === 'string' ? value.trim() : '';

function safeUrl(value) {
  try {
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) return '';
    if (url.protocol === 'http:') url.protocol = 'https:';
    return url.href;
  } catch {
    return '';
  }
}

async function json(url) {
  const response = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(7_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function musicBrainz(url) {
  const now = Date.now();
  const delay = Math.max(0, nextMusicBrainzRequest - now);
  if (delay > 3_000) throw new Error('MusicBrainz rate limit');
  nextMusicBrainzRequest = now + delay + 1_100;
  if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
  return json(url);
}

function sourceLink(source, artist, query) {
  if (source === 'netease') return `https://music.163.com/#/search/m/?${new URLSearchParams({ s: query, type: artist ? '100' : '10' })}`;
  if (source === 'qq') return endpoint('https://y.qq.com/n/ryqq_v2/search', { w: query });
  if (source === 'rym') return endpoint('https://rateyourmusic.com/search', { searchterm: query, searchtype: artist ? 'a' : 'l' });
  if (source === 'apple') return endpoint('https://music.apple.com/search', { term: query });
  return endpoint('https://musicbrainz.org/search', { query, type: artist ? 'artist' : 'release_group', method: 'indexed' });
}

function makeItem(source, id, fields) {
  const item = {
    title: '', creator: '', genre: '', date: '', image: '', url: '', description: '',
    ...fields, source: labels[source], externalId: String(id),
  };
  if (item.image) item.imageSource = item.source;
  if (item.genre) item.genreSource = item.source;
  return item;
}

function appleItem(row, artist) {
  const title = text(artist ? row.artistName : row.collectionName);
  const id = artist ? row.artistId : row.collectionId;
  if (!id || !title || row.wrapperType !== (artist ? 'artist' : 'collection')) return null;
  const image = safeUrl(row.artworkUrl100 || row.artworkUrl60)
    .replace(/\/\d+x\d+[^/]*\.(jpg|png|webp)(?=$|\?)/i, '/1200x1200bb.$1');
  return makeItem('apple', id, {
    title,
    creator: artist ? '' : text(row.artistName),
    genre: text(row.primaryGenreName),
    date: artist ? '' : text(row.releaseDate).slice(0, 10),
    image,
    url: safeUrl(artist ? row.artistLinkUrl || row.artistViewUrl : row.collectionViewUrl),
  });
}

function brainzItem(row, entity) {
  const artist = entity === 'artist';
  const title = text(artist ? row.name : row.title);
  if (!row.id || !title) return null;
  const credits = row['artist-credit'] || [];
  const tags = (row.genres?.length ? row.genres : row.tags || [])
    .filter((tag) => tag.count > 0 && text(tag.name))
    .sort((left, right) => right.count - left.count)
    .slice(0, 3)
    .map((tag) => tag.name);
  return makeItem('musicbrainz', row.id, {
    title,
    creator: artist ? text(row.area?.name || row['begin-area']?.name)
      : credits.map((credit) => `${credit.name || credit.artist?.name || ''}${credit.joinphrase || ''}`).join('').trim(),
    creatorAliases: credits.flatMap((credit) => [credit.artist?.name, ...(credit.artist?.aliases || []).map((alias) => alias.name)]).filter(Boolean),
    aliases: [...(row.aliases || []).map((alias) => alias.name), ...(row.releases || []).map((release) => release.title)].filter(Boolean),
    genre: tags.join(' / '),
    date: text(artist ? row.type === 'Group' ? row['life-span']?.begin : '' : row['first-release-date'] || row.date),
    image: artist ? '' : `https://coverartarchive.org/${entity}/${encodeURIComponent(row.id)}/front-1200`,
    url: `https://musicbrainz.org/${entity}/${encodeURIComponent(row.id)}`,
    description: text(row.disambiguation),
  });
}

function storefront(query) {
  if (/[\u3040-\u30ff]/u.test(query)) return 'JP';
  if (/\p{Script=Han}/u.test(query)) return 'TW';
  return 'US';
}

async function appleSearch(artist, query) {
  const data = await json(endpoint('https://itunes.apple.com/search', {
    term: query, country: storefront(query), media: 'music', entity: artist ? 'musicArtist' : 'album', limit: 12,
  }));
  return (data.results || []).map((result) => appleItem(result, artist)).filter(Boolean);
}

async function brainzSearch(artist, query) {
  const entity = artist ? 'artist' : 'release-group';
  const escaped = query.replace(/[+\-&|!(){}\[\]^"~*?:\\/]/g, '\\$&');
  const data = await musicBrainz(endpoint(`https://musicbrainz.org/ws/2/${entity}`, { fmt: 'json', query: escaped, limit: 12 }));
  return (data[artist ? 'artists' : 'release-groups'] || []).map((result) => brainzItem(result, entity)).filter(Boolean);
}

function parseLink(query) {
  if (!/^https?:\/\//i.test(query) && !/^[\w.-]+\.[a-z]{2,}\//i.test(query)) return null;
  const address = safeUrl(/^https?:\/\//i.test(query) ? query : `https://${query}`);
  return address ? new URL(address) : null;
}

async function lookupLink(artist, url) {
  const host = url.hostname.replace(/^www\./, '');
  const source = new Map([
    ['music.163.com', 'netease'], ['y.qq.com', 'qq'], ['rateyourmusic.com', 'rym'],
    ['music.apple.com', 'apple'], ['itunes.apple.com', 'apple'], ['musicbrainz.org', 'musicbrainz'],
  ]).get(host);
  if (!supported.includes(source)) {
    return { results: [], sourceUrl: url.href, warning: source
      ? `${labels[source]} 的详情需在原站查看。可用名称查询 Apple Music 或 MusicBrainz，也可以手动录入。`
      : '可粘贴 Apple Music 或 MusicBrainz 的详情链接，也可以用名称查询。' };
  }
  const kind = artist ? '音乐人' : '专辑';
  try {
    let item;
    if (source === 'apple') {
      const route = url.pathname.match(/^\/(?:(\w{2})\/)?(artist|album)\/(?:[^/]+\/)?([0-9]+)\/?$/i);
      if (!route || (route[2].toLowerCase() === 'artist') !== artist) {
        return { results: [], sourceUrl: url.href, warning: `请粘贴 Apple Music 的${kind}详情链接。` };
      }
      const data = await json(endpoint('https://itunes.apple.com/lookup', { id: route[3], country: route[1]?.toUpperCase() || 'US' }));
      item = (data.results || []).map((result) => appleItem(result, artist)).find(Boolean);
    } else {
      const route = url.pathname.match(/^\/(artist|release|release-group)\/([a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12})\/?$/i);
      if (!route || (route[1].toLowerCase() === 'artist') !== artist) {
        return { results: [], sourceUrl: url.href, warning: `请粘贴 MusicBrainz 的${kind}详情链接。` };
      }
      const entity = route[1].toLowerCase();
      const data = await musicBrainz(endpoint(`https://musicbrainz.org/ws/2/${entity}/${route[2]}`, {
        fmt: 'json', inc: artist ? 'aliases+genres' : 'artist-credits+genres',
      }));
      item = brainzItem(data, entity);
    }
    if (!item) throw new Error('No matching item');
    return { results: await present([item], artist) };
  } catch {
    return { results: [], sourceUrl: url.href, warning: `${labels[source]} 暂时无法读取此链接。可以用名称查询或手动录入。` };
  }
}

function normalized(value) {
  return text(value).normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

const itemNames = (item) => [item.title, ...(item.aliases || [])].map(normalized).filter(Boolean);
const creditNames = (item) => [item.creator, ...(item.creatorAliases || [])].map(normalized).filter(Boolean);

function sameItem(left, right, artist) {
  if (!itemNames(left).some((name) => itemNames(right).includes(name))) return false;
  if (artist) return true;
  if (!creditNames(left).some((name) => creditNames(right).includes(name))) return false;
  return !left.date || !right.date || left.date.slice(0, 4) === right.date.slice(0, 4);
}

function relevance(item, query) {
  const names = itemNames(item);
  const credits = creditNames(item);
  if (names.includes(query) || credits.some((credit) => names.some((name) => [name + credit, credit + name].includes(query)))) return 60;
  if (names.some((name) => name.includes(query))) return 35;
  return 0;
}

function merge(item, other) {
  for (const field of ['creator', 'description', 'date', 'genre', 'image']) {
    if (!item[field] && other[field]) {
      item[field] = other[field];
      if (other[`${field}Source`]) item[`${field}Source`] = other[`${field}Source`];
    }
  }
  if (item.imageSource === labels.musicbrainz && other.imageSource === labels.apple) {
    item.image = other.image;
    item.imageSource = other.imageSource;
  }
}

async function present(items, artist) {
  if (artist && items.length) {
    portraitIndex ??= json(new URL('./data/artists.json', import.meta.url)).catch(() => []);
    const portraits = await portraitIndex;
    for (const item of items) {
      if (item.image) continue;
      const names = itemNames(item);
      const portrait = portraits.find((candidate) =>
        (candidate.source === item.source && candidate.externalId === item.externalId)
        || [candidate.title, candidate.subtitle].some((name) => names.includes(normalized(name))),
      );
      if (portrait && /^\/media\/[\w.-]+$/.test(portrait.image)) {
        item.image = new URL(`.${portrait.image}`, import.meta.url).href;
        item.imageSource = portrait.imageSource || portrait.source;
      }
    }
  }
  return items.map(({ aliases, creatorAliases, ...item }) => item);
}

async function search(artist, query, source) {
  const link = parseLink(query);
  if (link) return lookupLink(artist, link);
  const fallback = source !== 'all' && !supported.includes(source);
  const order = fallback || source === 'all' ? artist ? ['musicbrainz', 'apple'] : supported : [source];
  const providers = { apple: appleSearch, musicbrainz: brainzSearch };
  const responses = await Promise.allSettled(order.map((provider) => providers[provider](artist, query)));
  const searchTerm = normalized(query);
  const ranked = responses.flatMap((response, providerIndex) => response.status === 'fulfilled'
    ? response.value.map((item, index) => ({ item, score: relevance(item, searchTerm) - index - providerIndex * 2 }))
    : []).sort((left, right) => right.score - left.score);
  const items = [];
  for (const { item } of ranked) {
    const existing = items.find((entry) => entry.source !== item.source && sameItem(item, entry, artist));
    if (existing) merge(existing, item);
    else if (items.length < 15) items.push(item);
  }
  const results = await present(items, artist);
  if (fallback) {
    const found = [...new Set(results.map((item) => item.source))].join(' 和 ');
    return {
      results,
      warning: `${labels[source]} 需在原站查看。${found ? `下方显示 ${found} 的检索结果。` : '可以换一个关键词或手动录入。'}`,
      sourceUrl: sourceLink(source, artist, query),
    };
  }
  if (responses.every((response) => response.status === 'rejected')) {
    const label = source === 'all' ? '音乐资料来源' : labels[source];
    return { results, warning: `${label} 暂时无法连接，可以重试或手动录入。`, sourceUrl: source === 'all' ? '' : sourceLink(source, artist, query) };
  }
  return { results };
}

export async function searchMusicBrowser({ type = 'album', query = '', source = 'all' } = {}) {
  const input = text(query).slice(0, 260);
  if (!input) return { results: [] };
  const artist = type === 'artist';
  const catalog = Object.hasOwn(labels, source) ? source : 'all';
  const key = JSON.stringify([artist, input, catalog]);
  const cached = cache.get(key);
  if (cached?.until > Date.now()) return cached.promise;
  const promise = search(artist, input, catalog);
  cache.set(key, { promise, until: Date.now() + 5 * 60_000 });
  if (cache.size > 64) cache.delete(cache.keys().next().value);
  try {
    const result = await promise;
    if (result.warning && !result.results.length) cache.delete(key);
    return result;
  } catch {
    cache.delete(key);
    return { results: [], warning: '音乐资料暂时无法读取。可以重新检索或手动录入。' };
  }
}

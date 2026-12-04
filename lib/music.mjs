import { foldHan } from '../public/han-search.js';
import { exactMusicMatch, matchesMusicTrack, musicKey, parseMusicQuery, scoreMusicItem } from '../public/music-match.js';

const LABELS = {
  netease: '网易云音乐',
  apple: 'Apple Music',
  musicbrainz: 'MusicBrainz',
  qq: 'QQ 音乐',
  rym: 'Rate Your Music',
};
const AGENT = 'TIERandMARKET/1.0 (local music catalog)';
const CATALOGS = ['netease', 'apple', 'musicbrainz'];
const CACHE_TTL = 5 * 60_000;
const searchCache = new Map();
let nextMusicBrainzRequest = 0;

function endpoint(base, params) {
  const url = new URL(base);
  url.search = new URLSearchParams(params).toString();
  return url.href;
}

async function remote(url, accept = 'application/json') {
  const response = await fetch(url, {
    headers: { Accept: accept, 'User-Agent': AGENT },
    signal: AbortSignal.timeout(7_000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return accept === 'application/json' ? response.json() : response.text();
}

async function musicBrainzRequest(url) {
  const now = Date.now();
  const delay = Math.max(0, nextMusicBrainzRequest - now);
  if (delay > 3_000) throw new Error('MusicBrainz rate limit');
  nextMusicBrainzRequest = now + delay + 1_100;
  if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
  return remote(url);
}

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function stringList(value) {
  if (Array.isArray(value)) return value.map(text).filter(Boolean);
  return typeof value === 'string' ? [value.trim()].filter(Boolean) : [];
}

function imageUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'http:') url.protocol = 'https:';
    return url.protocol === 'https:' ? url.href : '';
  } catch {
    return '';
  }
}

function officialNetEaseUrl(type, id) {
  return endpoint(`https://music.163.com/${type}`, { id });
}

function searchLink(source, type, query) {
  if (source === 'netease') {
    return `https://music.163.com/#/search/m/?${new URLSearchParams({ s: query, type: type === 'artist' ? '100' : '10' })}`;
  }
  if (source === 'qq') return endpoint('https://y.qq.com/n/ryqq_v2/search', { w: query });
  if (source === 'rym') {
    return endpoint('https://rateyourmusic.com/search', { searchterm: query, searchtype: type === 'artist' ? 'a' : 'l' });
  }
  if (source === 'apple') return endpoint('https://music.apple.com/search', { term: query });
  return endpoint('https://musicbrainz.org/search', { query, type: type === 'artist' ? 'artist' : 'release_group', method: 'indexed' });
}

function createItem(source, id, fields) {
  const item = {
    title: '', creator: '', genre: '', date: '', image: '', url: '', description: '',
    ...fields,
    source: LABELS[source],
    externalId: String(id),
  };
  if (item.image) item.imageSource = item.source;
  if (item.genre) item.genreSource = item.source;
  return item;
}

function neteaseDate(value) {
  if (!Number.isFinite(value) || value === 0) return '';
  const date = new Date(value + 8 * 60 * 60_000);
  return Number.isNaN(date.valueOf()) ? '' : date.toISOString().slice(0, 10);
}

function neteaseItem(row, type) {
  const artist = type === 'artist';
  const creators = row.artists?.length ? row.artists : [row.artist];
  const image = imageUrl(artist ? row.picUrl || row.img1v1Url : row.picUrl || row.blurPicUrl);
  return createItem('netease', row.idStr || row.id, {
    title: text(row.name),
    creator: artist ? '' : creators.map((credit) => text(credit?.name)).filter(Boolean).join(' / '),
    creatorAliases: artist ? [] : creators.flatMap((credit) => [...stringList(credit?.alias), ...stringList(credit?.trans)]),
    aliases: [...stringList(row.alias), ...stringList(row.transNames), ...stringList(row.trans)],
    genre: stringList(row.tags).join(' / '),
    date: artist ? '' : neteaseDate(row.publishTime),
    image: image.includes('/5639395138885805.') ? '' : image,
    url: officialNetEaseUrl(type, row.idStr || row.id),
    description: text(row.briefDesc || row.description).slice(0, 500),
  });
}

async function searchNetEase(type, query) {
  const artist = type === 'artist';
  const search = parseMusicQuery(query, artist);
  const term = foldHan(search.plain);
  async function entries(category, key) {
    const data = await remote(endpoint('https://music.163.com/api/search/get/web', {
      s: term, type: category, limit: 18, offset: 0,
    }));
    if (data.code !== 200) throw new Error('NetEase returned no catalog access');
    return data.result?.[key] || [];
  }
  const direct = search.song ? [] : (await entries(artist ? '100' : '10', artist ? 'artists' : 'albums'))
    .map((row) => neteaseItem(row, type));
  if (artist || direct.some((item) => scoreMusicItem(item, search, false) >= exactMusicMatch)) return direct;
  const tracks = await entries('1', 'songs').catch((error) => {
    if (search.song) throw error;
    return [];
  });
  const albums = new Map();
  for (const track of tracks) {
    const { album } = track;
    if (!album?.id || !album.name || albums.has(album.id)) continue;
    const credits = track.artists || [];
    const creator = credits.map((credit) => credit.name).join(' / ');
    if (!matchesMusicTrack(track.name, creator, search, credits.flatMap((credit) => stringList(credit.alias)))) continue;
    albums.set(album.id, { ...neteaseItem({ ...album, artists: credits }, 'album'), matchedTracks: [track.name] });
  }
  await Promise.all([...albums].slice(0, 2).map(async ([id, item]) => {
    if (item.image) return;
    const response = await remote(`https://music.163.com/api/album/${id}`).catch(() => null);
    if (response?.code === 200 && response.album?.id === id) mergeDetails(item, neteaseItem(response.album, 'album'));
  }));
  return [...direct, ...albums.values()];
}

function appleArtwork(value) {
  return imageUrl(value).replace(/\/\d+x\d+[^/]*\.(jpg|png|webp)(?=$|\?)/i, '/1200x1200bb.$1');
}

async function searchApple(type, query) {
  const artist = type === 'artist';
  const country = /[\u3040-\u30ff]/u.test(query) ? 'JP' : /\p{Script=Han}/u.test(query) ? 'TW' : 'US';
  const data = await remote(endpoint('https://itunes.apple.com/search', {
    term: query, country, media: 'music', entity: artist ? 'musicArtist' : 'album', limit: '15',
  }));
  return (data.results || []).filter((row) => artist ? row.artistId && row.artistName : row.collectionId && row.collectionName).map((row) =>
    createItem('apple', artist ? row.artistId : row.collectionId, {
      title: artist ? text(row.artistName) : text(row.collectionName),
      creator: artist ? '' : text(row.artistName),
      genre: text(row.primaryGenreName),
      date: artist ? '' : text(row.releaseDate).slice(0, 10),
      image: appleArtwork(row.artworkUrl100 || row.artworkUrl60),
      url: text(artist ? row.artistLinkUrl || row.artistViewUrl : row.collectionViewUrl),
    }),
  );
}

function brainzItem(row, type) {
  const artist = type === 'artist';
  const entity = artist ? 'artist' : 'release-group';
  const credits = row['artist-credit'] || [];
  const tags = (Array.isArray(row.genres) ? row.genres : row.tags || [])
    .filter((tag) => tag.count > 0 && text(tag.name))
    .sort((left, right) => right.count - left.count)
    .slice(0, 3)
    .map((tag) => tag.name);
  return createItem('musicbrainz', row.id, {
    title: text(artist ? row.name : row.title),
    creator: credits.map((credit) => `${credit.name || credit.artist?.name || ''}${credit.joinphrase || ''}`).join('').trim(),
    creatorAliases: credits.flatMap((credit) => [credit.artist?.name, ...(credit.artist?.aliases || []).map((alias) => alias.name)]).filter(Boolean),
    aliases: [
      ...(row.aliases || []).map((alias) => alias.name),
      ...(row.releases || []).map((release) => release.title),
    ].filter(Boolean),
    genre: tags.join(' / '),
    date: text(artist ? row['life-span']?.begin : row['first-release-date']),
    image: artist ? '' : `https://coverartarchive.org/release-group/${row.id}/front-1200`,
    url: `https://musicbrainz.org/${entity}/${row.id}`,
    description: [row.disambiguation, artist ? row.area?.name : ''].filter(Boolean).join(' · '),
  });
}

async function searchMusicBrainz(type, query) {
  const artist = type === 'artist';
  const entity = artist ? 'artist' : 'release-group';
  const escapedQuery = query.replace(/[+\-&|!(){}\[\]^"~*?:\\/]/g, '\\$&');
  const data = await musicBrainzRequest(endpoint(`https://musicbrainz.org/ws/2/${entity}`, {
    fmt: 'json', query: escapedQuery, limit: '15',
  }));
  return (data[artist ? 'artists' : 'release-groups'] || [])
    .filter((row) => row.id && (artist ? row.name : row.title))
    .map((row) => brainzItem(row, type));
}

function jsonLdNodes(html) {
  const nodes = [];
  function collect(value) {
    if (Array.isArray(value)) value.forEach(collect);
    else if (value && typeof value === 'object') {
      nodes.push(value);
      collect(value['@graph']);
    }
  }
  for (const match of html.matchAll(/<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi)) {
    try {
      collect(JSON.parse(match[1].trim()));
    } catch {
      // Some pages have an invalid optional JSON-LD block.
    }
  }
  return nodes;
}

function qqImage(value) {
  if (Array.isArray(value)) return qqImage(value[0]);
  return imageUrl(typeof value === 'string' ? value : value?.contentUrl || value?.url);
}

async function lookupQQ(type, id) {
  const artist = type === 'artist';
  const url = `https://y.qq.com/n/ryqq_v2/${artist ? 'singer' : 'albumDetail'}/${id}`;
  const html = await remote(url, 'text/html');
  const node = jsonLdNodes(html).find((entry) => stringList(entry['@type']).includes(artist ? 'MusicGroup' : 'MusicAlbum'));
  if (!node || !text(node.name)) throw new Error('QQ Music has no accessible page metadata');
  const creators = [node.byArtist].flat().map((credit) => text(credit?.name || credit)).filter(Boolean);
  return createItem('qq', id, {
    title: text(node.name),
    creator: artist ? '' : creators.join(' / '),
    aliases: stringList(node.alternateName),
    genre: stringList(node.genre).join(' / '),
    date: text(artist ? node.birthDate : node.datePublished).slice(0, 10),
    image: qqImage(node.image),
    url,
    description: text(node.description).slice(0, 500),
  });
}

function normalize(value) {
  return musicKey(text(value));
}

function names(item) {
  return [item.title, ...(item.aliases || [])].map(normalize).filter(Boolean);
}

function creditNames(item) {
  return [item.creator, ...(item.creatorAliases || [])].map(normalize).filter(Boolean);
}

function duplicate(left, right, type) {
  if (!names(left).some((name) => names(right).includes(name))) return false;
  if (type === 'artist') return true;
  if (!creditNames(left).some((name) => creditNames(right).includes(name))) return false;
  const years = [left.date, right.date].map((date) => Number(date.slice(0, 4)));
  return !years.every(Boolean) || years[0] === years[1];
}

function mergeDetails(item, match) {
  const coverArchive = item.image && item.imageSource === LABELS.musicbrainz;
  if (match.image && (!item.image || coverArchive)) {
    item.image = match.image;
    item.imageSource = match.imageSource;
  }
  if (!item.genre && match.genre) {
    item.genre = match.genre;
    item.genreSource = match.genreSource;
  }
  if (!item.date && match.date) item.date = match.date;
  if (!item.description && match.description) item.description = match.description;
}

function relevance(item, type, query, index) {
  const match = scoreMusicItem(item, query, type === 'artist');
  if (match < (query.pair.length || query.song ? 80 : 42)) return -1;
  const completeness = (item.image ? 3 : 0) + (item.genre ? 2 : 0);
  return match + completeness - index / 10;
}

function publicItem({ aliases, creatorAliases, matchedTracks, ...item }) {
  return matchedTracks?.[0] ? { ...item, matchedTrack: matchedTracks[0] } : item;
}

const providers = { netease: searchNetEase, apple: searchApple, musicbrainz: searchMusicBrainz };

async function keywordSearch(type, query, source) {
  const order = source === 'all' ? CATALOGS : source === 'netease' ? [source] : [source, ...CATALOGS.filter((catalog) => catalog !== source)];
  const responses = await Promise.allSettled(order.map((catalog) => providers[catalog](type, query)));
  const catalogs = responses.map((response) => response.status === 'fulfilled' ? response.value.filter((item) => item.title) : []);
  const enrichment = ['netease', 'musicbrainz', 'apple'].map((catalog) => catalogs[order.indexOf(catalog)]).filter(Boolean);
  const parsed = parseMusicQuery(query, type === 'artist');
  const candidates = catalogs.flatMap((items, catalogIndex) => {
    if (source !== 'all' && catalogIndex > 0) return [];
    return items.map((item, index) => ({ item, score: relevance(item, type, parsed, index) - catalogIndex }));
  }).filter(({ score }) => score >= 0).sort((left, right) => right.score - left.score);

  const results = [];
  for (const { item } of candidates) {
    if (source === 'all' && results.some((other) => duplicate(item, other, type))) continue;
    const enriched = { ...item };
    for (const catalog of enrichment) {
      const match = catalog.find((other) => item.source !== other.source && duplicate(item, other, type));
      if (match) mergeDetails(enriched, match);
    }
    results.push(enriched);
    if (results.length >= 15) break;
  }

  const result = { results: results.map(publicItem) };
  if (source !== 'all' && responses[0].status === 'rejected') {
    result.warning = `${LABELS[source]} 暂时无法检索。`;
    result.sourceUrl = searchLink(source, type, query);
  } else if (source === 'all' && responses.every((response) => response.status === 'rejected')) {
    result.warning = '音乐资料来源暂时无法连接，可以手动添加条目。';
  }
  return result;
}

function parseCatalogLink(query) {
  try {
    return new URL(/^https?:\/\//i.test(query) ? query : `https://${query}`);
  } catch {
    return null;
  }
}

async function lookupLink(type, url) {
  const { hostname, pathname } = url;
  const netease = hostname === 'music.163.com' || hostname === 'www.music.163.com';
  const qq = hostname === 'y.qq.com';
  const rym = hostname === 'rateyourmusic.com' || hostname === 'www.rateyourmusic.com';
  if (!netease && !qq && !rym) return null;
  const sourceUrl = url.protocol === 'https:' || url.protocol === 'http:' ? url.href : '';
  if (rym) {
    return { results: [], sourceUrl, warning: 'Rate Your Music 详情当前无法自动读取。可打开原站核对信息并手动填入。' };
  }
  if (netease) {
    const path = url.hash.startsWith('#/') ? url.hash.slice(1) : `${pathname}${url.search}`;
    const escaped = path.match(/^\/(?:m\/)?(album|artist)\?(.*)$/);
    const id = escaped ? new URLSearchParams(escaped[2]).get('id') : '';
    if (!escaped || escaped[1] !== type || !/^\d{1,16}$/.test(id || '')) {
      return { results: [], sourceUrl, warning: `请粘贴网易云音乐的${type === 'artist' ? '音乐人' : '专辑'}详情页链接。` };
    }
    try {
      const data = await remote(`https://music.163.com/api/${type}/${id}`);
      if (data.code === -462) {
        return { results: [], sourceUrl, warning: '网易云音乐要求验证后查看这条资料。可以打开原站，或在这里用名称检索。' };
      }
      if (data.code !== 200 || !data[type]?.name) throw new Error('NetEase returned no detail');
      const item = neteaseItem(data[type], type);
      if (!item.genre) {
        const matches = await Promise.allSettled([
          searchMusicBrainz(type, item.title), searchApple(type, item.title),
        ]);
        for (const match of matches) {
          if (match.status !== 'fulfilled') continue;
          const candidate = match.value.find((other) => duplicate(item, other, type));
          if (candidate) mergeDetails(item, candidate);
        }
      }
      return { results: [publicItem(item)] };
    } catch {
      return { results: [], sourceUrl, warning: '网易云音乐详情暂时无法读取。' };
    }
  }

  const match = pathname.match(/^\/n\/ryqq(?:_v2)?\/(albumDetail|singer)\/([a-z\d]{14})\/?$/i);
  if (!match || (match[1].toLowerCase() === 'singer') !== (type === 'artist')) {
    return { results: [], sourceUrl, warning: `请粘贴 QQ 音乐的${type === 'artist' ? '音乐人' : '专辑'}详情页链接。` };
  }
  try {
    return { results: [publicItem(await lookupQQ(type, match[2]))] };
  } catch {
    return { results: [], sourceUrl, warning: 'QQ 音乐详情页当前没有返回可读取的资料。可打开原站核对信息并手动填入。' };
  }
}

async function uncachedSearch(type, query, source) {
  const url = parseCatalogLink(query);
  if (url) {
    const linked = await lookupLink(type, url);
    if (linked) return linked;
  }
  if (/^https?:\/\//i.test(query)) {
    return { results: [], warning: '这个来源的详情链接暂不支持直接导入。可以用名称搜索，或手动输入来源链接。' };
  }
  if (source === 'qq' || source === 'rym') {
    const fallback = await keywordSearch(type, query, 'all');
    return {
      results: fallback.results,
      warning: source === 'qq'
        ? 'QQ 音乐可尝试通过详情页链接导入。以下为其他目录中的关键词结果。'
        : 'Rate Your Music 当前无法自动检索。以下为其他目录中的关键词结果。',
      sourceUrl: searchLink(source, type, query),
    };
  }
  return keywordSearch(type, query, source);
}

export async function searchMusic({ type = 'album', query: input = '', source: catalog = 'all' } = {}) {
  const query = text(input).slice(0, 260);
  if (!query) return { results: [] };
  const source = Object.hasOwn(LABELS, catalog) ? catalog : 'all';
  const kind = type === 'artist' ? 'artist' : 'album';
  const key = JSON.stringify([kind, query, source]);
  const now = Date.now();
  const cached = searchCache.get(key);
  if (cached && cached.expires > now) return cached.result;
  const result = uncachedSearch(kind, query, source);
  searchCache.set(key, { result, expires: now + CACHE_TTL });
  if (searchCache.size > 128) searchCache.delete(searchCache.keys().next().value);
  try {
    const value = await result;
    if (!value.results.length) searchCache.delete(key);
    return value;
  } catch {
    searchCache.delete(key);
    return { results: [], warning: '音乐资料暂时无法读取。可以重新检索或手动添加。' };
  }
}

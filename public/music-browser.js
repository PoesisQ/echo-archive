const labels = {
  apple: 'Apple Music',
  musicbrainz: 'MusicBrainz',
  audiodb: 'TheAudioDB',
  audius: 'Audius',
  netease: '网易云音乐',
  qq: 'QQ 音乐',
  rym: 'Rate Your Music',
};
const supported = ['audiodb', 'musicbrainz', 'apple', 'audius'];
const audioDbApi = 'https://www.theaudiodb.com/api/v1/json/123/';
const audiusApi = 'https://api.audius.co/v1/';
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

async function json(url, timeout = 7_000, signal) {
  const timer = AbortSignal.timeout(timeout);
  const response = await fetch(url, { credentials: 'omit', signal: signal ? AbortSignal.any([timer, signal]) : timer });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function musicBrainz(url, signal) {
  signal?.throwIfAborted();
  const now = Date.now();
  const delay = Math.max(0, nextMusicBrainzRequest - now);
  if (delay > 3_000) throw new Error('MusicBrainz rate limit');
  nextMusicBrainzRequest = now + delay + 1_100;
  if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
  return json(url, 7_000, signal);
}

function sourceLink(source, artist, query) {
  if (source === 'netease') return `https://music.163.com/#/search/m/?${new URLSearchParams({ s: query, type: artist ? '100' : '10' })}`;
  if (source === 'qq') return endpoint('https://y.qq.com/n/ryqq_v2/search', { w: query });
  if (source === 'rym') return endpoint('https://rateyourmusic.com/search', { searchterm: query, searchtype: artist ? 'a' : 'l' });
  if (source === 'apple') return endpoint('https://music.apple.com/search', { term: query });
  if (source === 'audiodb') return 'https://www.theaudiodb.com/';
  if (source === 'audius') return endpoint('https://audius.co/search', { query });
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
    appleArtistId: String(row.artistId || ''),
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
    brainzId: row.id,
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

function audioDbItem(row, artist) {
  const id = String((artist ? row.idArtist : row.idAlbum) || '');
  const title = text(artist ? row.strArtist : row.strAlbum);
  if (!id || !title) return null;
  const genre = [text(row.strGenre), text(row.strStyle)].find(Boolean) || '';
  const year = String((artist ? row.intFormedYear : row.intYearReleased) || '');
  return makeItem('audiodb', id, {
    title,
    creator: artist ? text(row.strCountry || row.strCountryCode) : text(row.strArtist),
    creatorAliases: artist ? [] : [text(row.strArtistStripped)].filter(Boolean),
    aliases: text(artist ? row.strArtistAlternate : row.strAlbumStripped).split(/[,，]/).map(text).filter(Boolean),
    brainzId: text(row.strMusicBrainzID),
    genre,
    date: /^\d{4}$/.test(year) ? year : '',
    image: safeUrl(artist ? row.strArtistThumb || row.strArtistWideThumb : row.strAlbumThumbHQ || row.strAlbumThumb),
    url: `https://www.theaudiodb.com/${artist ? 'artist' : 'album'}/${encodeURIComponent(id)}`,
    description: text(artist ? row.strBiographyCN || row.strBiographyEN : row.strDescriptionCN || row.strDescription).slice(0, 750),
  });
}

function audiusImage(art) {
  const main = safeUrl(art?.['1000x1000'] || art?.['480x480']);
  if (!main) return '';
  // A content path identifies the same artwork across Audius's declared replicas.
  const url = new URL(main);
  if (url.hostname.endsWith('.theblueprint.xyz') && url.pathname.startsWith('/content/')) {
    const replica = art.mirrors?.map(safeUrl).find((address) => address && !new URL(address).hostname.endsWith('.theblueprint.xyz'));
    if (replica) return new URL(url.pathname, replica).href;
  }
  return main;
}

function audiusItem(row, artist) {
  const title = text(artist ? row.name : row.playlist_name);
  if (!title || !row.id || (artist ? !row.handle : !row.is_album)) return null;
  const path = artist ? `/${encodeURIComponent(row.handle)}` : text(row.permalink);
  return makeItem('audius', row.id, {
    title,
    aliases: artist ? [row.handle] : [],
    creator: text(artist ? row.location : row.user?.name),
    genre: text(row.genre),
    image: audiusImage(artist ? row.profile_picture : row.artwork),
    url: path.startsWith('/') && !path.startsWith('//') ? `https://audius.co${path}` : '',
    description: text(artist ? row.bio : row.description).slice(0, 750),
    verified: Boolean(artist ? row.is_verified : row.user?.is_verified),
  });
}

function storefront(query) {
  if (/[\u3040-\u30ff]/u.test(query)) return 'JP';
  if (/\p{Script=Han}/u.test(query)) return 'TW';
  return 'US';
}

async function appleSearch(artist, query, { signal, timeout, limit = 12 } = {}) {
  const data = await json(endpoint('https://itunes.apple.com/search', {
    term: query, country: storefront(query), media: 'music', entity: artist ? 'musicArtist' : 'album', limit,
  }), timeout, signal);
  return (data.results || []).map((result) => appleItem(result, artist)).filter(Boolean);
}

async function brainzSearch(artist, query) {
  const entity = artist ? 'artist' : 'release-group';
  const escaped = query.replace(/[+\-&|!(){}\[\]^"~*?:\\/]/g, '\\$&');
  const data = await musicBrainz(endpoint(`https://musicbrainz.org/ws/2/${entity}`, { fmt: 'json', query: escaped, limit: 12 }));
  return (data[artist ? 'artists' : 'release-groups'] || []).map((result) => brainzItem(result, entity)).filter(Boolean);
}

async function audioDb(path, params, artist) {
  const data = await json(endpoint(audioDbApi + path, params), 4_500);
  return (data[artist ? 'artists' : 'album'] || []).map((row) => audioDbItem(row, artist)).filter(Boolean);
}

async function appleArtistAlias(id) {
  if (!/^\d+$/.test(id || '')) return '';
  try {
    const locale = await json(endpoint('https://itunes.apple.com/lookup', {
      id, country: 'JP', entity: 'album', limit: 4,
    }), 3_500);
    const collections = (locale.results || []).filter((row) => row.wrapperType === 'collection' && String(row.artistId) === id);
    return collections.map((entry) => text(entry.artistName))
      .find((name) => /\p{Script=Latin}/u.test(name) && !/[\p{Script=Han},，]/u.test(name)) || '';
  } catch {
    return '';
  }
}

async function audioDbSearch(artist, query, discover) {
  const name = normalized(query);
  const exact = (item) => relevance(item, name) === 60;
  const han = /\p{Script=Han}/u.test(query);
  if (artist) {
    const found = await audioDb('search.php', { s: query }, true);
    if (found.length) return found;
    const brainz = await discover('musicbrainz').catch(() => []);
    const candidate = brainz.find(exact);
    if (candidate) {
      const byId = await audioDb('artist-mb.php', { i: candidate.externalId }, true);
      if (byId.length) return byId;
    }
    if (!han) return [];
    const apple = await discover('apple').catch(() => []);
    const primary = apple.find((item) => item.genre && exact(item)) || apple.find((item) => item.genre);
    const displayName = await appleArtistAlias(primary?.appleArtistId);
    if (!displayName) return [];
    return (await audioDb('search.php', { s: displayName }, true)).filter(exact);
  }
  const named = query.match(/^(.+?)\s+[–—|:：-]\s+(.+)$/u);
  if (named) return audioDb('searchalbum.php', { s: named[1], a: named[2] }, false);

  const matches = await Promise.allSettled(['musicbrainz', 'apple'].map(discover));
  const [brainz, apple] = matches.map((match) => match.status === 'fulfilled' ? match.value : []);
  const fromBrainz = brainz.find(exact);
  const fromApple = apple.find(exact);
  let failure;
  for (const item of [fromBrainz, fromApple]) {
    if (!item) continue;
    try {
      const found = item.source === labels.musicbrainz
        ? await audioDb('album-mb.php', { i: item.externalId }, false)
        : await audioDb('searchalbum.php', { s: item.creator, a: item.title }, false);
      if (found.length) return found;
    } catch (error) {
      failure = error;
    }
  }
  if (fromApple && /\p{Script=Han}/u.test(fromApple.creator)) {
    const displayName = await appleArtistAlias(fromApple.appleArtistId);
    if (displayName) {
      const localized = await audioDb('searchalbum.php', { s: displayName, a: fromApple.title }, false);
      if (localized.length) return localized.map((item) => ({
        ...item, creatorAliases: [...item.creatorAliases, fromApple.creator],
      }));
    }
  }
  if (failure) throw failure;
  return audioDb('searchalbum.php', { s: query }, false);
}

async function audiusSearch(artist, query, { signal, timeout = 4_500 } = {}) {
  const data = await json(endpoint(audiusApi + (artist ? 'users/search' : 'search/full'), { query, limit: 10 }), timeout, signal);
  const rows = artist ? data.data : data.data?.albums;
  return (rows || []).map((row) => audiusItem(row, artist)).filter(Boolean);
}

async function audiusGenre(item, artist) {
  if (item.genre) return;
  try {
    const path = `${artist ? 'users' : 'playlists'}/${encodeURIComponent(item.externalId)}/tracks`;
    const data = await json(endpoint(audiusApi + path, { limit: 4 }), 2_500);
    item.genre = [...new Set((data.data || []).map((row) => text(row.genre)).filter(Boolean))].slice(0, 2).join(' / ');
    if (item.genre) item.genreSource = labels.audius;
  } catch {
    // A search result remains usable when a track's genre is unavailable.
  }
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
    ['theaudiodb.com', 'audiodb'], ['audius.co', 'audius'],
  ]).get(host);
  if (!supported.includes(source)) {
    return { results: [], sourceUrl: url.href, warning: source
      ? `${labels[source]} 的详情需在原站查看。可以改用名称跨库搜索，也可以手动录入。`
      : '可粘贴支持的音乐详情链接，也可以用名称查询。' };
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
    } else if (source === 'musicbrainz') {
      const route = url.pathname.match(/^\/(artist|release|release-group)\/([a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12})\/?$/i);
      if (!route || (route[1].toLowerCase() === 'artist') !== artist) {
        return { results: [], sourceUrl: url.href, warning: `请粘贴 MusicBrainz 的${kind}详情链接。` };
      }
      const entity = route[1].toLowerCase();
      const data = await musicBrainz(endpoint(`https://musicbrainz.org/ws/2/${entity}/${route[2]}`, {
        fmt: 'json', inc: artist ? 'aliases+genres' : 'artist-credits+genres',
      }));
      item = brainzItem(data, entity);
    } else if (source === 'audiodb') {
      const route = url.pathname.match(/^\/(artist|album)\/(\d+)(?:-[^/]+)?\/?$/i);
      if (!route || (route[1].toLowerCase() === 'artist') !== artist) {
        return { results: [], sourceUrl: url.href, warning: `请粘贴 TheAudioDB 的${kind}详情链接。` };
      }
      [item] = await audioDb(artist ? 'artist.php' : 'album.php', { [artist ? 'i' : 'm']: route[2] }, artist);
    } else {
      const path = url.pathname.replace(/\/$/, '');
      const matches = artist ? /^\/[\w.-]+$/.test(path) : /^\/[\w.-]+\/album\/[^/]+$/.test(path);
      if (!matches) return { results: [], sourceUrl: url.href, warning: `请粘贴 Audius 的${kind}详情链接。` };
      const response = await json(endpoint(audiusApi + 'resolve', { url: `https://audius.co${path}` }), 4_500);
      const rows = Array.isArray(response.data) ? response.data : [response.data];
      item = rows.filter(Boolean).map((row) => audiusItem(row, artist)).find(Boolean);
      if (item) await audiusGenre(item, artist);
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

function exactAlbum(choices, item, accept, artistId = '') {
  const artist = normalized(item.creator);
  const title = normalized(item.title);
  const year = text(item.date).match(/^\d{4}/)?.[0];
  const weight = (choice) => Number(Boolean(year && choice.date.startsWith(year)));
  return choices.filter((choice) => choice.image && accept(choice.image) && itemNames(choice).includes(title)
    && (artistId ? choice.appleArtistId === artistId : creditNames(choice).includes(artist)))
    .sort((left, right) => weight(right) - weight(left))
    .slice(0, 2);
}

async function firstArtwork(tasks) {
  return Promise.any(tasks.map(async (task) => {
    const results = await task;
    if (!results.length) throw new Error('No exact artwork match');
    return results;
  })).catch(() => []);
}

async function appleArtistAlbums(item, signal, accept) {
  const artists = await appleSearch(true, item.creator, { signal, timeout: 2_200 });
  const names = artists.filter((entry) => itemNames(entry).includes(normalized(item.creator)));
  const spelling = (value) => value.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, '');
  const original = spelling(item.creator);
  names.sort((left, right) => Number(spelling(right.title) === original) - Number(spelling(left.title) === original));
  const ids = [...new Set(names.map((entry) => entry.appleArtistId))].slice(0, 3);
  if (!ids.length) return [];
  const data = await json(endpoint('https://itunes.apple.com/lookup', {
    id: ids.join(','), country: storefront(`${item.creator} ${item.title}`), entity: 'album', limit: 120,
  }), 2_400, signal);
  const albums = (data.results || []).map((entry) => appleItem(entry, false)).filter(Boolean);
  const matches = ids.map((id) => exactAlbum(albums, item, accept, id)).filter((entries) => entries.length);
  if (matches.length === 1) return matches[0];
  const year = text(item.date).match(/^\d{4}/)?.[0];
  const contemporary = matches.map((entries) => entries.filter((entry) => year && entry.date.startsWith(year)))
    .filter((entries) => entries.length);
  return contemporary.length === 1 ? contemporary[0] : [];
}

async function appleAlbumArtwork(item, signal, accept) {
  const search = appleSearch(false, `${item.creator} ${item.title}`, { signal, timeout: 2_200, limit: 18 })
    .then((results) => exactAlbum(results, item, accept));
  if (normalized(item.title).length <= 4) return firstArtwork([search, appleArtistAlbums(item, signal, accept)]);
  const exact = await search.catch(() => []);
  return exact.length ? exact : appleArtistAlbums(item, signal, accept);
}

async function brainzAlbumArtwork(item, signal, accept) {
  const quoted = (value) => `"${value.replace(/["\\]/g, '\\$&')}"`;
  const query = `releasegroup:${quoted(item.title)} AND artist:${quoted(item.creator)}`;
  const data = await musicBrainz(endpoint('https://musicbrainz.org/ws/2/release-group', { fmt: 'json', query, limit: 8 }), signal);
  return exactAlbum((data['release-groups'] || []).map((entry) => brainzItem(entry, 'release-group')).filter(Boolean), item, accept);
}

async function wikiArtistArtwork(title, signal) {
  const country = storefront(title);
  const lang = country === 'JP' ? 'ja' : country === 'TW' ? 'zh' : 'en';
  const data = await json(endpoint(`https://${lang}.wikipedia.org/w/api.php`, {
    action: 'query', titles: title, redirects: 1, format: 'json', formatversion: 2, origin: '*',
    prop: 'pageimages|description|pageprops', piprop: 'thumbnail', pithumbsize: 600, pilicense: 'free',
  }), 2_800, signal);
  const query = data.query;
  const page = query?.pages?.length === 1 ? query.pages[0] : null;
  const music = /music|singer|songwriter|composer|band|rapper|disc jockey|\bDJ\b|歌手|音樂|音乐|音楽|樂隊|乐队|樂團|乐团|作曲|バンド|ミュージシャン/iu;
  if (!page || page.missing || Object.hasOwn(page.pageprops || {}, 'disambiguation') || !music.test(page.description || '')) return [];
  const sameName = normalized(page.title) === normalized(title) || query.redirects?.some((redirect) =>
    normalized(redirect.from) === normalized(title) && normalized(redirect.to) === normalized(page.title));
  const image = safeUrl(page.thumbnail?.source);
  if (!sameName || !image || new URL(image).hostname !== 'upload.wikimedia.org') return [];
  return [{ image }];
}

export async function findCatalogArtwork({ type, title, creator, date, signal, accept = () => true }) {
  const identity = { title: text(title).slice(0, 240), creator: text(creator).slice(0, 160), date: text(date) };
  if (!normalized(identity.title) || signal?.aborted) return [];
  if (type === 'artist') {
    const verified = audiusSearch(true, identity.title, { signal, timeout: 2_600 }).then((entries) => {
      const matches = entries.filter((entry) => entry.verified && itemNames(entry).includes(normalized(identity.title)));
      return new Set(matches.map((entry) => entry.externalId)).size === 1 ? matches.filter((entry) => entry.image) : [];
    });
    const sources = await Promise.allSettled([verified, wikiArtistArtwork(identity.title, signal)]);
    return sources.flatMap((result) => result.status === 'fulfilled' ? result.value.map((item) => item.image).filter(accept) : []);
  }
  if (!normalized(identity.creator)) return [];
  const apple = await appleAlbumArtwork(identity, signal, accept).catch(() => []);
  if (apple.length) return apple.map((item) => item.image);
  const archives = await brainzAlbumArtwork(identity, signal, accept).catch(() => []);
  return archives.map((item) => item.image);
}

function sameItem(left, right, artist) {
  if (left.verified === false || right.verified === false) return false;
  if (left.brainzId && left.brainzId === right.brainzId) return true;
  if (!itemNames(left).some((name) => itemNames(right).includes(name))) return false;
  if (artist) return true;
  if (!creditNames(left).some((name) => creditNames(right).includes(name))) return false;
  return !left.date || !right.date || left.date.slice(0, 4) === right.date.slice(0, 4);
}

function relevance(item, query) {
  const names = itemNames(item);
  const credits = creditNames(item);
  if (names.includes(query) || credits.some((credit) => names.some((name) => [name + credit, credit + name].includes(query)))) return 60;
  if (credits.includes(query) || names.some((name) => name.includes(query))) return 35;
  return 0;
}

function merge(item, other) {
  item.aliases = [...new Set([...(item.aliases || []), other.title, ...(other.aliases || [])])];
  item.creatorAliases = [...new Set([...(item.creatorAliases || []), other.creator, ...(other.creatorAliases || [])])];
  if (other.url && !item.relatedSources?.some(({ source }) => source === other.source)) {
    item.relatedSources = [...(item.relatedSources || []), { source: other.source, url: other.url }];
  }
  for (const field of ['creator', 'description', 'date', 'genre', 'image']) {
    if (!item[field] && other[field]) {
      item[field] = other[field];
      if (other[`${field}Source`]) item[`${field}Source`] = other[`${field}Source`];
    }
  }
  if (item.imageSource === labels.musicbrainz && [labels.apple, labels.audiodb].includes(other.imageSource)) {
    item.image = other.image;
    item.imageSource = other.imageSource;
  }
}

async function present(items, artist) {
  if (artist && items.length) {
    portraitIndex ??= json(new URL('./data/artists.json', import.meta.url)).catch(() => []);
    const portraits = await portraitIndex;
    for (const item of items) {
      if (item.image || item.verified === false) continue;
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
  return items.map(({ aliases, creatorAliases, brainzId, appleArtistId, verified, ...item }) => item);
}

function interleave(buckets, providerCount) {
  const results = [];
  const positions = new Map();
  for (const entry of buckets) {
    const key = `${entry.score}:${entry.providerIndex}`;
    const position = positions.get(key) || 0;
    positions.set(key, position + 1);
    results.push({ ...entry, position: position * providerCount + entry.providerIndex });
  }
  return results.sort((left, right) => right.score - left.score || left.position - right.position);
}

async function search(artist, query, source) {
  const link = parseLink(query);
  if (link) return lookupLink(artist, link);
  const fallback = source !== 'all' && !supported.includes(source);
  const order = fallback || source === 'all' ? supported : [source];
  const providers = { apple: appleSearch, musicbrainz: brainzSearch, audiodb: audioDbSearch, audius: audiusSearch };
  const pending = new Map();
  function request(provider) {
    if (!pending.has(provider)) pending.set(provider, providers[provider](artist, query, request));
    return pending.get(provider);
  }
  const responses = await Promise.allSettled(order.map(request));
  const searchTerm = normalized(query);
  const candidates = responses.flatMap((response, providerIndex) => response.status === 'fulfilled'
    ? response.value
      .filter((item) => source === 'audius' || item.verified !== false)
      .map((item) => ({ item, score: relevance(item, searchTerm), providerIndex }))
    : []);
  const ranked = interleave(candidates, order.length);
  const items = [];
  for (const { item } of ranked) {
    const duplicate = items.find((entry) => entry.source === item.source && entry.externalId === item.externalId);
    if (duplicate) continue;
    const canonical = items.find((entry) => entry.source !== item.source && sameItem(item, entry, artist));
    if (canonical) merge(canonical, item);
    else items.push(item);
  }
  const top = items.slice(0, 15);
  if (source === 'audius' && top.length) await audiusGenre(top[0], artist);
  const results = await present(top, artist);
  if (fallback) {
    const found = [...new Set(results.map((item) => item.source))].join('、');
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

import { localServer } from './runtime.js';
import { foldHan } from './han-search.js';
import { searchKugou } from './music-kugou.js';
import { artistProfiles, knownArtistProfile, profileMatch, profilePortrait } from './artist-catalog.js?v=3';
import { artistPagePortrait, bandcampProfileUrl, canDrawPortrait } from './artist-portrait-sources.js?v=1';
import {
  creditNames, exactMusicMatch, itemNames, matchesMusicTrack, musicKey as normalized, musicSearchSyntax,
  parseMusicQuery, scoreMusicItem,
} from './music-match.js';

const labels = {
  apple: 'Apple Music',
  musicbrainz: 'MusicBrainz',
  kugou: '酷狗音乐',
  audiodb: 'TheAudioDB',
  audius: 'Audius',
  wikidata: 'Wikidata',
  official: '音乐人官网',
  lrclib: 'LRCLIB',
  netease: '网易云音乐',
  qq: 'QQ 音乐',
  rym: 'Rate Your Music',
};
const catalogs = ['apple', 'musicbrainz', 'kugou', 'audiodb', 'audius'];
const linkCatalogs = ['apple', 'musicbrainz', 'audiodb', 'audius'];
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

async function json(url, timeout = 7_000, signal, headers) {
  const timer = AbortSignal.timeout(timeout);
  const response = await fetch(url, { credentials: 'omit', headers, signal: signal ? AbortSignal.any([timer, signal]) : timer });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

export async function musicBrainz(url, signal) {
  signal?.throwIfAborted();
  const now = Date.now();
  const delay = Math.max(0, nextMusicBrainzRequest - now);
  if (delay > 3_000) throw new Error('MusicBrainz rate limit');
  nextMusicBrainzRequest = now + delay + 1_100;
  if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
  return json(url, 7_000, signal);
}

function sourceLink(source, artist, query) {
  if (source === 'apple') return endpoint('https://music.apple.com/search', { term: query });
  if (source === 'kugou') return `https://www.kugou.com/yy/html/search.html#searchType=${artist ? 'author' : 'album'}&searchKeyWord=${encodeURIComponent(query)}`;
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

function appleItem(row, artist, track = false) {
  const title = text(artist ? row.artistName : row.collectionName);
  const id = artist ? row.artistId : row.collectionId;
  if (!id || !title || row.wrapperType !== (artist ? 'artist' : track ? 'track' : 'collection')) return null;
  const image = safeUrl(row.artworkUrl100 || row.artworkUrl60)
    .replace(/\/\d+x\d+[^/]*\.(jpg|png|webp)(?=$|\?)/i, '/1200x1200bb.$1');
  return makeItem('apple', id, {
    title,
    appleArtistId: String(row.artistId || ''),
    creator: artist ? '' : text(row.artistName),
    genre: text(row.primaryGenreName),
    date: artist || track ? '' : text(row.releaseDate).slice(0, 10),
    releaseType: /\s-\s(?:single|單曲|单曲)$/i.test(title) || row.trackCount === 1 ? 'Single' : /\s-\sEP$/i.test(title) ? 'EP' : '',
    aliases: !artist && /\s-\s(?:EP|Single|單曲|单曲)$/i.test(title) ? [title.replace(/\s-\s(?:EP|Single|單曲|单曲)$/i, '')] : [],
    matchedTracks: track && row.trackName ? [row.trackName] : [],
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
    releaseType: text(row['primary-type']),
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
  return appleStoreSearch(artist, query, storefront(query), { signal, timeout, limit });
}

async function appleStoreSearch(artist, query, country, { signal, timeout, limit = 16, track = false } = {}) {
  const data = await json(endpoint('https://itunes.apple.com/search', {
    term: query, country, media: 'music', entity: artist ? 'musicArtist' : track ? 'song' : 'album', limit,
  }), timeout, signal);
  return (data.results || []).map((result) => appleItem(result, artist, track)).filter(Boolean);
}

async function searchAppleCatalog(artist, query) {
  const home = storefront(query.plain);
  const first = await appleStoreSearch(artist, query.plain, home, { timeout: 3_200 });
  if (first.some((item) => scoreMusicItem(item, query, artist) >= exactMusicMatch)) return first;
  const other = { TW: artist ? 'JP' : 'CN', JP: 'US', US: 'GB' }[home];
  const extra = await appleStoreSearch(artist, query.plain, other, { timeout: 1_800 }).catch(() => []);
  const direct = [...first, ...extra];
  if (!artist || knownArtistProfile({ title: query.plain })?.appleIds?.length
    || direct.some((item) => scoreMusicItem(item, query, true) >= exactMusicMatch)) return direct;
  const region = home === 'TW' ? other : home;
  const albums = await appleStoreSearch(false, query.plain, region, { timeout: 1_900 }).catch(() => []);
  const artists = new Map();
  for (const album of albums) {
    const id = album.appleArtistId;
    if (!id || !creditNames(album).includes(query.key) || artists.has(id)) continue;
    artists.set(id, makeItem('apple', id, {
      title: album.creator, appleArtistId: id, genre: album.genre,
      url: `https://music.apple.com/${region.toLowerCase()}/artist/${id}`,
    }));
  }
  return [...direct, ...artists.values()];
}

async function searchAppleTracks(query) {
  const country = storefront(query.plain);
  const tracks = await appleStoreSearch(false, query.plain, country, { timeout: 3_800, track: true });
  const matches = tracks.filter((item) => matchesMusicTrack(item.matchedTracks[0], item.creator, query));
  if (!matches.length) return [];
  const ids = [...new Set(matches.map((item) => item.externalId))].slice(0, 6);
  const details = await json(endpoint('https://itunes.apple.com/lookup', {
    id: ids.join(','), country, entity: 'album',
  }), 2_200).catch(() => ({}));
  const albums = (details.results || []).map((row) => appleItem(row, false)).filter(Boolean);
  for (const item of matches) {
    const album = albums.find((release) => release.externalId === item.externalId);
    if (album) merge(item, album);
  }
  return matches;
}

async function brainzSearch(artist, query) {
  const entity = artist ? 'artist' : 'release-group';
  const term = musicSearchSyntax(query, artist ? 'artist' : 'releasegroup', artist);
  const data = await musicBrainz(endpoint(`https://musicbrainz.org/ws/2/${entity}`, { fmt: 'json', query: term, limit: 18 }));
  return (data[artist ? 'artists' : 'release-groups'] || []).map((result) => brainzItem(result, entity)).filter(Boolean);
}

async function brainzSpelling(artist, query) {
  if (query.pair.length || !query.tokens.length || !query.tokens.every((token) => /^[a-z0-9]+$/.test(token))
    || !query.tokens.some((token) => token.length >= 5)) return [];
  const entity = artist ? 'artist' : 'release-group';
  const terms = query.tokens.map((token) => token.length >= 3 ? `${token}~1` : token).join(' AND ');
  const data = await musicBrainz(endpoint(`https://musicbrainz.org/ws/2/${entity}`, {
    fmt: 'json', query: `${artist ? 'artist' : 'releasegroup'}:(${terms})`, limit: 10,
  }));
  return (data[artist ? 'artists' : 'release-groups'] || []).map((row) => brainzItem(row, entity)).filter(Boolean);
}

async function brainzTracks(query) {
  const data = await musicBrainz(endpoint('https://musicbrainz.org/ws/2/recording', {
    fmt: 'json', query: musicSearchSyntax(query, 'recording'), limit: 12,
  }));
  return (data.recordings || []).flatMap((recording) => {
    const credits = recording['artist-credit'] || [];
    const artist = credits.map((credit) => `${credit.name || credit.artist?.name || ''}${credit.joinphrase || ''}`).join('');
    if (!matchesMusicTrack(recording.title, artist, query, credits.flatMap((credit) => [credit.name, credit.artist?.name]))) return [];
    const original = (recording.releases || []).filter((release) => release.status === 'Official'
      && !(release['release-group']?.['secondary-types'] || []).includes('Compilation'));
    const albums = original.filter((release) => release['release-group']?.['primary-type'] === 'Album');
    const releases = (albums.length ? albums : original).sort((left, right) => (left.date || '9999').localeCompare(right.date || '9999'));
    const groups = new Set();
    return releases.flatMap((release) => {
      const group = release['release-group'];
      const id = group?.id || release.id;
      if (groups.has(id) || groups.size >= 2) return [];
      groups.add(id);
      const item = brainzItem({
        ...release, ...group, title: group?.title || release.title, 'artist-credit': release['artist-credit'] || credits,
      }, group?.id ? 'release-group' : 'release');
      return item ? [{ ...item, matchedTracks: [recording.title] }] : [];
    });
  });
}

function kugouImage(value) {
  return safeUrl(text(value).replace('{size}', '800').replace(/\/(?:120|150|240)\//, '/800/'));
}

function kugouAlbum(row, track = false) {
  const id = String(track ? row.AlbumID : row.albumid);
  const title = text(track ? row.AlbumName : row.albumname);
  if (!title || !/^\d+$/.test(id) || id === '0') return null;
  const creator = text(track ? row.SingerName : row.singer);
  const date = text(row.publish_time).match(/^(?!0000)\d{4}-\d{2}-\d{2}/)?.[0] || '';
  return makeItem('kugou', id, {
    title, creator, date,
    releaseType: row.songcount === 1 ? 'Single' : '',
    image: kugouImage(track ? row.AlbumImage || row.Image : row.img),
    description: track ? '' : text(row.intro).slice(0, 750),
    url: `https://www.kugou.com/album/${id}.html`,
    matchedTracks: track ? [text(row.SongName)] : [],
  });
}

async function kugouSearch(artist, query) {
  const rows = await searchKugou(artist ? 'artist' : 'album', foldHan(query.plain));
  if (!artist) return rows.map((row) => kugouAlbum(row)).filter(Boolean);
  const verifiedNames = new Set(rows.filter((row) => row.IsReal === 1).map((row) => normalized(row.AuthorName)));
  return rows.flatMap((row) => {
    const title = text(row.AuthorName);
    if (!title || !/^\d+$/.test(String(row.AuthorId))) return [];
    if (row.IsReal !== 1 && verifiedNames.has(normalized(title))) return [];
    return [makeItem('kugou', row.AuthorId, {
      title,
      verified: row.IsReal === 1 ? true : undefined,
      image: kugouImage(row.Avatar),
      url: `https://www.kugou.com/singer/info/${row.AuthorId}/`,
    })];
  });
}

async function kugouTracks(query) {
  const rows = await searchKugou('track', foldHan(query.plain));
  return rows.filter((row) => matchesMusicTrack(row.SongName, row.SingerName, query))
    .map((row) => kugouAlbum(row, true)).filter(Boolean);
}

async function lrclibTracks(query) {
  const rows = await json(endpoint('https://lrclib.net/api/v2/search', { q: query.plain }), 2_800, undefined, {
    'Lrclib-Client': 'Echo Archive (https://poesisq.github.io/echo-archive/)',
  });
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row) => {
    const title = text(row.albumName);
    const creator = text(row.artistName);
    const track = text(row.trackName);
    if (!row.id || !title || !creator || normalized(title) === normalized(track) || !matchesMusicTrack(track, creator, query)) return [];
    return [makeItem('lrclib', row.id, { title, creator, matchedTracks: [track] })];
  });
}

async function localNetEase(artist, query) {
  const address = new URL(`/api/search/${artist ? 'artists' : 'albums'}`, import.meta.url);
  const key = query.parts.length ? query.parts.join(' - ') : query.plain;
  address.search = new URLSearchParams({ q: query.song ? `歌名：${key}` : key, source: 'netease' });
  const response = await json(address, 3_500);
  if (!response.results?.length && response.warning) throw new Error(response.warning);
  return (response.results || []).map(({ matchedTrack, ...item }) =>
    matchedTrack ? { ...item, matchedTracks: [matchedTrack] } : item);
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
  const exact = (item) => scoreMusicItem(item, query, artist) >= exactMusicMatch;
  const han = /\p{Script=Han}/u.test(query.plain);
  if (artist) {
    const found = await audioDb('search.php', { s: query.plain }, true);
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
  if (query.parts.length) {
    const [first, second] = query.parts;
    const explicit = await Promise.allSettled([
      audioDb('searchalbum.php', { s: first, a: second }, false),
      audioDb('searchalbum.php', { s: second, a: first }, false),
    ]);
    return explicit.flatMap((response) => response.status === 'fulfilled' ? response.value : []);
  }
  return audioDb('searchalbum.php', { s: query.plain }, false);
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
  const rym = artist ? url.pathname.match(/^\/artist\/([^/]+)\/?$/)
    : url.pathname.match(/^\/release\/(?:album|ep|single|mixtape)\/([^/]+)\/([^/]+)\/?$/);
  if (source === 'rym' && rym) {
    try {
      const fromSlug = (slug) => decodeURIComponent(slug).replace(/-/g, ' ').trim();
      const parsed = parseMusicQuery(rym.slice(1).map(fromSlug).join(' - '), artist);
      const result = await catalogSearch(artist, parsed, 'all');
      return { ...result, sourceUrl: url.href, warning: result.results.length
        ? '已用 RYM 链接里的名称匹配，结果标有实际资料来源。'
        : result.warning || '没有匹配到这个 RYM 条目，可以改用其他名称搜索。' };
    } catch {
      return { results: [], sourceUrl: url.href, warning: '无法识别这条 RYM 链接。' };
    }
  }
  if (!linkCatalogs.includes(source)) {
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
    if (artist) {
      const profile = knownArtistProfile(item) || (await artistProfiles(item.title)).find((entry) => profileMatch(entry, item));
      item = withArtistProfile(item, profile);
    }
    return { results: await present([item], artist) };
  } catch {
    return { results: [], sourceUrl: url.href, warning: `${labels[source]} 暂时无法读取此链接。可以用名称查询或手动录入。` };
  }
}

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

function exactArtistPortrait(choices, identity) {
  const names = itemNames(identity);
  const matches = choices.filter((item) => itemNames(item).some((name) => names.includes(name)));
  const withImage = matches.filter((item) => item.image);
  if (matches.length === 1) return withImage;
  const verified = matches.filter((item) => item.verified);
  return verified.length === 1 && verified[0].image ? verified : [];
}

const artistMbid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

function brainzLinkId(value) {
  const address = safeUrl(value);
  if (!address) return '';
  const url = new URL(address);
  if (url.hostname !== 'musicbrainz.org') return '';
  const match = url.pathname.match(/^\/artist\/([^/]+)\/?$/);
  return artistMbid.test(match?.[1]) ? match[1] : '';
}

async function artistProfileLinks(item, profile, names, signal) {
  const links = [item.url, ...(item.relatedSources || []).map((entry) => entry?.url)];
  let id = [item.brainzId, item.source === labels.musicbrainz ? item.externalId : '', ...links.map(brainzLinkId), ...(profile?.brainzIds || [])]
    .find((value) => value && artistMbid.test(value));
  if (!id && !signal?.aborted) {
    const exact = new Set(names.map(normalized).filter(Boolean));
    const artists = await brainzSearch(true, parseMusicQuery(profile?.title || item.title, true)).catch(() => []);
    const matches = artists.filter((artist) => itemNames(artist).some((name) => exact.has(name)));
    if (matches.length === 1) id = matches[0].brainzId;
  }
  if (!id || signal?.aborted) return [];

  const data = await musicBrainz(endpoint(`https://musicbrainz.org/ws/2/artist/${id}`, { fmt: 'json', inc: 'url-rels' }), signal);
  if (data.id !== id) return [];
  return (data.relations || []).flatMap((entry) => ['bandcamp', 'official homepage'].includes(entry.type) && entry.url?.resource
    ? [{ type: entry.type, url: entry.url.resource }] : []);
}

async function linkedArtistPortrait(item, profile, signal, accept = () => true) {
  const names = [item.title, item.subtitle, profile?.title, profile?.subtitle, ...(profile?.aliases || [])].filter(Boolean);
  const addresses = [item.url, ...(item.relatedSources || []).map((entry) => entry?.url)];
  const bandcamp = addresses.map(bandcampProfileUrl).filter(Boolean).map((url) => ({ type: 'bandcamp', url }));
  const known = [...bandcamp, ...(profile?.links || [])];
  if (profile?.reference) known.push({ type: 'official homepage', url: profile.reference });
  const visited = new Set();

  async function tryLinks(links) {
    const preference = links.slice().sort((first, second) => Number(second.type === 'bandcamp') - Number(first.type === 'bandcamp'));
    for (const link of preference) {
      if (signal?.aborted || visited.size >= 3) break;
      const address = link.type === 'bandcamp' ? bandcampProfileUrl(link.url) : safeUrl(link.url);
      if (!address || visited.has(address)) continue;
      visited.add(address);
      const portrait = await artistPagePortrait({ ...link, url: address }, names, signal).catch(() => null);
      if (portrait && accept(portrait.image)) return [portrait];
    }
    return [];
  }

  const preferred = await tryLinks(known);
  if (preferred.length || signal?.aborted || visited.size >= 3) return preferred;
  const verified = await artistProfileLinks(item, profile, names, signal).catch(() => []);
  return tryLinks(verified);
}

export async function findArtistPortraits(item, { signal, accept = () => true } = {}) {
  if (!normalized(item.title) || signal?.aborted) return [];
  const known = knownArtistProfile(item);
  const matching = known ? Promise.resolve([known])
    : artistProfiles(item.title).then((profiles) => profiles.filter((profile) => profileMatch(profile, item)));
  const catalogPhoto = matching.then(async (profiles) => {
    if (signal?.aborted || profiles.length !== 1) return [];
    const [profile] = profiles;
    const photo = await profilePortrait(profile);
    if (photo && accept(photo.image)) return [photo];
    const alternate = [profile.title, profile.subtitle].find((name) =>
      name && /\p{Script=Han}|[\u3040-\u30ff]/u.test(name) && normalized(name) !== normalized(known?.title || item.title));
    if (!alternate || signal?.aborted) return [];
    const results = await kugouSearch(true, parseMusicQuery(alternate, true));
    return exactArtistPortrait(results, { title: profile.title, aliases: [profile.subtitle, ...(profile.aliases || [])].filter(Boolean) });
  });
  if (known?.portrait && accept(known.portrait.image)) return [known.portrait];
  const timeout = AbortSignal.timeout(8_500);
  const deadline = signal ? AbortSignal.any([timeout, signal]) : timeout;
  const identity = { ...item, aliases: [item.subtitle, known?.title, known?.subtitle, ...(known?.aliases || [])].filter(Boolean) };
  const query = parseMusicQuery(known?.title || item.title, true);
  const queries = [
    catalogPhoto,
    audioDb('search.php', { s: known?.subtitle || item.title }, true).then((results) => exactArtistPortrait(results, identity)),
    kugouSearch(true, query).then((results) => exactArtistPortrait(results, identity)),
    audiusSearch(true, item.title, { signal, timeout: 2_600 }).then((results) =>
      exactArtistPortrait(results.filter((result) => result.verified), identity)),
  ];
  const settled = await Promise.allSettled(queries);
  const catalog = resultsOf(settled).filter(({ image }) => image && accept(image));
  const readable = await Promise.all(catalog.map(({ image }) => canDrawPortrait(image, deadline)));
  const portraits = catalog.filter((_, index) => readable[index]);
  if (portraits.length || deadline.aborted) return portraits;
  const profiles = await matching;
  return linkedArtistPortrait(item, profiles.length === 1 ? profiles[0] : undefined, deadline, accept);
}

export async function findCatalogArtwork({ type, item, title, creator, date, signal, accept = () => true }) {
  const identity = { title: text(title).slice(0, 240), creator: text(creator).slice(0, 160), date: text(date) };
  if (!normalized(identity.title) || signal?.aborted) return [];
  if (type === 'artist') {
    const portraits = await findArtistPortraits({ ...item, ...identity }, { signal, accept });
    return portraits.map(({ image }) => image);
  }
  if (!normalized(identity.creator)) return [];
  const apple = await appleAlbumArtwork(identity, signal, accept).catch(() => []);
  if (apple.length) return apple.map((item) => item.image);
  const archives = await brainzAlbumArtwork(identity, signal, accept).catch(() => []);
  return archives.map((item) => item.image);
}

function sameItem(left, right, artist) {
  if (left.source === right.source && left.externalId === right.externalId) return true;
  if (left.verified === false || right.verified === false) return false;
  if (artist && left.profile && right.profile) return left.profile.id === right.profile.id;
  if (left.brainzId && right.brainzId) return left.brainzId === right.brainzId;
  if (artist && left.appleArtistId && right.appleArtistId) return left.appleArtistId === right.appleArtistId;
  if (!itemNames(left).some((name) => itemNames(right).includes(name))) return false;
  if (artist) return left.source !== right.source && (!left.creator || !right.creator || normalized(left.creator) === normalized(right.creator));
  if (left.releaseType && right.releaseType && left.releaseType !== right.releaseType) return false;
  if (!creditNames(left).some((name) => creditNames(right).includes(name))) return false;
  const years = [left.date, right.date].map((date) => Number(date?.slice(0, 4)));
  if (!years.every(Boolean) || years[0] === years[1]) return true;
  // Catalogs may report the same edition's regional release a year apart.
  return left.source !== right.source && normalized(left.title) === normalized(right.title)
    && Math.abs(years[0] - years[1]) === 1;
}

function merge(item, other) {
  item.aliases = [...new Set([...(item.aliases || []), other.title, ...(other.aliases || [])])];
  item.creatorAliases = [...new Set([...(item.creatorAliases || []), other.creator, ...(other.creatorAliases || [])])];
  item.matchedTracks = [...new Set([...(item.matchedTracks || []), ...(other.matchedTracks || [])])];
  if (other.source !== item.source && other.url && !item.relatedSources?.some(({ source }) => source === other.source)) {
    item.relatedSources = [...(item.relatedSources || []), { source: other.source, url: other.url }];
  }
  for (const field of ['creator', 'subtitle', 'description', 'date', 'genre', 'image', 'releaseType']) {
    if (!item[field] && other[field]) {
      item[field] = other[field];
      if (other[`${field}Source`]) item[`${field}Source`] = other[`${field}Source`];
      if (field === 'image' && other.imageSourceUrl) item.imageSourceUrl = other.imageSourceUrl;
    }
  }
  if (item.imageSource === labels.musicbrainz && other.image && other.imageSource !== labels.musicbrainz) {
    item.image = other.image;
    item.imageSource = other.imageSource;
  }
}

function itemFromArtistProfile(profile, source) {
  const apple = profile.appleIds?.[0];
  const brainz = profile.brainzIds?.[0];
  const catalog = source === 'all' ? apple ? 'apple' : profile.reference ? 'official' : 'wikidata' : source;
  if ((catalog === 'apple' && !apple) || (catalog === 'musicbrainz' && !brainz)) return null;
  if (!['apple', 'musicbrainz', 'official', 'wikidata'].includes(catalog)) return null;
  const url = catalog === 'apple' ? `https://music.apple.com/${profile.storefront || storefront(profile.title).toLowerCase()}/artist/${apple}`
    : catalog === 'musicbrainz' ? `https://musicbrainz.org/artist/${brainz}`
      : profile.reference || `https://www.wikidata.org/wiki/${profile.id}`;
  const item = makeItem(catalog, catalog === 'apple' ? apple : catalog === 'musicbrainz' ? brainz : profile.id, {
    title: profile.title, creator: profile.creator || '', genre: profile.genre || '',
    subtitle: profile.subtitle, description: profile.description || '', url,
    appleArtistId: apple, brainzId: brainz, verified: true,
    relatedSources: profile.reference && profile.reference !== url ? [{ source: '音乐人资料', url: profile.reference }] : [],
  });
  return withArtistProfile(item, profile);
}

function withArtistProfile(item, profile) {
  if (!profile) return item;
  const names = [profile.title, profile.subtitle, ...(profile.aliases || [])].filter(Boolean);
  const subtitle = item.subtitle || [profile.subtitle, profile.title]
    .find((name) => name && normalized(name) !== normalized(item.title));
  return {
    ...item, profile, subtitle, aliases: [...new Set([...(item.aliases || []), ...names])],
    ...(!item.image && profile.portrait ? profile.portrait : {}),
  };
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
    await Promise.all(items.filter((item) => !item.image && item.profile?.file).slice(0, 3).map(async (item) => {
      const portrait = await profilePortrait(item.profile);
      if (portrait) Object.assign(item, portrait);
    }));
    const first = items[0];
    if (first?.profile && !first.image) {
      const [portrait] = await linkedArtistPortrait(first, first.profile, AbortSignal.timeout(3_800));
      if (portrait) Object.assign(first, portrait);
    }
  }
  return items.map(({ aliases, creatorAliases, brainzId, appleArtistId, verified, releaseType, matchedTracks, profile, ...item }) =>
    matchedTracks?.[0] ? { ...item, matchedTrack: matchedTracks[0] } : item);
}

function rankedMatches(items, query, artist, source) {
  return items.flatMap((item, position) => {
    if (source !== 'audius' && item.verified === false) return [];
    const match = scoreMusicItem(item, query, artist);
    if (match < (query.pair.length || query.song ? 80 : 42)) return [];
    const quality = (item.image ? 3 : 0) + (item.genre ? 2 : 0) + (item.date ? 2 : 0) + (item.verified ? 5 : 0);
    const single = item.matchedTracks?.length && item.releaseType === 'Single' ? 10 : 0;
    return [{ item, position, score: match + quality - single }];
  }).sort((left, right) => right.score - left.score || left.position - right.position);
}

function resultsOf(responses) {
  return responses.flatMap((response) => response.status === 'fulfilled' ? response.value : []);
}

async function quickAudioDb(artist, query, request) {
  // This source sometimes needs an ID from another catalog. Keep it from holding up the combined results.
  let timer;
  try {
    return await Promise.race([
      audioDbSearch(artist, query, request),
      new Promise((resolve) => { timer = setTimeout(resolve, 4_400, []); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function catalogSearch(artist, query, source) {
  if (!query.key) return { results: [] };
  const order = catalogs.includes(source) ? [source] : localServer ? [...catalogs, 'netease'] : catalogs;
  const providers = {
    apple: () => searchAppleCatalog(artist, query),
    musicbrainz: () => brainzSearch(artist, query),
    kugou: () => kugouSearch(artist, query),
    audiodb: () => source === 'all' ? quickAudioDb(artist, query, request) : audioDbSearch(artist, query, request),
    audius: () => audiusSearch(artist, query.plain),
    netease: () => localNetEase(artist, query),
  };
  const pending = new Map();
  function request(provider) {
    if (!pending.has(provider)) pending.set(provider, providers[provider]());
    return pending.get(provider);
  }
  const trackProviders = { apple: searchAppleTracks, musicbrainz: brainzTracks, kugou: kugouTracks };
  const trackOrder = artist ? [] : order.filter((provider) => trackProviders[provider]);
  const trackRequests = (selected) => Promise.allSettled(selected.map((provider) => trackProviders[provider](query)));
  const tracksFirst = query.song && trackOrder.length;
  const han = /\p{Script=Han}/u.test(query.plain);
  const earlyKugou = !tracksFirst && han && trackOrder.includes('kugou') ? trackRequests(['kugou']) : null;
  const earlyTracks = tracksFirst ? trackRequests(trackOrder) : null;
  const profileLookup = artist ? artistProfiles(query.plain) : Promise.resolve([]);
  const initial = tracksFirst ? order.filter((provider) => provider === 'netease') : order;
  const responses = await Promise.allSettled(initial.map(request));
  const direct = resultsOf(responses);
  const strongRelease = direct.some((item) => scoreMusicItem(item, query, artist) >= exactMusicMatch && item.releaseType !== 'Single');
  if (earlyTracks) {
    responses.push(...await earlyTracks);
  } else {
    if (!strongRelease) {
      const remaining = earlyKugou ? trackOrder.filter((provider) => provider !== 'kugou') : trackOrder;
      responses.push(...await trackRequests(remaining));
    }
    if (earlyKugou) responses.push(...await earlyKugou);
  }
  const profiles = await profileLookup;
  const artistItems = profiles.map((profile) => itemFromArtistProfile(profile, source)).filter(Boolean);
  const available = resultsOf(responses).map((item) => withArtistProfile(item,
    artist ? profiles.find((profile) => profileMatch(profile, item)) : undefined));
  let ranked = rankedMatches([...artistItems, ...available], query, artist, source);
  if (!ranked.length && !query.song && order.includes('musicbrainz')) {
    const suggested = await brainzSpelling(artist, query).catch(() => []);
    ranked = rankedMatches(suggested, query, artist, source);
  }
  if (!artist && source === 'all' && !ranked.some(({ item }) => item.matchedTracks?.length) && (query.song || !strongRelease)) {
    const fallback = await lrclibTracks(query).catch(() => []);
    ranked = rankedMatches([...ranked.map(({ item }) => item), ...fallback], query, artist, source);
  }
  const items = [];
  for (const { item } of ranked) {
    const canonical = items.find((entry) => sameItem(item, entry, artist));
    if (canonical) merge(canonical, item);
    else items.push(item);
  }
  const top = items.slice(0, 15);
  const recovered = top[0];
  if (recovered?.source === labels.kugou && recovered.matchedTracks?.length && !recovered.date) {
    const rows = await searchKugou('album', `${recovered.creator} ${recovered.title}`).catch(() => []);
    const row = rows.find((entry) => String(entry.albumid) === recovered.externalId);
    const album = row && kugouAlbum(row);
    if (album) merge(recovered, album);
  }
  if (source === 'audius' && top.length) await audiusGenre(top[0], artist);
  const results = await present(top, artist);
  if (!results.length && responses.length && responses.every((response) => response.status === 'rejected')) {
    const label = source === 'all' ? '音乐资料来源' : labels[source];
    return { results, warning: `${label} 暂时无法连接，可以重试或手动录入。`, sourceUrl: source === 'all' ? '' : sourceLink(source, artist, query.plain) };
  }
  return { results };
}

async function search(artist, query, source) {
  const link = parseLink(query);
  if (link) return lookupLink(artist, link);
  return catalogSearch(artist, parseMusicQuery(query, artist), source);
}

export async function searchMusicBrowser({ type = 'album', query = '', source = 'all' } = {}) {
  const input = text(query).slice(0, 260);
  if (!input) return { results: [] };
  const artist = type === 'artist';
  const catalog = catalogs.includes(source) ? source : 'all';
  const key = JSON.stringify([artist, input, catalog]);
  const cached = cache.get(key);
  if (cached?.until > Date.now()) return cached.promise;
  const promise = search(artist, input, catalog);
  cache.set(key, { promise, until: Date.now() + 5 * 60_000 });
  if (cache.size > 64) cache.delete(cache.keys().next().value);
  try {
    const result = await promise;
    if (!result.results.length) cache.delete(key);
    return result;
  } catch {
    cache.delete(key);
    return { results: [], warning: '音乐资料暂时无法读取。可以重新检索或手动录入。' };
  }
}

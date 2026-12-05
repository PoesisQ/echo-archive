const uuid = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const musicBrainzPath = new RegExp(`^/(artist|release|release-group)/(${uuid})/?$`, 'i');
export const destinationNames = { spotify: 'Spotify', qq: 'QQ 音乐', netease: '网易云音乐', rym: 'RYM' };
export const destinationOrder = Object.keys(destinationNames);

function address(value) {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port || !url.hostname.includes('.')) return null;
    url.protocol = 'https:';
    return url;
  } catch {
    return null;
  }
}

function destination(key, url) {
  return { key, source: destinationNames[key], url };
}

// Only detail routes are kept for these platforms. Their IDs survive removing tracking or sign-in parameters.
export function musicDestination(value, board) {
  const url = address(value);
  if (!url) return null;
  const isAlbum = board === 'albums';
  const type = isAlbum ? 'album' : 'artist';
  const host = url.hostname.replace(/^www\./, '');
  if (host === 'open.spotify.com') {
    const id = url.pathname.match(new RegExp(`^/(?:intl-[a-z-]+/)?${type}/([a-z0-9]{22})/?$`, 'i'))?.[1];
    return id ? destination('spotify', `https://open.spotify.com/${type}/${id}`) : null;
  }
  if (['y.qq.com', 'i.y.qq.com'].includes(host)) {
    const current = isAlbum ? 'albumDetail' : 'singer';
    const legacy = isAlbum ? 'album' : 'singer';
    const id = url.pathname.match(new RegExp(`^/n/ryqq(?:_v2)?/${current}/([a-z0-9]{14})/?$`, 'i'))?.[1]
      || url.pathname.match(new RegExp(`^/n/yqq/${legacy}/([a-z0-9]{14})\\.html$`, 'i'))?.[1];
    return id ? destination('qq', `https://y.qq.com/n/ryqq/${current}/${id}`) : null;
  }
  if (host === 'music.163.com') {
    const route = url.hash.startsWith('#/') ? url.hash.slice(1) : url.pathname + url.search;
    const page = new URL(route, 'https://music.163.com');
    const id = page.origin === 'https://music.163.com' && new RegExp(`^/(?:m/)?${type}/?$`, 'i').test(page.pathname) && page.searchParams.get('id');
    return id && /^[1-9]\d{0,16}$/.test(id) ? destination('netease', `https://music.163.com/#/${type}?id=${id}`) : null;
  }
  if (host === 'rateyourmusic.com') {
    const route = isAlbum ? /^\/release\/(?:album|ep|single|comp|mixtape|bootleg|djmix|unauth|video)\/[^/]+\/[^/]+\/?$/i : /^\/artist\/[^/]+\/?$/i;
    if (route.test(url.pathname) && !/%(?:2f|5c)/i.test(url.pathname)) {
      return destination('rym', `https://rateyourmusic.com${url.pathname.replace(/\/$/, '')}/`);
    }
  }
  return null;
}

export function musicBrainzEntity(value, board) {
  const url = address(value);
  if (url?.hostname.replace(/^www\./, '') !== 'musicbrainz.org') return null;
  const path = url.pathname.match(musicBrainzPath);
  if (!path || (path[1].toLowerCase() === 'artist') !== (board === 'artists')) return null;
  return { entity: path[1].toLowerCase(), id: path[2].toLowerCase() };
}

export function appleMusicEntity(value, board) {
  const url = address(value);
  if (!['itunes.apple.com', 'music.apple.com'].includes(url?.hostname)) return null;
  const type = board === 'albums' ? 'album' : 'artist';
  const path = url.pathname.match(new RegExp(`^/(?:([a-z]{2})/)?${type}/(?:[^/]+/)?(\\d{1,18})/?$`, 'i'));
  return path ? { country: (path[1] || 'us').toLowerCase(), id: path[2], type } : null;
}

export function savedMusicLinks(item, board) {
  const links = [item, ...(Array.isArray(item.relatedSources) ? item.relatedSources : [])];
  return distinctMusicLinks(links.flatMap((entry) => {
    const url = address(entry?.url);
    if (!url) return [];
    const known = musicDestination(url.href, board);
    if (known) return [known];
    const host = url.hostname.replace(/^www\./, '');
    if (['open.spotify.com', 'spotify.com', 'accounts.spotify.com', 'y.qq.com', 'i.y.qq.com', 'music.163.com', 'rateyourmusic.com'].includes(host)) return [];
    const apple = appleMusicEntity(url.href, board);
    if (apple) return [{ key: 'apple', source: 'Apple Music', url: `https://music.apple.com/${apple.country}/${apple.type}/${apple.id}` }];
    if (['itunes.apple.com', 'music.apple.com'].includes(host)) return [];
    const brainz = musicBrainzEntity(url.href, board);
    if (brainz) return [{ key: 'musicbrainz', source: 'MusicBrainz', url: `https://musicbrainz.org/${brainz.entity}/${brainz.id}` }];
    if (host === 'musicbrainz.org' || url.pathname === '/' && !host.endsWith('.bandcamp.com')) return [];
    return [{ key: host, source: entry.source || host, url: url.href }];
  }));
}

export function distinctMusicLinks(links) {
  const byPlatform = new Map();
  for (const link of links) if (!byPlatform.has(link.key)) byPlatform.set(link.key, link);
  return [...byPlatform.values()];
}

const artistProperties = {
  P1902: (id) => `https://open.spotify.com/artist/${id}`,
  P10410: (id) => `https://y.qq.com/n/ryqq/singer/${id}`,
  P10445: (id) => `https://music.163.com/#/artist?id=${id}`,
  P5404: (id) => `https://rateyourmusic.com/artist/${encodeURIComponent(id)}/`,
};
const albumProperties = {
  P2205: (id) => `https://open.spotify.com/album/${id}`,
  P10615: (id) => `https://y.qq.com/n/ryqq/albumDetail/${id}`,
  P13849: (id) => `https://music.163.com/#/album?id=${id}`,
  P8392: (id) => `https://rateyourmusic.com/release/${id.split('/').map(encodeURIComponent).join('/')}/`,
};

export function claimValues(entity, property) {
  return (entity.claims?.[property] || []).filter((entry) => entry.rank !== 'deprecated')
    .sort((left, right) => Number(right.rank === 'preferred') - Number(left.rank === 'preferred'))
    .map((entry) => entry.mainsnak?.datavalue?.value);
}

export function wikidataMusicLinks(entity, board) {
  const properties = board === 'albums' ? albumProperties : artistProperties;
  return Object.entries(properties).flatMap(([property, formatter]) => {
    const links = claimValues(entity, property).flatMap((id) => {
      if (typeof id !== 'string' || !id) return [];
      const link = musicDestination(formatter(id), board);
      return link ? [link] : [];
    });
    return links.slice(0, 1);
  });
}

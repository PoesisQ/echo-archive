import { musicKey } from './music-match.js';
import { resizedPortraitUrl } from './artist-portrait-sources.js?v=1';
import { wikidataMusicLinks } from './music-sources.js';

const documentedArtists = [
  {
    id: 'Q7310141', title: '工藤礼子', subtitle: 'Reiko Kudo', creator: '日本',
    aliases: ['Reiko Kudō', 'Kudo Reiko', 'Kudou Reiko', 'Reiko Kudoh', 'Reiko Omura', 'くどう れいこ', 'クドウ レイコ'],
    appleIds: ['325176635'], brainzIds: ['2e5ecc2e-66bb-482d-9644-f34cca3af192'], storefront: 'jp',
    reference: 'https://www.cafeoto.co.uk/artists/reiko-kudo/',
    links: [{ type: 'bandcamp', url: 'https://reikokudo.bandcamp.com/' }],
    portrait: {
      image: resizedPortraitUrl('https://f4.bcbits.com/img/0015945374_10.jpg'),
      imageSource: 'Bandcamp',
      imageSourceUrl: 'https://reikokudo.bandcamp.com/album/tangerine',
    },
  },
  {
    id: 'Q124039625', title: '角銅真実', subtitle: 'Manami Kakudo', creator: '日本 · 长崎',
    aliases: ['角铜真实', '角銅真實', 'Kakudo Manami', 'Kakudō Manami', 'かくどう まなみ', 'カクドウ マナミ'],
    appleIds: ['1312743717'], brainzIds: ['3f9bf10b-d793-403d-b965-918cf5b84cfa'], storefront: 'jp',
    reference: 'https://manamikakudo.com/',
    portrait: {
      image: 'https://images.microcms-assets.io/assets/74da5a8ac13e4b608d28cbdd2f3896c4/b2b398f0237f4cf8a8a7c4a34cef226e/music231226-kakudo-manami2.jpg?fm=webp&fit=max&w=960',
      imageSource: 'Manami Kakudo 官网',
      imageSourceUrl: 'https://manamikakudo.com/biography/',
    },
  },
  {
    id: 'via-luna', title: 'Via Luna', creator: '美国 · 堪萨斯城', genre: 'Math Rock',
    appleIds: ['885078089'], reference: 'https://vialunaband.com/',
    portrait: {
      image: 'https://img1.wsimg.com/isteam/ip/c7162a11-5af0-4794-b01f-d4a2eaec1253/vl-blur.jpg/:/rs=w:800',
      imageSource: 'Via Luna 官网', imageSourceUrl: 'https://vialunaband.com/',
    },
  },
  {
    id: 'Q17086369', title: 'Caroline Polachek', aliases: ['卡罗琳·波拉切克', 'キャロライン・ポラチェック'],
    appleIds: ['385592090'],
    portrait: commonsPortrait('8/8f', 'Caroline_Polachek_of_Chairlift,_2016.jpg', 'Treefort Music Fest', 'CC BY 2.0'),
  },
  {
    id: 'Q27662228', title: 'Yvette Young', aliases: ['イヴェット・ヤング'], appleIds: ['1084458719'],
    brainzIds: ['d34a9e4b-a785-493c-b6a1-1616a0f5f8cc'],
    portrait: commonsPortrait('c/ce', 'Yvette_Young_at_EMG_booth_NAMM_21st_January_2016.jpg', 'Lauriemonk', 'CC BY-SA 4.0'),
  },
  {
    id: 'Q58608', title: 'Arcade Fire', aliases: ['拱廊之火', 'アーケイド・ファイア', 'The Arcade Fire'],
    appleIds: ['23203991'], brainzIds: ['52074ba6-e495-4ef3-9bb4-0703888a9f68'],
    portrait: commonsPortrait('b/b2', 'Arcade_Fire_live_20050315.ext.jpg', 'Anders Jensen-Urstad', 'CC BY-SA 3.0'),
  },
];

const musicDescription = /musician|singer|songwriter|composer|percussionist|guitarist|pianist|vocalist|rapper|record producer|dj\b|\bband\b|musical (?:group|ensemble|duo)|orchestra|歌手|音乐人|音樂家|樂隊|乐队|樂團|乐团|演奏家|音楽家|ミュージシャン|バンド|作曲|シンガー|奏者/iu;
const languageList = 'en|ja|zh|zh-hans|zh-hant';
const wikidataApi = 'https://www.wikidata.org/w/api.php';
const profilesByName = new Map();
const portraitsByFile = new Map();

function commonsPortrait(directory, filename, author, license) {
  const file = encodeURIComponent(filename);
  return {
    image: `https://thumb.wikimedia.org/wikipedia/commons/thumb/${directory}/${file}/960px-${file}`,
    imageSource: `Wikimedia Commons · ${author} · ${license}`,
    imageSourceUrl: `https://commons.wikimedia.org/wiki/File:${file}`,
  };
}

function artistNames(profile) {
  return [profile.title, profile.subtitle, ...(profile.aliases || [])].map(musicKey).filter(Boolean);
}

function exactTitle(profile, value) {
  const names = [value?.title, value?.subtitle, ...(value?.aliases || [])].map(musicKey).filter(Boolean);
  return artistNames(profile).some((name) => names.includes(name));
}

function artistId(url, host, kind) {
  try {
    const link = new URL(url);
    if (link.hostname !== host) return '';
    return link.pathname.match(kind)?.[1] || '';
  } catch {
    return '';
  }
}

export function profileMatch(profile, item) {
  const apple = item.appleArtistId || (item.source === 'Apple Music' ? item.externalId : '')
    || artistId(item.url, 'music.apple.com', /\/artist\/(?:[^/]+\/)?(\d+)\/?$/);
  const brainz = item.brainzId || (item.source === 'MusicBrainz' ? item.externalId : '')
    || artistId(item.url, 'musicbrainz.org', /^\/artist\/([\da-f-]{36})\/?$/i);
  if ((apple && profile.appleIds?.includes(apple)) || (brainz && profile.brainzIds?.includes(brainz))) return true;
  if ((apple && profile.appleIds?.length) || (brainz && profile.brainzIds?.length)) return false;
  return exactTitle(profile, item);
}

function remember(cache, key, request) {
  const entry = cache.get(key);
  if (entry?.until > Date.now()) return entry.promise;
  const promise = request().catch(() => {
    if (cache.get(key)?.promise === promise) cache.delete(key);
    return [];
  });
  cache.set(key, { promise, until: Date.now() + 10 * 60_000 });
  if (cache.size > 100) cache.delete(cache.keys().next().value);
  return promise;
}

async function mediaWiki(address, params, timeout = 3_100) {
  const url = new URL(address);
  url.search = new URLSearchParams({ ...params, origin: '*', format: 'json', formatversion: '2' });
  const response = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(timeout) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

function values(entity, property) {
  return (entity.claims?.[property] || [])
    .filter((claim) => claim.rank !== 'deprecated')
    .sort((first, second) => Number(second.rank === 'preferred') - Number(first.rank === 'preferred'))
    .map((claim) => claim.mainsnak?.datavalue?.value).filter((value) => typeof value === 'string');
}

function fromWikidata(entity, query) {
  const appleIds = values(entity, 'P2850');
  const brainzIds = values(entity, 'P434');
  const descriptions = Object.values(entity.descriptions || {}).map(({ value }) => value);
  if (!appleIds.length && !brainzIds.length && !descriptions.some((value) => musicDescription.test(value))) return null;
  const labels = Object.values(entity.labels || {}).map(({ value }) => value);
  const aliases = [...labels, ...Object.values(entity.aliases || {}).flat().map(({ value }) => value)];
  const title = labels.find((label) => musicKey(label) === musicKey(query)) || entity.labels?.en?.value || labels[0];
  if (!title || !aliases.some((alias) => musicKey(alias) === musicKey(query))) return null;
  const subtitle = [entity.labels?.ja?.value, entity.labels?.en?.value, entity.labels?.zh?.value]
    .find((label) => label && musicKey(label) !== musicKey(title) && /\p{Script=Latin}/u.test(label) !== /\p{Script=Latin}/u.test(title));
  return {
    id: entity.id, title, subtitle, aliases, appleIds, brainzIds, file: values(entity, 'P18')[0],
    destinations: wikidataMusicLinks(entity, 'artists'),
    links: [
      ...values(entity, 'P3283').filter((handle) => /^[a-z0-9-]+$/i.test(handle))
        .map((handle) => ({ type: 'bandcamp', url: `https://${handle}.bandcamp.com/` })),
      ...values(entity, 'P856').map((url) => ({ type: 'official homepage', url })),
    ],
    description: entity.descriptions?.['zh-hans']?.value || entity.descriptions?.ja?.value || entity.descriptions?.en?.value,
  };
}

async function wikidataProfiles(query) {
  const languages = /[\u3040-\u30ff]/u.test(query) ? ['ja'] : /\p{Script=Han}/u.test(query) ? ['ja', 'zh'] : ['en'];
  const lookups = await Promise.allSettled(languages.map((language) => mediaWiki(wikidataApi, {
    action: 'wbsearchentities', search: query, language, uselang: language, type: 'item', limit: 6,
  })));
  if (lookups.every((lookup) => lookup.status === 'rejected')) throw new Error('Wikidata search unavailable');
  const key = musicKey(query);
  const ids = [...new Set(lookups.flatMap((lookup) => lookup.status === 'fulfilled' ? lookup.value.search || [] : [])
    .filter((entry) => [entry.label, entry.match?.text].some((label) => musicKey(label) === key))
    .map(({ id }) => id).filter((id) => /^Q\d+$/.test(id)))].slice(0, 5);
  if (!ids.length) return [];
  const result = await mediaWiki(wikidataApi, {
    action: 'wbgetentities', ids: ids.join('|'), props: 'labels|aliases|descriptions|claims', languages: languageList,
  });
  return Object.values(result.entities || {}).map((entity) => fromWikidata(entity, query)).filter(Boolean);
}

export function knownArtistProfile(item) {
  return documentedArtists.find((profile) => profileMatch(profile, item));
}

export async function artistProfiles(query) {
  const known = knownArtistProfile({ title: query });
  if (known) return [known];
  const key = musicKey(query);
  if (key.length < 2 || query.length > 85) return [];
  return remember(profilesByName, query.trim().toLowerCase(), () => wikidataProfiles(query));
}

export async function profilePortrait(profile) {
  if (profile.portrait) return profile.portrait;
  if (!profile.file) return null;
  const portraits = await remember(portraitsByFile, profile.file, async () => {
    const result = await mediaWiki('https://commons.wikimedia.org/w/api.php', {
      action: 'query', titles: `File:${profile.file}`, prop: 'imageinfo', iiprop: 'url|extmetadata',
      iiextmetadatafilter: 'Artist|LicenseShortName',
      iiurlwidth: 640,
    });
    const photo = result.query?.pages?.[0]?.imageinfo?.[0];
    const image = photo?.thumburl || photo?.url || '';
    if (!/^https:\/\/(?:thumb|upload)\.wikimedia\.org\//.test(image)) return [];
    const author = photo.extmetadata?.Artist?.value?.replace(/<[^>]*>/g, '').trim();
    const license = photo.extmetadata?.LicenseShortName?.value;
    return [{
      image: image.split('?')[0],
      imageSource: ['Wikimedia Commons', author?.slice(0, 120), license].filter(Boolean).join(' · '),
      imageSourceUrl: photo.descriptionurl,
    }];
  });
  return portraits[0] || null;
}

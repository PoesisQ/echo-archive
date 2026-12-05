import { artistProfiles, profileMatch } from './artist-catalog.js?v=3';
import { musicBrainz } from './music-browser.js?v=9';
import { musicKey } from './music-match.js';
import { foldHan } from './han-search.js';
import {
  appleMusicEntity, claimValues, destinationOrder, distinctMusicLinks, musicBrainzEntity, musicDestination,
  savedMusicLinks, wikidataMusicLinks,
} from './music-sources.js';

const wikidataApi = 'https://www.wikidata.org/w/api.php';
const musicBrainzApi = 'https://musicbrainz.org/ws/2/';
const cached = new Map();

function endpoint(root, params) {
  const url = new URL(root);
  url.search = new URLSearchParams(params);
  return url;
}

async function wikidata(params, signal) {
  const url = endpoint(wikidataApi, { ...params, origin: '*', format: 'json', uselang: 'en' });
  const timer = AbortSignal.timeout(3_000);
  const response = await fetch(url, { credentials: 'omit', signal: signal ? AbortSignal.any([timer, signal]) : timer });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function entities(ids, signal) {
  if (!ids.length) return [];
  const result = await wikidata({ action: 'wbgetentities', ids: ids.join('|'), props: 'labels|aliases|claims', languages: 'en|ja|zh|zh-hans|zh-hant' }, signal);
  return Object.values(result.entities || {});
}

function wikiNames(entity) {
  return [...Object.values(entity.labels || {}), ...Object.values(entity.aliases || {}).flat()].map(({ value }) => musicKey(value));
}

function equivalent(item, raw, board) {
  const names = new Set([item.title, item.subtitle].map(musicKey).filter(Boolean));
  if (![raw.title || raw.name, ...(raw.aliases || []).map(({ name }) => name)].some((name) => names.has(musicKey(name)))) return false;
  if (board === 'artists') return true;
  const credits = raw['artist-credit'] || [];
  const artists = [credits.map((credit) => (credit.name || credit.artist?.name || '') + (credit.joinphrase || '')).join('')];
  if (credits.length === 1) artists.push(credits[0].artist?.name, ...(credits[0].artist?.aliases || []).map(({ name }) => name));
  return Boolean(item.creator && artists.some((name) => musicKey(name) === musicKey(item.creator)));
}

function quote(value) {
  return `"${value.replace(/["\\]/g, '\\$&')}"`;
}

function queryValues(values) {
  return [...new Set(values.flatMap((value) => [value, foldHan(value)]).filter(Boolean))].map(quote).join(' OR ');
}

async function findBrainz(item, board, signal) {
  const artist = board === 'artists';
  if (!item.title || !artist && !item.creator) return null;
  const name = queryValues([item.title, item.subtitle || '']);
  const query = artist ? `artist:(${name}) OR alias:(${name})`
    : `releasegroup:(${name}) AND artist:(${queryValues([item.creator])})`;
  const entity = artist ? 'artist' : 'release-group';
  const payload = await musicBrainz(endpoint(musicBrainzApi + entity, { fmt: 'json', query, limit: 12 }), signal);
  let results = (payload[artist ? 'artists' : 'release-groups'] || []).filter((row) => equivalent(item, row, board));
  if (!artist && results.length > 1 && item.date) {
    const sameYear = results.filter((row) => row['first-release-date']?.slice(0, 4) === item.date.slice(0, 4));
    if (sameYear.length) results = sameYear;
  }
  return results.length === 1 ? { entity, id: results[0].id } : null;
}

function readBrainz(reference, signal) {
  return musicBrainz(endpoint(`${musicBrainzApi}${reference.entity}/${reference.id}`, {
    fmt: 'json', inc: reference.entity === 'release-group' ? 'url-rels+releases' : reference.entity === 'release' ? 'url-rels+release-groups' : 'url-rels',
  }), signal);
}

function relationUrls(record) {
  return (record?.relations || []).flatMap((relation) => relation.ended || !relation.url?.resource ? [] : [relation.url.resource]);
}

function qid(value) {
  return /^https?:\/\/(?:www\.)?wikidata\.org\/wiki\/(Q\d+)\/?$/i.exec(value || '')?.[1];
}

async function matchAlbumInWikidata(item, apple, signal) {
  const query = item.subtitle || item.title;
  if (!query || !item.creator && !apple) return [];
  const language = /[\u3040-\u30ff]/u.test(query) ? 'ja' : /\p{Script=Han}/u.test(query) ? 'zh' : 'en';
  const result = await wikidata({ action: 'wbsearchentities', search: query, language, limit: 6, type: 'item' }, signal);
  const names = [item.title, item.subtitle].map(musicKey).filter(Boolean);
  const ids = (result.search || []).filter((entry) => [entry.label, entry.match?.text].some((name) => names.includes(musicKey(name))))
    .map(({ id }) => id).filter((id) => /^Q\d+$/.test(id));
  const candidates = await entities(ids, signal);
  const byId = candidates.find((entry) => apple && claimValues(entry, 'P2281').includes(apple.id));
  if (byId) return [byId];
  if (!item.creator) return [];
  const performers = (entry) => claimValues(entry, 'P175').map((artist) => artist?.id).filter(Boolean);
  const people = await entities([...new Set(candidates.flatMap(performers))].slice(0, 12), signal);
  const matches = new Set(people.filter((entry) => wikiNames(entry).includes(musicKey(item.creator))).map(({ id }) => id));
  const albums = candidates.filter((entry) => performers(entry).some((id) => matches.has(id))
    && ['P436', 'P2281', 'P2205', 'P10615', 'P13849', 'P8392'].some((property) => claimValues(entry, property).length));
  return albums.length === 1 ? albums : [];
}

async function matchedArtistProfile(item) {
  let profiles = (await artistProfiles(item.title)).filter((profile) => profileMatch(profile, item));
  if (!profiles.length && item.subtitle && musicKey(item.subtitle) !== musicKey(item.title)) {
    profiles = (await artistProfiles(item.subtitle)).filter((profile) => profileMatch(profile, item));
  }
  return profiles.length === 1 ? profiles[0] : null;
}

export async function findMusicLinks(item, board, { signal, onUpdate } = {}) {
  const original = savedMusicLinks(item, board);
  const supplied = [item.url, ...(item.relatedSources || []).map((source) => source?.url)].filter(Boolean);
  const key = JSON.stringify([board, item.title, item.subtitle, item.creator, item.date, supplied]);
  const prior = cached.get(key);
  if (prior?.until > Date.now()) return prior.links;
  const artist = board === 'artists';
  const apple = supplied.map((url) => appleMusicEntity(url, board)).find(Boolean);
  const complete = (links) => destinationOrder.every((key) => links.some((link) => link.key === key));
  let links = original;
  function add(found) {
    if (signal?.aborted || !found.length) return;
    const next = distinctMusicLinks([...links, ...found]);
    if (next.length !== links.length) onUpdate?.(next);
    links = next;
  }
  if (complete(links) || signal?.aborted) return links;

  const profileJob = artist ? matchedArtistProfile(item).then(async (profile) => {
    if (profile?.destinations) add(profile.destinations);
    else if (/^Q\d+$/.test(profile?.id || '') && !complete(links) && !signal?.aborted) {
      const wiki = await entities([profile.id], signal).catch(() => []);
      add(wiki.flatMap((entry) => wikidataMusicLinks(entry, board)));
    }
    return profile;
  }).catch(() => null) : Promise.resolve(null);
  const existing = supplied.map((url) => musicBrainzEntity(url, board)).find(Boolean);
  const brainzJob = existing ? Promise.resolve(existing) : findBrainz(item, board, signal).catch(() => null);
  const [profile, reference] = await Promise.all([profileJob, brainzJob]);
  if (signal?.aborted) return links;
  const brainzId = profile?.brainzIds?.[0];
  // The platform IDs come from the same artist or release identity.
  const brainz = existing || (artist && brainzId ? { entity: 'artist', id: brainzId } : reference);
  let record = brainz ? await readBrainz(brainz, signal).catch(() => null) : null;
  let relations = relationUrls(record);
  if (record) add(savedMusicLinks({ url: `https://musicbrainz.org/${brainz.entity}/${brainz.id}`, source: 'MusicBrainz' }, board));
  add(relations.map((url) => musicDestination(url, board)).filter(Boolean));

  if (!artist && record?.['release-group']?.id && !complete(links) && !signal?.aborted) {
    const group = await readBrainz({ entity: 'release-group', id: record['release-group'].id }, signal).catch(() => null);
    if (group) {
      record = group;
      relations = [...relations, ...relationUrls(group)];
      add(relations.map((url) => musicDestination(url, board)).filter(Boolean));
    }
  }

  if (!complete(links) && !signal?.aborted) {
    const identity = [...relations.map(qid), ...supplied.map(qid)].find((id) => /^Q\d+$/.test(id || '') && id !== profile?.id);
    const wiki = await (identity ? entities([identity], signal)
      : artist ? Promise.resolve([]) : matchAlbumInWikidata(item, apple, signal)).catch(() => []);
    add(wiki.flatMap((entry) => wikidataMusicLinks(entry, board)));
  }

  if (!artist && !links.some((link) => link.key === 'spotify') && !signal?.aborted) {
    const editions = (record?.releases || []).filter((release) => release.status === 'Official');
    editions.sort((left, right) => {
      const weight = (edition) => Number(edition.status === 'Official' && edition.packaging === 'None') * 2
        + Number(edition.date && item.date && edition.date.slice(0, 4) === item.date.slice(0, 4));
      return weight(right) - weight(left);
    });
    for (const edition of editions.slice(0, 2)) {
      if (signal?.aborted) break;
      const detail = await readBrainz({ entity: 'release', id: edition.id }, signal).catch(() => null);
      add(relationUrls(detail).map((url) => musicDestination(url, board)).filter(Boolean));
      if (links.some((link) => link.key === 'spotify')) break;
    }
  }
  if (!signal?.aborted && links.length > original.length) {
    cached.set(key, { links, until: Date.now() + 10 * 60_000 });
    if (cached.size > 80) cached.delete(cached.keys().next().value);
  }
  return links;
}

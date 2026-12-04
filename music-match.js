import { foldHan } from './han-search.js';

const latinVariants = { æ: 'ae', œ: 'oe', ø: 'o', ß: 'ss' };

export function musicKey(value = '') {
  return foldHan(String(value ?? '').normalize('NFKC'))
    .replace(/[\u30a1-\u30f6]/g, (kana) => String.fromCharCode(kana.charCodeAt(0) - 0x60))
    .normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC')
    .toLowerCase().replace(/[æœøß]/g, (character) => latinVariants[character]).replace(/[^\p{L}\p{N}]+/gu, '');
}

export function parseMusicQuery(input, artist = false) {
  const content = input.trim().normalize('NFKC').replace(/\s+/g, ' ');
  const song = !artist && /^(?:歌曲|歌名|曲名|song|track)\s*:/i.test(content);
  const words = content.replace(!artist ? /^(?:歌曲|歌名|曲名|song|track|专辑|專輯|album)\s*:\s*/i : /^(?:音乐人|音樂人|歌手|artist)\s*:\s*/i, '');
  const parts = artist ? [] : words.match(/^(.+?)(?:\s+-\s+|\s*[—|]\s*|\s+–\s+)(.+)$/u)?.slice(1) || [];
  const pair = parts.length === 2 && parts.every(musicKey) ? parts : [];
  const plain = (pair.length ? pair.join(' ') : words).replace(/[《》「」『』]/g, '').trim();
  const tokens = [...new Set(plain.split(/[^\p{L}\p{N}\p{M}]+/u).map(musicKey).filter(Boolean))];
  return { plain, key: musicKey(plain), pair: pair.map(musicKey), parts: pair, tokens, song };
}

export const itemNames = (item) => [item.title, ...(item.aliases || [])].map(musicKey).filter(Boolean);
export const creditNames = (item) => [item.creator, ...(item.creatorAliases || [])].map(musicKey).filter(Boolean);
export const exactMusicMatch = 108;

function closeSpelling(value, key) {
  if (key.length < 5 || key.length > 64 || !/^[a-z0-9]+$/.test(key) || !/^[a-z0-9]+$/.test(value)) return false;
  if (Math.abs(value.length - key.length) > 1) return false;
  const [short, long] = value.length < key.length ? [value, key] : [key, value];
  let index = 0;
  while (index < short.length && short[index] === long[index]) index++;
  if (short.length < long.length) return short.slice(index) === long.slice(index + 1);
  return short.slice(index + 1) === long.slice(index + 1)
    || (short[index] === long[index + 1] && short[index + 1] === long[index]
      && short.slice(index + 2) === long.slice(index + 2));
}

export function nameScore(names, credits, query) {
  const { key, pair, tokens } = query;
  if (!key) return 0;
  if (credits.some((credit) => names.some((name) => key === name + credit || key === credit + name))) return 124;
  if (pair.length) {
    const [left, right] = pair;
    if (names.some((name) => credits.some((credit) =>
      (name === left && credit.includes(right)) || (name === right && credit.includes(left))
      || (credit === left && name.includes(right)) || (credit === right && name.includes(left))))) return 100;
    if (tokens.length > 1 && names.some((name) => credits.some((credit) =>
      tokens.every((token) => name.includes(token) || credit.includes(token))
      && tokens.some((token) => name.includes(token) && !credit.includes(token))
      && tokens.some((token) => credit.includes(token) && !name.includes(token))))) return 85;
  }
  if (names.includes(key)) return exactMusicMatch;
  if (credits.includes(key)) return 68;
  if (names.some((name) => name.startsWith(key))) return 64;
  if (names.some((name) => name.includes(key))) return 58;
  if (tokens.length > 1 && names.some((name) => tokens.every((token) => name.includes(token)))) return 56;
  if (closeSpelling(names[0] || '', key) || names.slice(1).some((name) => closeSpelling(name, key))) return 42;
  return 0;
}

export function scoreMusicItem(item, query, artist) {
  const credits = artist ? [] : creditNames(item);
  const direct = nameScore(itemNames(item), credits, query);
  const track = nameScore((item.matchedTracks || []).map(musicKey), credits, query);
  return Math.max(query.song ? direct - 18 : direct, track >= 85 ? track + (query.song ? 5 : -8) : 0);
}

export function matchesMusicTrack(track, creator, query, aliases = []) {
  return nameScore([musicKey(track)], [creator, ...aliases].map(musicKey).filter(Boolean), query) >= 85;
}

export function musicSearchSyntax(query, field, artist = false) {
  const quote = (value) => `"${value.replace(/["\\]/g, '\\$&')}"`;
  const variants = (value) => [...new Set([value, foldHan(value)])].map(quote).join(' OR ');
  const term = (name, value) => `${name}:(${variants(value)})`;
  if (query.parts.length) {
    const [first, second] = query.parts;
    return `(${term(field, first)} AND ${term('artist', second)}) OR (${term(field, second)} AND ${term('artist', first)})`;
  }
  const phrase = term(field, query.plain);
  if (artist) return `${phrase} OR ${term('alias', query.plain)}`;
  const free = query.plain.replace(/[+\-&|!(){}\[\]^"~*?:\\/]/g, '\\$&');
  return `${phrase}^3 OR (${free})`;
}

const officialApi = 'https://api.bgm.tv';
const communityApi = 'https://bgmapi.anibt.net';
const outageCooldown = 120_000;

const subjectTypes = {
  1: '书籍',
  2: '动画',
  3: '音乐',
  4: '游戏',
  6: '剧集',
};

const categories = {
  动画: [2, '动画'],
  anime: [2, '动画'],
  电影: [[2, 6], '电影'],
  film: [[2, 6], '电影'],
  movie: [[2, 6], '电影'],
  'anime-film': [2, '电影'],
  剧场版: [2, '电影'],
  书籍: [1, '书籍'],
  漫画: [1, '书籍'],
  图书: [1, '书籍'],
  book: [1, '书籍'],
  manga: [1, '书籍'],
  音乐: [3, '音乐'],
  music: [3, '音乐'],
  游戏: [4, '游戏'],
  game: [4, '游戏'],
  剧集: [6, '剧集'],
  电视剧: [6, '剧集'],
  三次元: [6, ''],
  tv: [6, '剧集'],
  live: [6, ''],
};

const creatorFields = {
  1: ['作者', '原作', '作画', '插图', '出版社'],
  2: ['导演', '総監督', '总导演', '原作', '动画制作'],
  3: ['艺术家', '表演者', '歌手', '作曲', '作词'],
  4: ['开发', '开发商', '制作', '发行', '导演'],
  6: ['导演', '監督', '编剧', '主演', '制作'],
};

const genericTag = /^(动画|漫画|电影|电视剧|游戏|音乐|剧场版|TV|WEB|OVA|OAD|SP|日本|美国|中国|韩国|英国|欧美|系列|已完结|原作|原创|漫改|漫画改|小说改|游戏改|剧集|日剧|PC|NS|Switch|PS\d|Steam|Xbox\w*|\d{4}(年.*)?)$/iu;

async function request(api, path, body, timeout, userAgent) {
  const headers = { Accept: 'application/json' };
  if (userAgent) headers['User-Agent'] = userAgent;
  const options = {
    headers,
    signal: AbortSignal.timeout(timeout),
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  };
  if (body) {
    headers['Content-Type'] = 'application/json';
    options.method = 'POST';
    options.body = JSON.stringify(body);
  }

  const response = await fetch(new URL(path, api), options);
  if (response.status === 404) return null;
  if (!response.ok) {
    const error = new Error('Bangumi HTTP ' + response.status);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

function subjectId(keyword) {
  const number = keyword.match(/^#?([1-9]\d{0,9})$/);
  if (number) return number[1];
  const bangumiUrl = keyword.match(/^(?:https?:\/\/)?(?:www\.|api\.)?(?:bgm\.tv|bangumi\.tv|chii\.in)\/(?:v0\/subjects|subject)\/([1-9]\d{0,9})(?:[/?#]|$)/i);
  return bangumiUrl?.[1];
}

function categoryFilter(category) {
  const name = String(category ?? '').trim().toLowerCase();
  if (Object.hasOwn(subjectTypes, name)) return { types: [Number(name)] };
  if (!Object.hasOwn(categories, name)) return {};
  const [type, label] = categories[name];
  return { types: Array.isArray(type) ? type : [type], label };
}

function infoValue(infobox, fields) {
  for (const key of fields) {
    const field = infobox?.find(entry => entry.key === key)?.value;
    const value = Array.isArray(field) ? field.map(entry => entry.v).filter(Boolean).join('、') : field;
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function normalizeSubject(subject) {
  const original = subject.name?.trim() || '';
  const title = subject.name_cn?.trim() || original;
  const platform = subject.platform?.trim() || '';
  const type = subject.type;
  const category = (type === 2 || type === 6) && /剧场版|剧场|電影|电影|映画|MOVIE/i.test(platform)
    ? '电影'
    : subjectTypes[type] || '其他';
  const explicitGenre = infoValue(subject.infobox, ['游戏类型', '类型', 'ジャンル']);
  const commonTags = (subject.tags ?? []).map(tag => tag.name);
  const tags = [...new Set([...(subject.meta_tags ?? []), ...commonTags])]
    .filter(tag => typeof tag === 'string' && tag && !genericTag.test(tag))
    .slice(0, 3);
  const image = subject.images?.large || subject.images?.common || subject.images?.medium || '';

  return {
    title,
    subtitle: original !== title ? original : '',
    creator: infoValue(subject.infobox, creatorFields[type] || []),
    genre: explicitGenre || tags.join(' / ') || platform,
    date: subject.date || '',
    image: image.replace(/^(?:http:)?\/\//, 'https://'),
    source: 'Bangumi',
    url: 'https://bgm.tv/subject/' + subject.id,
    externalId: String(subject.id),
    description: subject.summary?.trim() || '',
    category,
    platform,
  };
}

export function createBangumiSearch({ userAgent } = {}) {
  let officialRetryAt = 0;

  async function requestBangumi(path, body) {
    if (Date.now() >= officialRetryAt) {
      try {
        return await request(officialApi, path, body, 3_200, userAgent);
      } catch (error) {
        if (error.status && error.status < 500) throw error;
        officialRetryAt = Date.now() + outageCooldown;
      }
    }
    // AniBT publishes this public, low-traffic mirror for network outages.
    return request(communityApi, path, body, 5_500, userAgent);
  }

  return async function searchBangumi({ query, category } = {}) {
    const keyword = String(query ?? '').trim().slice(0, 200);
    if (!keyword) return { results: [] };

    const id = subjectId(keyword);
    const { types, label } = categoryFilter(category);
    const sourceUrl = id
      ? 'https://bgm.tv/subject/' + id
      : 'https://bgm.tv/subject_search/' + encodeURIComponent(keyword.toWellFormed()) + '?cat=all';

    try {
      if (id) {
        const detail = await requestBangumi('/v0/subjects/' + id);
        return detail?.id ? { results: [normalizeSubject(detail)] } : { results: [], sourceUrl };
      }
      const filter = { nsfw: false };
      if (types) filter.type = types;
      const response = await requestBangumi('/v0/search/subjects?limit=' + (label ? 24 : 12), {
        keyword,
        sort: 'match',
        filter,
      });
      const results = (response?.data ?? [])
        .filter(subject => subject?.id)
        .map(normalizeSubject)
        .filter(subject => !label || subject.category === label)
        .slice(0, 12);
      return results.length ? { results } : { results, sourceUrl };
    } catch (error) {
      return {
        results: [],
        sourceUrl,
        warning: error.status === 429
          ? 'Bangumi 搜索次数过多，请稍后再试。'
          : '暂时无法连接 Bangumi，可以稍后重试或手动添加作品。',
      };
    }
  };
}

export const searchBangumi = createBangumiSearch();

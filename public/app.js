import { localServer } from './runtime.js';
import { browserStore } from './browser-store.js?v=5';
import { musicItemsAtLimit, musicSelectionField, musicSelectionSizes, normalizeMusicSelections } from './album-selection.js?v=5';
import { esc } from './markup.js';

export const dialog = document.querySelector('#dialog');
export const categories = ['动画', '电影', '书籍', '游戏', '音乐', '剧集', '其他'];

export { esc };
export const rank = (position) => String(position + 1).padStart(2, '0');

function safeLink(value) {
  try {
    const parsed = new URL(value);
    return ['http:', 'https:'].includes(parsed.protocol) ? parsed.href : '';
  } catch {
    return '';
  }
}

export function art(item, extra = '', eager = false) {
  const value = item?.image;
  const cached = /^data:image\/(?:jpeg|png|webp|gif|avif);base64,[\w+/=]+$/.test(item?.imageData);
  const bundled = /^\/media\/[\w.-]+$/.test(value);
  const local = localServer && /^\/artwork\/[\w.-]+$/.test(value);
  const image = cached ? item.imageData : bundled || local ? new URL(value.slice(1), import.meta.url).href : safeLink(value);
  const portrait = item?.artistPortraitId ? ` data-artist-portrait="${esc(item.artistPortraitId)}"` : '';
  return `<span class="artwork ${extra}" aria-hidden="true"${portrait}>${image ? `<img alt="" src="${esc(image)}" ${eager ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">` : ''}</span>`;
}

document.addEventListener('error', (event) => {
  const image = event.target;
  if (!image.matches?.('.artwork img')) return;
  const artistId = image.parentElement?.dataset.artistPortrait;
  if (artistId) document.dispatchEvent(new CustomEvent('artistportraitmissing', { detail: artistId }));
  image.remove();
}, true);

export const meta = (...values) => values.filter(Boolean).map((value) => `<span>${esc(value)}</span>`).join('');
export const year = (item) => item.date?.match(/^\d{4}/)?.[0] ?? item.date;
export const scoreText = (value) => typeof value === 'number' ? value.toFixed(1) : '—';
export const latestScore = (item) => item?.history?.at(-1)?.score;

export function sourceLink(url, source = '原站') {
  const address = safeLink(url);
  return address ? `<a class="text-link" href="${esc(address)}" target="_blank" rel="noreferrer">在 ${esc(source || '原站')} 查看</a>` : '';
}

export function optionList(values, current = '') {
  return values.map(([value, label]) => `<option value="${esc(value)}" ${value === current ? 'selected' : ''}>${esc(label)}</option>`).join('');
}

export function openDialog(title, content) {
  dialog.innerHTML = `<div class="dialog-inner"><header class="dialog-head"><h2 id="dialog-title">${esc(title)}</h2><button class="dialog-close" type="button" data-action="close" aria-label="关闭">×</button></header>${content}</div>`;
  if (!dialog.open) dialog.showModal();
}

dialog.addEventListener('click', (event) => {
  if (event.target === dialog) dialog.close();
});

let toastTimer;
export function toast(message) {
  const target = document.querySelector('#toast');
  clearTimeout(toastTimer);
  target.hidden = false;
  target.textContent = message;
  toastTimer = setTimeout(() => { target.hidden = true; }, 4200);
}

async function request(url, init) {
  const response = await fetch(url, init);
  const result = await response.json();
  if (!response.ok) throw new Error(result.message ?? '请求失败，请重试。');
  return result;
}

function formError(form, error) {
  const target = form.querySelector('.form-error');
  target.textContent = error.message;
  target.hidden = false;
}

function actionButton(text, action, id = '', classes = 'small') {
  return `<button class="button ${classes}" type="button" data-action="${action}" data-id="${esc(id)}">${text}</button>`;
}

function musicLimit(search = window.location.search) {
  const value = new URLSearchParams(search).get('limit');
  return ['15', '20', '30'].includes(value) ? Number(value) : 10;
}

async function usableArtistPortrait(item) {
  const { findArtistPortraits } = await import('./music-browser.js?v=9');
  const existing = safeLink(item.image);
  const choices = await findArtistPortraits(item, { accept: (image) => image !== existing });
  for (const { image, imageSource, imageSourceUrl } of choices) {
    if (!safeLink(image)) continue;
    const available = await new Promise((resolve) => {
      const preview = new Image();
      const finish = (ready) => {
        clearTimeout(timer);
        preview.onload = null;
        preview.onerror = null;
        if (!ready) preview.removeAttribute('src');
        resolve(ready);
      };
      const timer = setTimeout(() => finish(false), 1_800);
      preview.onload = () => finish(preview.naturalWidth > 0);
      preview.onerror = () => finish(false);
      preview.src = image;
    });
    if (available) return { image, imageSource, imageSourceUrl, imageData: '', remoteImage: image };
  }
  return null;
}

export function createApp(board, draw) {
  const name = { albums: '专辑', artists: '音乐人', works: '作品' }[board];
  const isWorks = board === 'works';
  const selectionField = musicSelectionField(board);
  const limit = isWorks ? null : musicLimit();
  const unranked = document.body.classList.contains('poster-page');
  const startOwnButton = document.querySelector('#start-own');
  const shareButton = document.querySelector('#share-music');
  const pickerButton = document.querySelector('#pick-music, #pick-albums');
  const api = `/api/boards/${board}`;
  const loadSeed = () => request(new URL(`./data/${board}.json`, import.meta.url));
  const storage = localServer ? {
    read: () => request(api),
    write: (input) => request(api, {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
    }),
  } : browserStore(board, loadSeed);
  let boardData;
  let pending = false;
  const events = new Map();
  const artistPortraits = new Map();
  const portraitQueue = [];
  let portraitWorkers = 0;
  let portraitFrame = 0;

  const portraitKey = (item) => JSON.stringify([item.id, item.title, item.subtitle, item.url, item.image, Boolean(item.imageData)]);
  function withPortrait(item) {
    return { ...item, ...artistPortraits.get(portraitKey(item)), artistPortraitId: item.id };
  }

  function runPortraitQueue() {
    while (portraitWorkers < 3 && portraitQueue.length) {
      const { item, key } = portraitQueue.shift();
      portraitWorkers++;
      usableArtistPortrait(item).then((portrait) => {
        if (!portrait) return;
        artistPortraits.set(key, portrait);
        if (!boardData?.items.some((entry) => portraitKey(entry) === key) || portraitFrame) return;
        portraitFrame = requestAnimationFrame(() => {
          portraitFrame = 0;
          update();
        });
      }).catch(() => {}).finally(() => {
        portraitWorkers--;
        runPortraitQueue();
      });
    }
  }

  function queuePortrait(item) {
    const key = portraitKey(item);
    if (artistPortraits.has(key)) return;
    artistPortraits.set(key, null);
    portraitQueue.push({ item, key });
    runPortraitQueue();
  }

  if (board === 'artists') {
    document.addEventListener('artistportraitmissing', (event) => {
      const item = boardData?.items.find(({ id }) => id === event.detail);
      if (item) queuePortrait(item);
    });
  }

  function itemsInView() {
    if (!boardData) return [];
    if (isWorks) return boardData.items;
    const items = musicItemsAtLimit(boardData, limit, board);
    return board === 'artists' ? items.map(withPortrait) : items;
  }

  function canPickMusic() {
    return Boolean(selectionField) && musicSelectionSizes.includes(limit) && (boardData?.items.length ?? 0) > limit;
  }

  function hasMusicSelection() {
    return canPickMusic() && Array.isArray(boardData[selectionField]?.[limit]);
  }

  function update() {
    if (!boardData) return;
    const items = itemsInView();
    if (startOwnButton) startOwnButton.hidden = !boardData.demo;
    if (shareButton) shareButton.hidden = items.length === 0;
    if (pickerButton) {
      pickerButton.hidden = !canPickMusic();
      pickerButton.textContent = `挑选 Top ${limit}`;
    }
    draw(isWorks ? boardData : { ...boardData, items });
    if (board === 'artists') {
      for (const item of items) {
        if (!item.image && !item.imageData) queuePortrait(item);
      }
    }
  }

  async function save(items, demo = boardData.demo, selections = boardData[selectionField]) {
    if (pending) throw new Error('正在保存，请稍后再试。');
    pending = true;
    try {
      const input = { revision: boardData.revision, demo, items };
      if (selectionField && selections) input[selectionField] = selections;
      boardData = await storage.write(input, boardData);
      update();
      return boardData;
    } finally {
      pending = false;
    }
  }

  async function saveMusicSelection(ids) {
    if (!canPickMusic()) throw new Error(`当前档位已可显示全部${name}。`);
    const selections = normalizeMusicSelections({ ...boardData[selectionField], [limit]: ids }, boardData.items);
    if (!Array.isArray(ids) || !selections[limit] || selections[limit].length !== ids.length) {
      throw new Error(`有选中的${name}已经变动，请关闭窗口后重新挑选。`);
    }
    await save(boardData.items, boardData.demo, selections);
  }

  async function showMusicPicker() {
    if (!canPickMusic()) return;
    const { openMusicPicker } = await import('./album-picker.js?v=9');
    openMusicPicker({
      board,
      items: board === 'artists' ? boardData.items.map(withPortrait) : boardData.items,
      selectedIds: itemsInView().map(({ id }) => id),
      limit,
      save: saveMusicSelection,
    });
  }

  function showData() {
    const location = localServer
      ? '榜单和评分保存在这台电脑的 data 文件夹。已缓存的图片也保存在其中。'
      : '榜单、评分和已缓存的图片保存在当前浏览器。每位访客有自己的档案。清除此网站的浏览器数据时，可以先导出榜单。';
    openDialog('本地档案', `<p class="dialog-copy">${location}</p>${boardData.demo ? '<p class="dialog-copy">可以一次移除全部示例。已自行添加的条目会保留。</p>' : ''}<div class="dialog-actions">${boardData.demo ? actionButton('移除示例条目', 'clear-demo', '', 'danger left') : ''}${actionButton('导出档案 JSON', 'export')}</div>`);
  }

  function clearDemo(continueToSearch = false) {
    const title = continueToSearch ? '开始自己的收藏' : '移除示例条目';
    const notes = isWorks ? '这些条目的评分记录也会移除。' : '';
    openDialog(title, `<p class="dialog-copy">一次移除所有示例${name}，保留你自行添加的条目。${notes}</p><div class="dialog-actions">${actionButton('取消', 'close')}${actionButton(continueToSearch ? '移除示例并添加' : '移除示例', continueToSearch ? 'confirm-start-own' : 'confirm-clear', '', 'primary')}</div>`);
  }

  async function confirmClear(continueToSearch = false) {
    const seed = await loadSeed();
    const seededIds = new Set(seed.map((item) => item.id));
    await save(boardData.items.filter((item) => !seededIds.has(item.id)), false);
    if (continueToSearch) showSearch();
    else dialog.close();
    toast('已移除示例条目');
  }

  function exportData() {
    const blob = new Blob([JSON.stringify(boardData, null, 2)], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `echo-${board}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  function showDetail(item) {
    openDialog(item.title, `<div class="dialog-detail">${art(item, isWorks ? 'poster' : '', true)}<div>
      ${item.subtitle ? `<p class="detail-subtitle">${esc(item.subtitle)}</p>` : ''}
      <p class="detail-tags">${meta(item.creator, item.category, item.date, item.genre)}</p>
      ${item.description ? `<p class="dialog-copy">${esc(item.description)}</p>` : ''}
      ${item.note ? `<p class="dialog-copy">${esc(item.note)}</p>` : ''}
      <p>${sourceLink(item.url, item.source)}</p>
      ${item.relatedSources?.length ? `<div class="related-sources">${item.relatedSources.map((entry) => sourceLink(entry.url, entry.source)).join('')}</div>` : ''}
      ${item.imageSource && item.imageSource !== item.source ? `<p class="dialog-copy">图片来源 ${sourceLink(item.imageSourceUrl, item.imageSource) || esc(item.imageSource)}</p>` : ''}
    </div></div><div class="dialog-actions">${actionButton('移除', 'remove', item.id, 'danger left')}${actionButton('编辑资料', 'edit', item.id)}</div>`);
  }

  function confirmRemove(item) {
    openDialog('移除条目', `<p class="dialog-copy">从档案中移除《${esc(item.title)}》${isWorks ? '及其评分记录' : ''}？</p><div class="dialog-actions">${actionButton('取消', 'detail', item.id)}${actionButton('确认移除', 'confirm-remove', item.id, 'primary')}</div>`);
  }

  async function removeItem(item) {
    await save(boardData.items.filter((current) => current.id !== item.id));
    dialog.close();
    toast('已移除条目');
  }

  function showSearch() {
    const sources = [['all', '所有来源'], ['kugou', '酷狗音乐'], ['apple', 'Apple Music'], ['musicbrainz', 'MusicBrainz'], ['audiodb', 'TheAudioDB'], ['audius', 'Audius']];
    if (localServer) sources.splice(2, 0, ['netease', '网易云音乐']);
    const placeholder = isWorks ? '例如 玲音 或 bgm.tv/subject/2582'
      : board === 'albums' ? '专辑名、歌名或「歌手 - 歌名」' : '音乐人名称、别名或链接';
    openDialog(`添加${name}`, `
      <div class="source-tabs"><button class="button small" type="button" aria-pressed="true">搜索${name}</button>${actionButton('手动录入', 'manual')}${boardData.demo && !isWorks ? actionButton('从空收藏开始', 'start-own') : ''}</div>
      <form class="search-form"><label class="field">关键词或链接<input name="query" type="search" placeholder="${placeholder}" required maxlength="300" autofocus></label>
      <label class="field">${isWorks ? '类型' : '来源'}<select name="filter">${optionList(isWorks ? [['', '全部类型'], ...categories.filter((value) => value !== '其他').map((value) => [value, value])] : sources)}</select></label>
      <button class="button primary" type="submit">搜索</button></form>
      <div class="search-status" role="status"></div><ul class="search-results"></ul>`);
    const form = dialog.querySelector('form');
    const status = dialog.querySelector('.search-status');
    const list = dialog.querySelector('.search-results');
    const submit = form.querySelector('button');

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const fields = new FormData(form);
      const query = fields.get('query').trim();
      const filter = fields.get('filter');
      const params = new URLSearchParams({ q: query, [isWorks ? 'category' : 'source']: filter });
      submit.disabled = true;
      status.textContent = '正在查询来源…';
      list.innerHTML = '';
      try {
        let result;
        const localLink = /^(?:https?:\/\/)?(?:www\.)?(?:music\.163\.com|y\.qq\.com)\//i.test(query);
        if (localServer && (isWorks || filter === 'netease' || localLink)) {
          result = await request(`/api/search/${board}?${params}`);
        } else if (isWorks) {
          const { searchBangumi } = await import('./bangumi.js');
          result = await searchBangumi({ query, category: filter });
        } else {
          const { searchMusicBrowser } = await import('./music-browser.js?v=9');
          result = await searchMusicBrowser({ type: board === 'albums' ? 'album' : 'artist', query, source: filter });
        }
        if (!form.isConnected) return;
        const results = result.results ?? [];
        status.innerHTML = `${esc(result.warning || (results.length ? `找到 ${results.length} 条结果` : '没有匹配的条目。可以尝试其他名称或手动录入。'))} ${sourceLink(result.sourceUrl, '原站')}`;
        list.innerHTML = results.map((item, index) => `<li><button class="search-result" type="button" data-result="${index}">${art(item)}<span><strong>${esc(item.title)}</strong><small>${meta(item.subtitle, item.creator, year(item), item.genre ?? item.category).replaceAll('</span><span>', '</span> · <span>')}</small>${item.matchedTrack ? `<small>收录《${esc(item.matchedTrack)}》</small>` : ''}</span><span class="result-source">${esc(item.source)}${item.relatedSources?.length ? `<small>${esc(item.relatedSources.map((entry) => entry.source).join(' · '))}</small>` : ''}</span></button></li>`).join('');
        for (const button of list.querySelectorAll('[data-result]')) {
          button.addEventListener('click', () => {
            const { matchedTrack, ...item } = results[Number(button.dataset.result)];
            showEditor(item);
          });
        }
      } catch (error) {
        status.textContent = error.message;
      } finally {
        submit.disabled = false;
      }
    });
    form.elements.query.focus();
  }

  function showEditor(item = {}, editing = false) {
    const visible = itemsInView();
    const customSelection = hasMusicSelection();
    let replacements = [];
    if (!isWorks && !editing) {
      if (visible.length >= limit) replacements = visible;
      else if (customSelection && boardData.items.length >= 30) replacements = boardData.items;
    }
    const filled = replacements.length > 0;
    const field = (key, label, options = '') => `<label class="field">${label}<input name="${key}" value="${esc(item[key])}" ${options}></label>`;
    const platformNames = new Set(['Spotify', 'QQ 音乐', '网易云音乐', 'RYM', 'Rate Your Music']);
    const platformUrls = (item.relatedSources || []).filter((entry) => platformNames.has(entry?.source)).map(({ url }) => url).join('\n');
    const dateLabel = board === 'artists' ? '出道或成立年份' : '发行或上映日期';
    openDialog(`${editing ? '编辑' : '录入'}${name}`, `<form class="entry-form">
      <div class="form-grid">
      ${field('title', `${name}名称`, 'required maxlength="300" autofocus')}${field('subtitle', '译名或别名', 'maxlength="300"')}
      ${field('creator', board === 'artists' ? '地区或成员' : '创作者', 'maxlength="300"')}${field('genre', '流派或标签', 'maxlength="300"')}
      ${field('date', dateLabel, 'placeholder="例如 2020-12-02" maxlength="300"')}
      ${isWorks ? `<label class="field">类型<select name="category">${optionList(categories.map((value) => [value, value]), item.category || '其他')}</select></label>` : field('source', '资料来源', 'maxlength="300"')}
      ${isWorks ? field('source', '资料来源', 'maxlength="300"') : ''}${field('url', '来源链接', 'type="url"')}
      ${field('image', board === 'artists' ? '照片链接' : '封面链接', 'placeholder="https://…"')}
      <label class="field">或选择本地图片<input name="imageFile" type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif"></label>
      ${isWorks ? `<label class="field full">作品简介<textarea name="description" maxlength="3000">${esc(item.description)}</textarea></label>` : ''}
      ${isWorks ? '' : `<details class="field full music-platform-fields"><summary>其他平台链接</summary>
        <label>Spotify、QQ 音乐、网易云音乐或 RYM 的详情页，每行一条<textarea name="platformUrls" rows="3" maxlength="6500">${esc(platformUrls)}</textarea></label>
      </details>`}
      <label class="field full">我的笔记<textarea name="note" maxlength="1000">${esc(item.note)}</textarea></label>
      ${isWorks && !editing ? '<label class="field">初始推荐指数（可稍后打分）<input name="initialScore" type="number" min="0" max="10" step="0.1" placeholder="0–10"></label>' : ''}
      ${filled ? `<label class="field full">收藏已满，替换以下条目<select name="replace" required>${optionList([['', '请选择要替换的条目'], ...replacements.map((current, index) => [current.id, unranked || replacements !== visible ? current.title : `第 ${index + 1} 名 ${current.title}`])])}</select></label>` : ''}
      </div><p class="form-error" role="alert" hidden></p><div class="dialog-actions">${actionButton(editing ? '取消' : '返回搜索', editing ? 'detail' : 'add', item.id)}<button class="button primary" type="submit">${editing ? '保存修改' : '加入档案'}</button></div>
      </form>`);
    const form = dialog.querySelector('form');
    form.elements.title.focus();
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const submit = form.querySelector('button[type=submit]');
      submit.disabled = true;
      try {
        const data = new FormData(form);
        const saved = { ...item, id: editing ? item.id : crypto.randomUUID() };
        for (const key of ['title', 'subtitle', 'creator', 'genre', 'date', 'source', 'url', 'image', 'category', 'description', 'note']) {
          if (data.has(key)) saved[key] = data.get(key).trim();
        }
        if (!saved.title) throw new Error('请填写名称。');
        const destinations = data.get('platformUrls')?.trim() || '';
        if (!isWorks && (destinations || platformUrls)) {
          const { distinctMusicLinks, musicDestination } = await import('./music-sources.js');
          const destinationsList = destinations.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
          const links = destinationsList.map((url) => musicDestination(url, board));
          if (links.some((link) => !link)) throw new Error(`请填写对应${name}的详情页地址，每行一条。`);
          const rest = (item.relatedSources || []).filter((entry) => !musicDestination(entry?.url, board));
          saved.relatedSources = [...distinctMusicLinks(links), ...rest].slice(0, 8);
        }
        const file = data.get('imageFile');
        if (file.size) {
          if (file.size > 10 * 1024 * 1024) throw new Error('图片大小需要在 10 MB 以内。');
          saved.imageUpload = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(new Error('无法读取图片。'));
            reader.readAsDataURL(file);
          });
        }
        const replace = data.get('replace');
        if (filled && !replacements.some((current) => current.id === replace)) {
          throw new Error('请选择当前收藏中要替换的条目。');
        }
        if (!editing && boardData.items.some((current) => current.id !== replace && (
          current.title.toLowerCase() === saved.title.toLowerCase() && (current.creator || '') === (saved.creator || '') ||
          saved.externalId && current.externalId === saved.externalId && current.source === saved.source
        ))) throw new Error('这条记录已在档案中。');
        if (isWorks && !editing) {
          const initial = data.get('initialScore');
          saved.history = initial === '' ? [] : [{ at: new Date().toISOString(), score: Number(initial), note: '' }];
        }
        const targetId = editing ? item.id : replace;
        let selections = boardData[selectionField];
        if (customSelection && !editing) {
          const ids = visible.map((current) => current.id === targetId ? saved.id : current.id);
          if (ids.length < limit && !ids.includes(saved.id)) ids.push(saved.id);
          selections = { ...selections, [limit]: ids };
        }
        const items = targetId ? boardData.items.map((current) => current.id === targetId ? saved : current) : [...boardData.items, saved];
        const next = await save(items, boardData.demo, selections);
        dialog.close();
        if (isWorks && !editing) events.get('select')?.(saved.id, saved);
        const stored = next.items.find((current) => current.id === saved.id);
        const message = editing ? '已保存修改' : '已加入档案';
        toast(stored?.image?.startsWith('http') && !stored.imageData ? `${message}。图片仍使用原站链接，可编辑并上传本地图片。` : message);
      } catch (error) {
        formError(form, error);
      } finally {
        submit.disabled = false;
      }
    });
  }

  const actions = {
    add: showSearch, manual: () => showEditor(), detail: (_, item) => showDetail(item),
    edit: (_, item) => showEditor(item, true), remove: (_, item) => confirmRemove(item),
    'confirm-remove': (_, item) => removeItem(item), close: () => dialog.close(),
    data: showData, 'clear-demo': () => clearDemo(), 'confirm-clear': () => confirmClear(), export: exportData,
    'start-own': () => clearDemo(true), 'confirm-start-own': () => confirmClear(true),
    'pick-music': showMusicPicker, 'pick-albums': showMusicPicker,
  };

  document.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-action]');
    if (!button || !boardData) return;
    const { action, id } = button.dataset;
    const handler = events.get(action) ?? actions[action];
    const item = boardData.items.find((entry) => entry.id === id);
    if (!handler || id && !item) return;
    try {
      const entry = board === 'artists' && item && ['detail', 'poster'].includes(action) ? withPortrait(item) : item;
      await handler(id, entry, button);
    } catch (error) {
      if (dialog.open) {
        let message = dialog.querySelector('.form-error');
        if (!message) {
          message = document.createElement('p');
          message.className = 'form-error';
          message.setAttribute('role', 'alert');
          dialog.querySelector('.dialog-inner').append(message);
        }
        message.textContent = error.message;
        message.hidden = false;
      } else {
        toast(error.message);
      }
    }
  });

  async function start() {
    try {
      boardData = await storage.read();
      update();
    } catch (error) {
      const target = document.querySelector('#ranking, #works-content');
      if (target) target.innerHTML = `<p class="empty" role="alert">${esc(error.message)}</p>`;
    }
  }

  return {
    start, save, update, limit, saveMusicSelection, hasMusicSelection,
    get data() { return boardData; },
    get visibleItems() { return itemsInView(); },
    on: (action, handler) => events.set(action, handler),
  };
}

export function bindRanking(app, node) {
  const manageButton = document.querySelector('#manage-button');
  let managing = false;
  let dragged = '';
  let sortPending = false;

  async function move(sourceId, targetId) {
    if (sourceId === targetId || sortPending) return;
    const visible = app.visibleItems;
    const from = visible.findIndex((item) => item.id === sourceId);
    const to = visible.findIndex((item) => item.id === targetId);
    if (from < 0 || to < 0) return;
    sortPending = true;
    try {
      if (app.hasMusicSelection()) {
        const ids = visible.map(({ id }) => id);
        ids.splice(to, 0, ...ids.splice(from, 1));
        await app.saveMusicSelection(ids);
      } else {
        const items = [...app.data.items];
        items.splice(to, 0, ...items.splice(from, 1));
        await app.save(items);
      }
      toast('已保存排名');
    } finally {
      sortPending = false;
    }
  }

  app.on('manage', () => {
    managing = !managing;
    app.update();
    if (managing) document.querySelector('#directory').scrollIntoView({ block: 'start' });
  });
  for (const [action, offset] of [['raise', -1], ['lower', 1]]) {
    app.on(action, async (id) => {
      const visible = app.visibleItems;
      const index = visible.findIndex((item) => item.id === id);
      const target = visible[index + offset];
      if (index < 0 || !target) return;
      await move(id, target.id);
      const buttons = [...node.querySelectorAll(`[data-action="${action}"]`)];
      const next = buttons.find((button) => button.dataset.id === id && !button.disabled) ?? node.querySelector('[data-action="edit"]');
      next?.focus({ preventScroll: true });
    });
  }

  node.addEventListener('dragstart', (event) => {
    const row = event.target.closest('.manage-row');
    if (!row) return;
    dragged = row.dataset.row;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', dragged);
    row.classList.add('dragging');
  });
  node.addEventListener('dragover', (event) => {
    const row = event.target.closest('.manage-row');
    if (!row || !dragged) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    node.querySelector('.drag-target')?.classList.remove('drag-target');
    row.classList.add('drag-target');
  });
  function resetDrag() {
    node.querySelector('.drag-target')?.classList.remove('drag-target');
    node.querySelector('.dragging')?.classList.remove('dragging');
    dragged = '';
  }
  node.addEventListener('dragend', resetDrag);
  node.addEventListener('drop', async (event) => {
    const row = event.target.closest('.manage-row');
    if (!row || !dragged) return;
    event.preventDefault();
    try { await move(dragged, row.dataset.row); } catch (error) { toast(error.message); } finally { resetDrag(); }
  });

  return (items) => {
    manageButton.textContent = managing ? '完成排序' : '编辑排序';
    manageButton.setAttribute('aria-pressed', String(managing));
    manageButton.hidden = items.length === 0;
    if (!managing || items.length === 0) return false;
    node.innerHTML = `<p class="manage-hint">拖动条目，或用上移和下移按钮调整名次。</p><ol class="manage-list">${items.map((item, index) => `<li class="manage-row" data-row="${esc(item.id)}" draggable="true"><strong>${rank(index)}</strong>${art(item)}<div class="manage-name">${esc(item.title)}<small>${esc(item.creator || item.genre)}</small></div><div class="manage-actions"><button class="button small" data-action="raise" data-id="${esc(item.id)}" aria-label="上移 ${esc(item.title)}" ${index === 0 ? 'disabled' : ''}>↑</button><button class="button small" data-action="lower" data-id="${esc(item.id)}" aria-label="下移 ${esc(item.title)}" ${index === items.length - 1 ? 'disabled' : ''}>↓</button>${actionButton('编辑', 'edit', item.id)}</div></li>`).join('')}</ol>`;
    return true;
  };
}

import { art, createApp, dialog, esc, latestScore, meta, openDialog, optionList, scoreText, toast, year } from '../app.js';
import { mountChart } from './chart.js';

const dashboard = document.querySelector('#works-content');
const list = document.querySelector('#tier-list');
const count = document.querySelector('#count');
const swapButton = document.querySelector('#swap-button');
const timeFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });
const tiers = [
  { key: 'S', label: 'S', range: '9–10', floor: 9 },
  { key: 'A', label: 'A', range: '8–<9', floor: 8 },
  { key: 'B', label: 'B', range: '7–<8', floor: 7 },
  { key: 'C', label: 'C', range: '5–<7', floor: 5 },
  { key: 'D', label: 'D', range: '0–<5', floor: 0 },
  { key: 'unrated', label: '—', range: '未评分' },
];
let selectedId = '';
let range = 'all';
let cleanupChart = () => {};

function tierOf(item) {
  const value = latestScore(item);
  return tiers.find((tier) => value >= tier.floor) ?? tiers.at(-1);
}

const app = createApp('works', ({ items, demo }) => {
  const selected = items.find((item) => item.id === selectedId) ?? items[0];
  selectedId = selected?.id || '';
  const scored = items.filter((item) => typeof latestScore(item) === 'number');
  count.textContent = `${items.length} 部作品${demo ? ' · 示例' : ''}`;
  swapButton.hidden = scored.length < 2;
  cleanupChart();
  cleanupChart = () => {};

  if (!selected) {
    dashboard.innerHTML = '<p class="empty">还没有作品。添加作品后即可记录评分并生成 K 线。</p>';
    list.innerHTML = '';
    return;
  }

  const history = selected.history ?? [];
  const score = latestScore(selected);
  const delta = history.length > 1 ? Number((score - history.at(-2).score).toFixed(1)) : undefined;
  dashboard.innerHTML = `<div class="work-dashboard"><section class="chart-panel" aria-labelledby="chart-title">
    <div class="chart-bar"><h2 id="chart-title">评分 K 线</h2><div class="chart-controls">
    <select class="control" id="select-work" aria-label="选择要查看的作品">${optionList(items.map((item) => [item.id, item.title]), selected.id)}</select>
    <div class="range-controls" role="group" aria-label="图表范围">${[['all', '全部'], ['30', '30 日'], ['90', '90 日']].map(([value, label]) => `<button class="button small" data-action="range" data-range="${value}" aria-pressed="${value === range}">${label}</button>`).join('')}</div></div></div>
    <canvas id="price-chart" class="chart-canvas" tabindex="0" aria-label="推荐评分蜡烛图，使用左右方向键切换日期" aria-describedby="chart-caption"></canvas>
    <p id="chart-caption" class="chart-caption" aria-live="polite"></p>
    </section><aside class="work-profile" aria-label="选中作品">
      <div class="work-profile-top">${art(selected, '', true)}<div><p class="eyebrow">${esc(selected.category || '作品')} ${year(selected) ? ` / ${esc(year(selected))}` : ''}</p>
        <h2>${esc(selected.title)}</h2>${selected.subtitle ? `<p class="work-subtitle">${esc(selected.subtitle)}</p>` : ''}
        <p class="work-data">${meta(selected.creator, selected.genre).replaceAll('</span><span>', '</span> · <span>')}</p></div></div>
      <div class="work-score-box"><p class="score-label">当前推荐指数</p><div class="work-score-line"><strong class="work-score">${scoreText(score)}</strong><span class="score-scale">/ 10</span>
      ${typeof delta === 'number' ? `<span class="score-delta ${delta < 0 ? 'negative' : ''}" title="与上次评分相比">${delta > 0 ? '+' : ''}${delta.toFixed(1)}</span>` : ''}</div></div>
      <div class="work-buttons"><button class="button score-button" data-action="score" data-id="${esc(selected.id)}">${history.length ? '更新评分' : '记录评分'}</button><button class="button" data-action="history" data-id="${esc(selected.id)}">历史</button><button class="button details-button" data-action="detail" data-id="${esc(selected.id)}">资料</button></div>
    </aside></div>`;
  cleanupChart = mountChart({ canvas: document.querySelector('#price-chart'), caption: document.querySelector('#chart-caption'), history, range });
  document.querySelector('#select-work').addEventListener('change', (event) => {
    selectedId = event.target.value;
    app.update();
    document.querySelector('#select-work').focus({ preventScroll: true });
  });

  const sorted = [...items].sort((a, b) => (latestScore(b) ?? -1) - (latestScore(a) ?? -1));
  list.innerHTML = `<div class="tier-list">${tiers.map((tier) => {
    const entries = sorted.filter((item) => tierOf(item) === tier);
    return `<section class="tier-row" data-tier="${tier.key}" aria-label="${tier.key === 'unrated' ? '未评分' : `${tier.label} 级`} info"><h3 class="tier-rank"><strong>${tier.label}</strong><small>${esc(tier.range)}</small></h3>
    ${entries.length ? `<ul class="tier-items">${entries.map((item) => `<li><button class="tier-work" data-action="select" aria-pressed="${item.id === selected.id}" data-id="${esc(item.id)}">${art(item)}<span class="tier-name">${esc(item.title)}<span class="tier-score">${scoreText(latestScore(item))}</span></span></button></li>`).join('')}</ul>` : '<p class="tier-items tier-empty">暂无作品</p>'}</section>`;
  }).join('')}</div>`;
});

app.on('select', (id) => {
  selectedId = id;
  app.update();
  dashboard.scrollIntoView({ block: 'nearest' });
  document.querySelector('#select-work')?.focus({ preventScroll: true });
});
app.on('range', (_id, _item, button) => {
  range = button.dataset.range;
  app.update();
  dashboard.querySelector(`[data-range="${range}"]`)?.focus({ preventScroll: true });
});

function bindForm(onSubmit) {
  const form = dialog.querySelector('form');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = form.querySelector('[type=submit]');
    submit.disabled = true;
    try {
      await onSubmit(new FormData(form));
      dialog.close();
    } catch (error) {
      const target = form.querySelector('.form-error');
      target.hidden = false;
      target.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  });
}

app.on('score', (_id, item) => {
  openDialog(`给《${item.title}》打分`, `<form><div class="form-grid"><label class="field">推荐指数（0–10）<input type="number" name="score" min="0" max="10" step="0.1" value="${latestScore(item) ?? ''}" required autofocus></label>
    <label class="field full">这次评分的理由<textarea name="note" maxlength="500" placeholder="选填"></textarea></label></div><p class="form-error" role="alert" hidden></p>
    <div class="dialog-actions"><button class="button" type="button" data-action="close">取消</button><button class="button primary" type="submit">记录评分</button></div></form>`);
  dialog.querySelector('input').select();
  bindForm(async (data) => {
    const entry = { at: new Date().toISOString(), score: Number(data.get('score')), note: data.get('note') };
    await app.save(app.data.items.map((current) => current.id === item.id ? { ...current, history: [...(current.history ?? []), entry] } : current));
    toast('已记录本次评分');
  });
});

app.on('history', (_id, item) => {
  const history = [...(item.history ?? [])].reverse();
  openDialog(`《${item.title}》评分历史`, `${history.length ? `<ol class="history-list">${history.map((entry) => `<li class="history-entry"><time datetime="${esc(entry.at)}">${timeFormat.format(new Date(entry.at))}</time><strong>${scoreText(entry.score)} / 10</strong>${entry.note ? `<p>${esc(entry.note)}</p>` : ''}</li>`).join('')}</ol>` : '<p class="dialog-copy">这部作品还没有评分记录。</p>'}
  <div class="dialog-actions"><button class="button primary" data-action="score" data-id="${esc(item.id)}">记录新评分</button></div>`);
});

app.on('swap', () => {
  const rated = app.data.items.filter((item) => typeof latestScore(item) === 'number');
  const options = rated.map((item) => [item.id, `${item.title} · ${scoreText(latestScore(item))}`]);
  openDialog('交换作品评分', `<p class="dialog-copy">交换两部作品的当前评分，为两部作品各追加一条历史记录。</p><form><div class="form-grid" style="margin-top:12px"><label class="field">第一部作品<select name="first">${optionList(options, rated.some((item) => item.id === selectedId) ? selectedId : rated[0].id)}</select></label>
  <label class="field">第二部作品<select name="second" required>${optionList([['', '请选择作品'], ...options])}</select></label></div><p class="form-error" role="alert" hidden></p><div class="dialog-actions"><button class="button" type="button" data-action="close">取消</button><button class="button primary" type="submit">确认交换</button></div></form>`);
  bindForm(async (data) => {
    const first = rated.find((item) => item.id === data.get('first'));
    const second = rated.find((item) => item.id === data.get('second'));
    if (!first || !second || first.id === second.id) throw new Error('请选择两部不同的作品。');
    const at = new Date().toISOString();
    const swapped = new Map([[first.id, second], [second.id, first]]);
    const items = app.data.items.map((item) => {
      const other = swapped.get(item.id);
      return other ? { ...item, history: [...item.history, { at, score: latestScore(other), note: `与《${other.title}》交换评分` }] } : item;
    });
    await app.save(items);
    toast('已交换评分并保留历史');
  });
});

app.start();

import { art, dialog, esc, openDialog } from './app.js?v=10';

// Artwork choices lead. The count and clearing support the single save action, using the shared panel and accent.
const trace = `<svg class="album-picker-trace" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
  <path pathLength="100" vector-effect="non-scaling-stroke" d="M50 2H94Q98 2 98 6V94Q98 98 94 98H6Q2 98 2 94V6Q2 2 6 2H50Z"/>
</svg>`;

export function openAlbumPicker(options) {
  return openMusicPicker({ ...options, board: 'albums' });
}

export function openMusicPicker({ board, items, selectedIds = [], limit, save }) {
  const isArtist = board === 'artists';
  const name = isArtist ? '音乐人' : '专辑';
  const unit = isArtist ? '位' : '张';
  const imageName = isArtist ? '头像' : '封面';
  const records = new Map(items.map((item) => [String(item.id), item]));
  const selected = new Set(Array.from(new Set(selectedIds.map(String))).filter((id) => records.has(id)).slice(0, limit));
  const intro = records.size < limit
    ? `收藏目前只有 ${records.size} ${unit}，补足 ${limit} ${unit}后可以保存。`
    : `点选或取消${imageName}，按选择顺序保存。`;

  openDialog(`挑选 Top ${limit} ${name}`, `<form class="album-picker">
    <div class="album-picker-bar">
      <div><p class="album-picker-count" role="status" aria-atomic="true"></p><p class="album-picker-hint" role="status"></p></div>
      <button class="button ghost small" data-picker-clear type="button">清空选择</button>
    </div>
    <ul class="album-picker-grid" aria-label="可选${name}">${[...records].map(([id, item]) => {
      const label = [item.title, isArtist ? item.subtitle || item.creator : item.creator].filter(Boolean).join(' · ');
      return `<li><button class="album-picker-tile" type="button" data-picker-id="${esc(id)}" aria-label="${esc(label)}" title="${esc(label)}" aria-pressed="${selected.has(id)}">
        ${art(item, 'album-picker-art')}
        <span class="album-picker-cover-name" aria-hidden="true">${esc(item.title)}</span>
        ${trace}<span class="album-picker-check" aria-hidden="true"></span>
      </button></li>`;
    }).join('')}</ul>
    <div class="album-picker-footer">
      <p class="form-error" role="alert" hidden></p>
      <div class="album-picker-actions">
        <button class="button ghost" data-picker-cancel type="button">取消</button>
        <button class="button primary" type="submit">保存选择</button>
      </div>
    </div>
  </form>`);

  const form = dialog.querySelector('.album-picker');
  const grid = form.querySelector('.album-picker-grid');
  const buttons = [...grid.querySelectorAll('[data-picker-id]')];
  const count = form.querySelector('.album-picker-count');
  const hint = form.querySelector('.album-picker-hint');
  const clear = form.querySelector('[data-picker-clear]');
  const cancel = form.querySelector('[data-picker-cancel]');
  const submit = form.querySelector('[type=submit]');
  const error = form.querySelector('.form-error');
  const close = dialog.querySelector('.dialog-close');
  const reducedMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  let saving = false;

  function update(message = intro) {
    for (const button of buttons) {
      const pressed = selected.has(button.dataset.pickerId);
      if (button.getAttribute('aria-pressed') !== String(pressed)) button.setAttribute('aria-pressed', String(pressed));
      if (!pressed) delete button.dataset.tracing;
    }
    const status = `已选 ${selected.size} / ${limit}`;
    if (count.textContent !== status) count.textContent = status;
    if (hint.textContent !== message) hint.textContent = message;
    clear.disabled = saving || selected.size === 0;
    cancel.disabled = close.disabled = saving;
    submit.disabled = saving || selected.size !== limit;
    submit.textContent = saving ? '正在保存…' : '保存选择';
  }

  grid.addEventListener('click', (event) => {
    const button = event.target.closest('[data-picker-id]');
    if (!button || saving) return;
    const id = button.dataset.pickerId;
    if (selected.has(id)) selected.delete(id);
    else {
      if (selected.size >= limit) {
        update(`已选满 ${limit} ${unit}，请先取消一${unit}。`);
        return;
      }
      selected.add(id);
      if (!reducedMotion?.matches) button.dataset.tracing = '';
    }
    error.hidden = true;
    update();
  });

  grid.addEventListener('animationend', (event) => {
    const tile = event.target.closest('[data-picker-id]');
    if (tile && event.animationName === 'album-picker-settle') delete tile.dataset.tracing;
  });

  clear.addEventListener('click', () => {
    if (saving) return;
    selected.clear();
    error.hidden = true;
    update();
    buttons[0]?.focus();
  });
  cancel.addEventListener('click', () => { if (!saving) dialog.close(); });

  // Dismissal cancels the draft until persistence has started.
  dialog.addEventListener('cancel', (event) => {
    if (form.isConnected && saving) event.preventDefault();
  }, { signal });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog && form.isConnected && saving) event.stopImmediatePropagation();
  }, { signal, capture: true });
  dialog.addEventListener('close', () => {
    if (!dialog.open || !form.isConnected) lifecycle.abort();
  }, { signal });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (saving || selected.size !== limit) return;
    saving = true;
    error.hidden = true;
    update();
    try {
      await save([...selected].map((id) => records.get(id).id));
      if (form.isConnected && dialog.open) dialog.close();
    } catch (problem) {
      if (form.isConnected) {
        error.textContent = problem?.message || '无法保存选择，请重试。';
        error.hidden = false;
      }
    } finally {
      saving = false;
      if (form.isConnected && dialog.open) update();
    }
  });

  update();
  (buttons[0] || cancel).focus({ preventScroll: true });
}

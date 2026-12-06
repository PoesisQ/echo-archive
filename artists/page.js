import { art, bindRanking, createApp, esc, meta, rank, year } from '../app.js?v=9';
import { setMusicSize } from '../music-navigation.js';
import { bindMusicShare } from '../share-actions.js?v=11';

const featured = document.querySelector('#featured');
const ranking = document.querySelector('#ranking');
const count = document.querySelector('#count');
let selectedId = '';

const app = createApp('artists', ({ items }) => {
  const position = Math.max(0, items.findIndex((item) => item.id === selectedId));
  const selected = items[position];
  count.textContent = `${items.length} / ${app.limit} 位`;
  featured.innerHTML = selected ? `<article class="artist-feature" aria-label="音乐人画像">
    ${art(selected, 'artist-image', true)}
    <div class="feature-copy">
    <div class="feature-info"><p class="feature-label"><span class="pill-number">NO. ${rank(position)}</span> ${position === 0 ? '榜首音乐人' : '音乐人档案'}</p>
    <h2>${esc(selected.title)}</h2>${selected.subtitle ? `<p class="feature-subtitle">${esc(selected.subtitle)}</p>` : ''}
    <p class="feature-meta">${meta(selected.creator, selected.genre, year(selected))}</p>
    ${selected.note ? `<p class="feature-note">${esc(selected.note)}</p>` : ''}
    <button class="button small" data-action="detail" data-id="${esc(selected.id)}">查看资料</button></div></div>
  </article>` : '';
  if (manage(items)) return;
  ranking.innerHTML = items.length ? `<ol class="artist-grid">${items.map((item, index) => `<li><button class="artist-entry" aria-pressed="${item.id === selected?.id}" data-action="select" data-id="${esc(item.id)}"><span class="artist-entry-portrait"><span class="rank-chip" aria-label="第 ${index + 1} 名">${rank(index)}</span>${art(item)}</span><span><span class="record-name">${esc(item.title)}</span><span class="record-meta">${esc(item.genre || item.creator)}</span></span></button></li>`).join('')}</ol>` : '<p class="empty">音乐人目录是空的。使用「添加音乐人」建立第一张档案。</p>';
});

const manage = bindRanking(app, ranking);
app.on('select', (id) => {
  selectedId = id;
  app.update();
  featured.querySelector('button')?.focus({ preventScroll: true });
  featured.scrollIntoView({ block: 'nearest' });
});
setMusicSize(app.limit);
bindMusicShare(app, 'artists');
app.start();

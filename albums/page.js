import { art, bindRanking, createApp, esc, meta, rank, year } from '../app.js?v=9';
import { setMusicSize } from '../music-navigation.js';
import { bindMusicShare } from '../share-actions.js?v=10';

const featured = document.querySelector('#featured');
const ranking = document.querySelector('#ranking');
const count = document.querySelector('#count');

const app = createApp('albums', ({ items }) => {
  const first = items[0];
  count.textContent = `${items.length} / ${app.limit} 张`;
  featured.innerHTML = first ? `<article class="album-feature" aria-label="榜首专辑">
    ${art(first, 'feature-art', true)}
    <div class="feature-copy"><p class="feature-label"><span class="pill-number">NO. 01</span> 榜首专辑</p>
    <h2>${esc(first.title)}</h2>${first.subtitle ? `<p class="feature-subtitle">${esc(first.subtitle)}</p>` : ''}
    <p class="feature-meta">${meta(first.creator, year(first), first.genre)}</p>
    ${first.note ? `<p class="feature-note">${esc(first.note)}</p>` : ''}
    <button class="button small" data-action="detail" data-id="${esc(first.id)}">查看唱片</button></div>
  </article>` : '';
  if (manage(items)) return;
  ranking.innerHTML = items.length ? `<ol class="album-grid">${items.map((item, index) => `<li class="record-card"><button class="record-open" data-action="detail" data-id="${esc(item.id)}"><span class="rank-chip" aria-label="第 ${index + 1} 名">${rank(index)}</span>${art(item)}<span class="record-name">${esc(item.title)}</span><span class="record-meta">${meta(item.creator, year(item), item.genre)}</span></button></li>`).join('')}</ol>` : '<p class="empty">唱片目录是空的。使用「添加专辑」收下第一张唱片。</p>';
});

const manage = bindRanking(app, ranking);
setMusicSize(app.limit);
bindMusicShare(app, 'albums');
app.start();

export function setMusicSize(limit) {
  const name = `Top ${limit}`;
  document.querySelector('[data-size-title]').textContent = name;
  document.title = document.title.replace(/Top 10\b/, name);

  for (const link of document.querySelectorAll('[data-music-limit]')) {
    if (Number(link.dataset.musicLimit) === limit) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }

  if (limit === 10) return;
  for (const link of document.querySelectorAll('[data-music-route]')) {
    const target = new URL(link.href);
    target.searchParams.set('limit', String(limit));
    link.href = target.href;
  }
}

const origin = 'https://songsearch.kugou.com';
const routes = { album: 'album_search', track: 'song_search_v2', artist: 'author_search' };

export async function searchKugou(kind, keyword) {
  const url = new URL(routes[kind], origin);
  url.search = new URLSearchParams({ keyword, page: 1, pagesize: 14, platform: 'WebFilter', callback: 'musicCatalog' });
  const payload = typeof document === 'undefined' ? await fetchJsonp(url) : await isolatedJsonp(url);
  if (payload?.status !== 1) throw new Error('Kugou search failed');
  const rows = payload.data?.lists ?? [];
  return Array.isArray(rows) ? rows.slice(0, 14) : [];
}

async function fetchJsonp(url) {
  const response = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(4_200) });
  const match = response.ok && (await response.text()).trim().match(/^musicCatalog\(([\s\S]*)\);?$/);
  if (!match) throw new Error('Invalid Kugou response');
  return JSON.parse(match[1]);
}

function isolatedJsonp(url) {
  // Run the provider callback in an opaque sandbox so scripts cannot access the collection.
  return new Promise((resolve, reject) => {
    const frame = document.createElement('iframe');
    frame.hidden = true;
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.setAttribute('referrerpolicy', 'no-referrer');
    const cleanup = () => {
      clearTimeout(timer);
      window.removeEventListener('message', receive);
      frame.remove();
    };
    const receive = (event) => {
      if (event.source !== frame.contentWindow || event.origin !== 'null') return;
      cleanup();
      resolve(event.data);
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Kugou search timed out'));
    }, 4_200);
    frame.srcdoc = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' ${origin}; base-uri 'none'; form-action 'none'">
      <meta name="referrer" content="no-referrer">
      <script>function musicCatalog(data) { parent.postMessage(data, '*'); }</script>
      <script src="${url.href.replaceAll('&', '&amp;')}"></script>`;
    window.addEventListener('message', receive);
    document.body.append(frame);
  });
}

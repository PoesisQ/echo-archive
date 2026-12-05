import { sharePage } from './share-codec.js?v=2';

const service = 'https://spoo.me';
const shareAddress = new URL(sharePage);
const shareCodePattern = /^[a-z0-9_-]{3,16}$/i;

function request(path, options, signal) {
  const timeout = AbortSignal.timeout(6000);
  return fetch(service + path, {
    ...options, credentials: 'omit', referrerPolicy: 'no-referrer', headers: { Accept: 'application/json' },
    signal: signal && AbortSignal.any ? AbortSignal.any([timeout, signal]) : timeout,
  });
}

export async function publishShare(target) {
  try {
    const response = await request('/', { method: 'POST', body: new URLSearchParams({ url: target }) });
    if (response.ok) {
      const address = new URL((await response.json()).short_url);
      const code = address.pathname.slice(1);
      if (address.origin.replace(/^http:/, 'https:') === service && !address.username && !address.password
        && shareCodePattern.test(code) && !address.search && !address.hash) {
        const link = new URL(sharePage);
        link.searchParams.set('s', code);
        return link.href;
      }
    }
  } catch {
    // The share dialog lets the visitor retry a failed request.
  }
  throw new Error('短链接服务暂时不可用，请稍后重试。');
}

export async function readPublishedFragment(code, signal) {
  if (!shareCodePattern.test(code)) throw new Error('短链接格式有误，请检查地址。');
  const response = await request('/api/v1/public/preview/' + code, {}, signal).catch(() => null);
  if (response?.status === 404) throw new Error('这份收藏的短链接已失效。');
  if (!response?.ok) throw new Error('暂时无法打开这份收藏，请稍后重试。');
  try {
    const preview = await response.json();
    const target = new URL(preview.destination?.url);
    if (preview.alias === code && preview.status === 'active' && target.origin === shareAddress.origin
      && target.pathname === shareAddress.pathname && !target.username && !target.password && !target.search && target.hash) {
      return target.hash;
    }
  } catch {
    // Missing destination data is treated like any other invalid share.
  }
  throw new Error('这个短链接没有关联到有效的收藏。');
}

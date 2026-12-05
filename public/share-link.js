import { makeShareUrl, snapshotForShare } from './share-codec.js?v=2';
import { musicDestination } from './music-sources.js';
import { publishShare } from './short-share.js?v=1';
import { QrCode } from './vendor/qrcodegen.js';

const maximumStoredUrl = 7200;

function condensed(snapshot, omitImages) {
  return {
    ...snapshot,
    items: snapshot.items.map((item) => {
      // Apple Music album covers are recoverable from the same catalog IDs on the share page.
      const appleAlbum = snapshot.board === 'albums' && /^https:\/\/music\.apple\.com\/(?:[a-z]{2}\/)?album\//i.test(item.url);
      const canReload = appleAlbum && /\.mzstatic\.com\//i.test(item.image);
      const image = (omitImages || canReload) && !item.image.startsWith('/media/') ? '' : item.image;
      return { ...item, image };
    }),
  };
}

function essentials(snapshot, keepDestinations) {
  return {
    ...snapshot,
    items: snapshot.items.map((item) => ({
      ...item, genre: '', subtitle: '',
      relatedSources: keepDestinations ? item.relatedSources.filter(({ url }) => musicDestination(url, snapshot.board)) : [],
    })),
  };
}

async function shareTarget(collection) {
  const snapshot = snapshotForShare(collection);
  const reduced = condensed(snapshot, true);
  const versions = [snapshot, condensed(snapshot, false), reduced, essentials(reduced, true), essentials(reduced, false)];
  for (const [index, version] of versions.entries()) {
    const target = await makeShareUrl(version).catch(() => '');
    if (target && target.length <= maximumStoredUrl) return { target, compact: index > 0 };
  }
  throw new Error('这份收藏的文字太长，请缩短条目名称后重试。');
}

export async function prepareShareLink(collection) {
  const { target, compact } = await shareTarget(collection);
  const url = await publishShare(target);
  return { url, qr: QrCode.encodeText(url, QrCode.Ecc.MEDIUM), compact };
}

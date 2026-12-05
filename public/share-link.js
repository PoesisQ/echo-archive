import { makeQrFragment, makeShareUrl, sharePage, snapshotForShare } from './share-codec.js?v=2';
import { musicDestination } from './music-sources.js';
import { QrCode, QrSegment } from './vendor/qrcodegen.js';

const prefix = `${sharePage}#`;
const prefixSegment = QrSegment.makeBytes(new TextEncoder().encode(prefix));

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

export async function prepareShareLink(collection) {
  const snapshot = snapshotForShare(collection);
  const reduced = condensed(snapshot, true);
  const versions = [snapshot, condensed(snapshot, false), reduced, essentials(reduced, true), essentials(reduced, false)];
  let previous = '';
  for (const [index, version] of versions.entries()) {
    const fragment = await makeQrFragment(version).catch(() => '');
    if (!fragment || fragment === previous) continue;
    previous = fragment;
    const segments = [prefixSegment, QrSegment.makeAlphanumeric(fragment)];
    for (const correction of [QrCode.Ecc.MEDIUM, QrCode.Ecc.LOW]) {
      try {
        const qr = QrCode.encodeSegments(segments, correction);
        return { url: prefix + fragment, qr, compact: index > 0 };
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
      }
    }
  }
  return { url: await makeShareUrl(collection), qr: null, compact: false };
}

export const sharePage = 'https://poesisq.github.io/echo-archive/share/';
const deployment = new URL('../', sharePage);
const bundledImage = /^\/media\/[\w.-]+\.(?:jpe?g|png|webp|gif|avif)$/i;
const fields = ['title', 'subtitle', 'creator', 'genre', 'date', 'image', 'source', 'url'];
const limits = [10, 15, 20, 30];
const maxName = 80;
const maxText = 300;
const maxUrl = 2048;
const maxBody = 96 * 1024;
const maxWire = 48 * 1024;
const maxFragment = 3 + Math.ceil(maxWire * 4 / 3);
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

class ShareError extends Error {}

function invalidShare() {
  return new ShareError('分享内容格式有误。请检查链接是否完整。');
}

function tooLarge() {
  return new ShareError('分享内容过长。请缩短名称，或减少过长的图片和来源链接。');
}

function text(value, limit = maxText) {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (trimmed.length <= limit) return trimmed;
  return trimmed.slice(0, limit).replace(/[\uD800-\uDBFF]$/u, '');
}

function localHost(hostname) {
  const name = hostname.replace(/\.$/, '').toLowerCase();
  if (!name.includes('.') || name.endsWith('.localhost') || name.endsWith('.local') || name.endsWith('.internal') || name.endsWith('.home.arpa')) return true;
  if (!/^\d+(?:\.\d+){3}$/.test(name)) return false;
  const [first, second] = name.split('.').map(Number);
  return first === 0 || first === 10 || first === 127 || first >= 224
    || (first === 100 && second >= 64 && second <= 127)
    || (first === 169 && second === 254)
    || (first === 172 && second >= 16 && second <= 31)
    || (first === 192 && second === 168);
}

function sensitiveParams(params) {
  for (const key of params.keys()) {
    const name = key.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (/^(?:xamz|xgoog)/.test(name)) return true;
    if (/^(?:(?:access|refresh|id|oauth|auth|session)?token|auth(?:orization|key)?|(?:api|app|access|secret|private|client|signing)?key|signature|sig|session(?:id|key)?|password|passwd|(?:client|app|api)?secret|credential(?:s)?|keypairid|policy)$/.test(name)) return true;
  }
  return false;
}

function publicUrl(value) {
  const address = typeof value === 'string' ? value.trim() : '';
  if (address.length > maxUrl || !/^https:\/\//i.test(address) || /[\u0000-\u001F\u007F]/u.test(address)) return '';
  try {
    const url = new URL(address);
    if (url.protocol !== 'https:' || url.username || url.password || localHost(url.hostname)) return '';
    const hash = url.hash.slice(1);
    const hashParams = new URLSearchParams(hash.slice(hash.indexOf('?') + 1));
    if (sensitiveParams(url.searchParams) || sensitiveParams(hashParams)) return '';
    return url.href.length <= maxUrl ? url.href : '';
  } catch {
    return '';
  }
}

function shareImage(value) {
  if (typeof value === 'string' && bundledImage.test(value)) return value;
  const address = publicUrl(value);
  if (!address) return '';
  const url = new URL(address);
  if (url.origin === deployment.origin && url.pathname.startsWith(deployment.pathname)) {
    const relativePath = url.pathname.slice(deployment.pathname.length - 1);
    if (!url.search && !url.hash && bundledImage.test(relativePath)) return relativePath;
  }
  return address;
}

function itemForShare(item) {
  const title = text(item?.title);
  if (!title) throw invalidShare();
  return {
    title,
    subtitle: text(item.subtitle),
    creator: text(item.creator),
    genre: text(item.genre),
    date: text(item.date),
    image: shareImage(item.remoteImage) || shareImage(item.image),
    source: text(item.source),
    url: publicUrl(item.url),
    relatedSources: Array.isArray(item.relatedSources) ? item.relatedSources.slice(0, 8).flatMap((entry) => {
      const url = publicUrl(entry?.url);
      return url ? [{ source: text(entry?.source, 100), url }] : [];
    }) : [],
  };
}

export function snapshotForShare({ board, limit, name, items } = {}) {
  if (!['albums', 'artists'].includes(board) || !limits.includes(limit) || !Array.isArray(items)) throw invalidShare();
  const defaultName = `${board === 'albums' ? '专辑' : '音乐人'} Top ${limit}`;
  return { board, limit, name: text(name, maxName) || defaultName, items: items.slice(0, limit).map(itemForShare) };
}

function pack(snapshot) {
  const entries = snapshot.items.map((item) => {
    const row = fields.map((field) => item[field]);
    if (item.relatedSources.length) {
      row.push(item.relatedSources.map(({ source, url }) => [source, url]));
      return row;
    }
    while (row.length > 1 && row.at(-1) === '') row.pop();
    return row;
  });
  return [snapshot.board === 'albums' ? 'a' : 'r', snapshot.limit, snapshot.name, entries];
}

function unpack(payload) {
  if (!Array.isArray(payload) || payload.length !== 4) throw invalidShare();
  const [kind, limit, name, rows] = payload;
  if (!['a', 'r'].includes(kind) || !limits.includes(limit) || typeof name !== 'string' || name.length > maxName
    || !Array.isArray(rows) || rows.length > limit) throw invalidShare();

  const items = rows.map((row) => {
    if (!Array.isArray(row) || !row.length || row.length > fields.length + 1 || row.slice(0, fields.length).some((value, index) =>
      typeof value !== 'string' || value.length > (index === 5 || index === 7 ? maxUrl : maxText))) throw invalidShare();
    const related = row[fields.length] ?? [];
    if (!Array.isArray(related) || related.length > 8 || related.some((entry) =>
      !Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== 'string' || entry[0].length > 100
      || typeof entry[1] !== 'string' || entry[1].length > maxUrl)) throw invalidShare();
    return {
      ...Object.fromEntries(fields.map((field, index) => [field, row[index] || ''])),
      relatedSources: related.map(([source, url]) => ({ source, url })),
    };
  });
  return snapshotForShare({ board: kind === 'a' ? 'albums' : 'artists', limit, name, items });
}

async function boundedBytes(stream, limit) {
  const reader = stream.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel().catch(() => {});
        throw tooLarge();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

function base64Url(bytes) {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value) {
  if (value.length % 4 === 1) throw invalidShare();
  const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
  if (binary.length > maxWire) throw tooLarge();
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

const qrAlphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function base32(bytes) {
  let value = 0;
  let bits = 0;
  let result = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      result += qrAlphabet[(value >>> bits) & 31];
    }
  }
  if (bits) result += qrAlphabet[(value << (5 - bits)) & 31];
  return result;
}

function fromBase32(source) {
  const bytes = new Uint8Array(Math.floor(source.length * 5 / 8));
  if (bytes.length > maxWire || Math.ceil(bytes.length * 8 / 5) !== source.length) throw invalidShare();
  let value = 0;
  let bits = 0;
  let index = 0;
  for (const char of source) {
    const digit = qrAlphabet.indexOf(char);
    if (digit < 0) throw invalidShare();
    value = (value << 5) | digit;
    bits += 5;
    if (bits < 8) continue;
    bits -= 8;
    bytes[index++] = (value >>> bits) & 255;
  }
  if (value & ((1 << bits) - 1)) throw invalidShare();
  return bytes;
}

function compressedInput(bytes) {
  let offset = 0;
  return new ReadableStream({
    pull(controller) {
      if (offset >= bytes.length) {
        controller.close();
        return;
      }
      const chunk = bytes.subarray(offset, offset + 2048);
      offset += chunk.byteLength;
      controller.enqueue(chunk);
    },
  });
}

async function shareWire(snapshot) {
  const bytes = encoder.encode(JSON.stringify(pack(snapshot)));
  if (bytes.length > maxBody) throw tooLarge();
  let mode = 'p';
  let wire = bytes;
  if (typeof CompressionStream === 'function' && typeof DecompressionStream === 'function') {
    try {
      const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
      const compressed = await boundedBytes(stream, maxWire);
      if (compressed.length < bytes.length) {
        mode = 'z';
        wire = compressed;
      }
    } catch {
      // The plain format remains readable without stream compression support.
    }
  }
  if (wire.length > maxWire) throw tooLarge();
  return { mode, wire };
}

export async function makeShareUrl(collection) {
  const { mode, wire } = await shareWire(snapshotForShare(collection));
  return `${sharePage}#1${mode}.${base64Url(wire)}`;
}

export async function makeQrFragment(snapshot) {
  const { mode, wire } = await shareWire(snapshot);
  return `2${mode.toUpperCase()}${base32(wire)}`;
}

export async function readShareFragment(hash) {
  const fragment = typeof hash === 'string' ? hash.replace(/^#/, '') : '';
  if (!fragment) throw new ShareError('链接缺少分享内容。');
  if (fragment.length > maxFragment) throw tooLarge();
  const match = /^1([pz])\.([\w-]+)$/.exec(fragment) || /^2([PZ])([0-9A-Z]+)$/.exec(fragment);
  if (!match) throw invalidShare();
  const compressed = match[1].toLowerCase() === 'z';
  if (compressed && typeof DecompressionStream !== 'function') {
    throw new ShareError('当前浏览器无法解压这条分享链接。请用较新的浏览器打开。');
  }
  try {
    const wire = fragment.startsWith('2') ? fromBase32(match[2]) : fromBase64Url(match[2]);
    let bytes = wire;
    if (compressed) {
      const stream = compressedInput(wire).pipeThrough(new DecompressionStream('deflate'));
      bytes = await boundedBytes(stream, maxBody);
    }
    return unpack(JSON.parse(decoder.decode(bytes)));
  } catch (error) {
    if (error instanceof ShareError) throw error;
    throw invalidShare();
  }
}

import { paletteFromPixels } from './b/palette.js';
import { coverSources, findAlternateCovers } from './share-artwork.js?v=8';

// Follow the B layout: Instrument headings, cover-derived cards, ocean texture.
const paper = '#f3f4f4';
const ink = '#232827';
const soft = '#566461';
const sans = 'DM, "Microsoft YaHei Light", "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
const serif = 'Instrument, Georgia, serif';
const fallbackTone = { color: '#abc3bf', ink: '#263c39' };
const width = 1200;
const margin = 52;
const bodyWidth = width - 2 * margin;
const gutter = 15;
const artInset = 4;
const footerHeight = 251;
const coverTimeout = 4200;
const coverConcurrency = 8;
const paletteSample = 48;
const qrQuietZone = 4;
const qrModuleSize = 5;
// Bit-packed QR codes for each public music board and collection size.
const qrMatrices = {
  'albums-10': [33, '/hD/P8E0lxBuvsOrt1oIZdup+dLsFTNFB/qqqv4BNV8AvgR6vnZqXZtvseGawTCE/dO4vy3BSSr5nQ2XM5SIvkzME0NRWNLffrvwv2AGxItxx+01lgnGJD7JBqwgiG0wnRkOsuRa+IB3XEV/mmrq0FjQ8eushw/d1lr6TuvtLNkEYjzc/udz9QA='],
  'albums-15': [33, '/tD/P8FJIdBula4Lt1sIZdulzwrsEt7xB/qqqv4Bk4QAt2nMJbJKXZtzlzr3a5EyJrvyvy3ETnGUKqgh6PjJrkzMhpg87npJpdZyvmAGyhyccTXrDWR2Kf7JBHktPrbjdnS4k+Ra+IB66sY/oIdqEFiQ8eunEd+11LdMluuPLNkExeex/orFLgA='],
  'albums-20': [33, '/lD/P8E0lxBuvsOrt1oIZduo+dLsFbNFB/qqqv4BJV8AvgR6vjJKXZttqeGawDiE/d+0Py3AZSr5nQu3M5SqrkzME0NRWNb/frvQr2AGxY8xx+C/lgnHCX7JBuxgiG1SnRkOs/Ra+IB1XEV/i/rq0FxU8euo5w/d1or6TuuNLNkEYjzc/vdz9QA='],
  'albums-30': [33, '/pD/P8FZIdBula4Lt1MIZdunzwrsEl7xB/qqqv4Bg4QAt3nMJfJqXZtDjzr3ax0yJr9+Py3GZrGUKqwB6PjqvkzMp4g87nprpdZjruAGwpiccT0pjWR0Ja7JBP1NPrbARnS4kuRa+IB66sY/qZdqEFzQ8eunsd+11OdMluuNLNkE1Oex/orFLgA='],
  'artists-10': [33, '/nz7P8EnhhBup0Ort1tYddur0/LsF/9FB/qqqv4BRkwAvmV6vir0f5tR1mgayw1A/dQxlSXApP75nFkhE5STWV/MtxZQWMIDXrv/4+GGxI71h+GvViHFK3rZBn7EqG0wsjkNs9Fa+IBufkV/neJq0FrQ8eupj4/d19KqTuv3LNkEAjzc/plz9QA='],
  'artists-15': [33, '/jz7P8EHhhBur0Ort15Ydduq0/LsF/9FB/qqqv4BZkwAvmV6vi7Uf5tD3mgawwVA/dk5FSXDhX75nNthE5SzWV/MlgZQWMIhXrv/8+GG3IY1h+BvNiHGCnrZBvrmqG0SkzkNktFa+IBsfkV/leJq0FbQ8eutr4/d14KqTuu3LNkEAjzc/olz9QA='],
  'artists-20': [33, '/jz7P8EHhhBur0Ort1NYdduoU/LsF39FB/qqqv4BVkwAvnV6vmr0f5twzmga2gVA/dG1lSXDAT75nJtBE5SReV/MlhZQWMYBXrvP+mGGzAp1h+RpdiHEhurZBriEqG0SkjkNstFa+IBufkV/hOJq0FZQ8eurr4/d1hKqTuvVLNkEIDzc/plz9QA='],
  'artists-30': [33, '/vz7P8FqMNBujC4Lt1pYddul5SrsEFLxB/qqqv4BwJcAtwjMJarUf5tf8LN3aKz2JrCxFSXGA+WUK7r3yPjySV/MIt097i63hdZv6uGGypnYMTw9bUx0D7rZBC+pHrbjeVS7ssFa+IBByMY/rg/qEF7Q8euieV+11O8cluv3LNkEluex/vTFLgA='],
};

const words = globalThis.Intl?.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'word' }) : null;
const characters = globalThis.Intl?.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
const closingMark = /^[、。，．！？；：）］｝〉》」』】〕〗〙〛”’…％]/u;
const text = (value) => String(value ?? '').replace(/\s+/gu, ' ').trim();
const segments = (value, segmenter) => segmenter ? Array.from(segmenter.segment(value), ({ segment }) => segment) : Array.from(value);

function wrapText(context, value, maxWidth, maxLines) {
  const lines = [];
  let line = '';
  const push = () => {
    if (line.trim()) lines.push(line.trim());
    line = '';
  };

  for (const token of segments(text(value), words)) {
    if (context.measureText(line + token).width <= maxWidth) {
      line += line ? token : token.trimStart();
      continue;
    }
    if (line && closingMark.test(token)) {
      const before = segments(line.trimEnd(), characters);
      const carry = [];
      while (before.length) {
        const part = before.pop();
        carry.unshift(part);
        if (!closingMark.test(part)) break;
      }
      const next = carry.join('') + token;
      if (before.length && context.measureText(next).width <= maxWidth) {
        line = before.join('');
        push();
        line = next;
        continue;
      }
    }
    push();
    if (context.measureText(token.trimStart()).width <= maxWidth) {
      line = token.trimStart();
      continue;
    }
    for (const part of segments(token, characters)) {
      if (line && context.measureText(line + part).width > maxWidth) push();
      line += part;
    }
  }
  push();
  if (lines.length <= maxLines) return lines;

  const kept = lines.slice(0, maxLines);
  const tail = segments(kept[maxLines - 1], characters);
  while (tail.length && context.measureText(`${tail.join('')}…`).width > maxWidth) tail.pop();
  kept[maxLines - 1] = `${tail.join('').trimEnd()}…`;
  return kept;
}

function writeLines(context, lines, x, y, lineHeight) {
  lines.forEach((line, index) => context.fillText(line, x, y + index * lineHeight));
}

function loadImage(source, timeout, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve(null);
    const image = new Image();
    if (/^https?:/i.test(source)) image.crossOrigin = 'anonymous';
    const finish = (result) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      image.onload = null;
      image.onerror = null;
      if (!result) image.removeAttribute('src');
      resolve(result);
    };
    const cancel = () => finish(null);
    const timer = setTimeout(cancel, timeout);
    signal?.addEventListener('abort', cancel, { once: true });
    image.onload = () => finish(image.naturalWidth && image.naturalHeight ? image : null);
    image.onerror = () => finish(null);
    image.src = source;
  });
}

async function coverArtwork(item, displayed, board, read, download, signal) {
  async function firstReadable(sources) {
    const pending = Array.from(sources, download);
    for (const request of pending) {
      const artwork = read(await request);
      if (artwork) return artwork;
    }
    return null;
  }

  const sources = coverSources(item, displayed);
  const original = await firstReadable(sources);
  if (original || signal?.aborted) return original;

  const alternates = await findAlternateCovers(item, board, { signal, exclude: sources }).catch(() => []);
  return firstReadable(alternates.filter((address) => !sources.has(address)));
}

function positionCards(items, top) {
  const count = items.length;
  const useFiveColumns = count > 16 || count === 10 || count === 15;
  const columns = useFiveColumns ? 5 : count > 4 ? 4 : Math.min(count, 2);
  const cardWidth = Math.min(432, Math.floor((bodyWidth - gutter * (columns - 1)) / columns));
  const cardHeight = Math.round(cardWidth * 16 / 9);
  const cards = [];
  let y = top;

  for (let first = 0; first < items.length; first += columns) {
    const row = items.slice(first, first + columns);
    let x = Math.floor((width - row.length * cardWidth - (row.length - 1) * gutter) / 2);
    for (const item of row) {
      cards.push({ item, x, y, cardWidth, cardHeight });
      x += cardWidth + gutter;
    }
    y += cardHeight + gutter;
  }

  return { cards, bottom: y - gutter };
}

function paintImage(context, image, x, y, drawWidth, drawHeight, focalY = .5) {
  const aspect = drawWidth / drawHeight;
  const cropWidth = Math.min(image.naturalWidth, image.naturalHeight * aspect);
  const cropHeight = cropWidth / aspect;
  const cropX = (image.naturalWidth - cropWidth) / 2;
  const cropY = (image.naturalHeight - cropHeight) * focalY;
  context.drawImage(image, cropX, cropY, cropWidth, cropHeight, x, y, drawWidth, drawHeight);
}

function readArtwork(sampler, image, focalY) {
  if (!image?.complete || !image.naturalWidth || !image.naturalHeight) return null;
  // A cover can be visible even if its pixels are unavailable to canvas.
  sampler.width = sampler.height = paletteSample;
  const sample = sampler.getContext('2d', { willReadFrequently: true });
  try {
    paintImage(sample, image, 0, 0, paletteSample, paletteSample, focalY);
    const pixels = sample.getImageData(0, 0, paletteSample, paletteSample).data;
    return { image, tone: paletteFromPixels(pixels) };
  } catch {
    return null;
  }
}

function roundedPath(context, x, y, boxWidth, boxHeight, radius) {
  context.beginPath();
  if (context.roundRect) context.roundRect(x, y, boxWidth, boxHeight, radius);
  else context.rect(x, y, boxWidth, boxHeight);
}

function drawStage(context, wave, top, bottom) {
  const stageHeight = bottom - top;
  const shade = context.createLinearGradient(0, top, 0, bottom);
  shade.addColorStop(0, paper);
  shade.addColorStop(.09, '#c8e1dd');
  shade.addColorStop(.63, '#d9e8e6');
  shade.addColorStop(.91, '#e1eeeb');
  shade.addColorStop(1, paper);
  context.fillStyle = shade;
  context.fillRect(0, top, width, stageHeight);
  if (!wave) return;

  const texture = document.createElement('canvas');
  texture.width = width;
  texture.height = Math.min(stageHeight, 630);
  const layer = texture.getContext('2d');
  paintImage(layer, wave, 0, 0, width, texture.height, .46);
  const fade = layer.createLinearGradient(0, 0, 0, texture.height);
  fade.addColorStop(0, '#0000');
  fade.addColorStop(.12, '#0004');
  fade.addColorStop(.31, '#000');
  fade.addColorStop(.56, '#000b');
  fade.addColorStop(.83, '#0003');
  fade.addColorStop(1, '#0000');
  layer.globalCompositeOperation = 'destination-in';
  layer.fillStyle = fade;
  layer.fillRect(0, 0, width, texture.height);
  context.save();
  context.globalAlpha = .4;
  context.drawImage(texture, 0, top);
  context.restore();
}

function drawCard(context, card, artwork, wave, isAlbum) {
  const { item, x, y, cardWidth, cardHeight } = card;
  const image = artwork?.image;
  const tone = artwork?.tone ?? fallbackTone;
  const square = cardWidth - 2 * artInset;
  roundedPath(context, x, y + 4, cardWidth, cardHeight, 4);
  context.fillStyle = '#36545526';
  context.fill();
  roundedPath(context, x, y, cardWidth, cardHeight, 4);
  context.fillStyle = tone.color;
  context.fill();

  if (image) {
    paintImage(context, image, x + artInset, y + artInset, square, square, isAlbum ? .5 : .38);
  } else {
    context.fillStyle = '#d4e3e0';
    context.fillRect(x + artInset, y + artInset, square, square);
    if (wave) {
      context.save();
      context.globalAlpha = .33;
      paintImage(context, wave, x + artInset, y + artInset, square, square);
      context.restore();
    }
  }

  const title = text(item.title);
  const candidates = isAlbum ? [item.creator, item.genre] : [item.subtitle, item.genre, item.creator];
  const meta = candidates.map(text).find((value) => value && value !== title);
  const titleFont = `500 ${cardWidth > 235 ? 29 : 26}px ${sans}`;
  const metaFont = `400 ${cardWidth > 235 ? 22 : 20}px ${sans}`;
  const lineHeight = cardWidth > 235 ? 34 : 30;
  const inset = cardWidth > 235 ? 13 : 11;
  const available = cardWidth - 2 * inset;
  const bottom = y + cardHeight - inset;

  context.textBaseline = 'top';
  context.fillStyle = tone.ink;
  context.font = metaFont;
  const caption = wrapText(context, meta, available, 2);
  const captionHeight = caption.length * 24;
  writeLines(context, caption, x + inset, bottom - captionHeight, 24);

  context.font = titleFont;
  const lines = wrapText(context, title, available, 3);
  writeLines(context, lines, x + inset, bottom - lines.length * lineHeight - (caption.length ? captionHeight + 4 : 0), lineHeight);
}

function drawQr(context, x, y, board, limit) {
  const [modules, base64] = qrMatrices[`${board}-${limit}`];
  const data = atob(base64);
  const edge = (modules + 2 * qrQuietZone) * qrModuleSize;
  context.fillStyle = '#fff';
  context.fillRect(x, y, edge, edge);
  context.fillStyle = '#101716';
  for (let row = 0; row < modules; row++) {
    for (let col = 0; col < modules; col++) {
      const bit = row * modules + col;
      if (data.charCodeAt(bit >> 3) & (128 >> (bit & 7))) {
        context.fillRect(x + (col + qrQuietZone) * qrModuleSize, y + (row + qrQuietZone) * qrModuleSize, qrModuleSize, qrModuleSize);
      }
    }
  }
}

function drawHeader(context, isAlbum, limit, count, nameLines) {
  const boardTitle = isAlbum ? 'Album' : 'Artist';
  context.textBaseline = 'alphabetic';
  context.textAlign = 'left';
  context.fillStyle = ink;
  context.font = `400 108px ${serif}`;
  context.fillText(boardTitle, margin, 115);
  const nextX = margin + context.measureText(boardTitle).width + 19;
  context.fillStyle = soft;
  context.font = `italic 400 108px ${serif}`;
  context.fillText(`Top ${limit}`, nextX, 115);

  context.textBaseline = 'top';
  context.font = `400 25px ${sans}`;
  writeLines(context, nameLines, margin, 129, 29);
  context.textAlign = 'right';
  context.font = `400 23px ${sans}`;
  context.fillText(`${count} / ${limit}`, width - margin, 132);
  context.textAlign = 'left';
}

function drawFooter(context, top, board, limit) {
  const pill = '做一份自己的收藏';
  const pillY = top + 83;
  context.textBaseline = 'middle';
  context.font = `400 26px ${sans}`;
  roundedPath(context, margin, pillY, context.measureText(pill).width + 36, 47, 23);
  context.fillStyle = '#e7eeec';
  context.fill();
  context.fillStyle = '#3e5753';
  context.fillText(pill, margin + 18, pillY + 23);
  context.textBaseline = 'top';
  context.font = `400 21px ${sans}`;
  context.fillStyle = soft;
  context.fillText('微信长按识别二维码', margin + 18, pillY + 58);

  const qrEdge = (qrMatrices[`${board}-${limit}`][0] + 2 * qrQuietZone) * qrModuleSize;
  const rightX = width - margin - qrEdge;
  const qrY = top + Math.floor((footerHeight - qrEdge) / 2);
  roundedPath(context, rightX - 5, qrY - 5, qrEdge + 10, qrEdge + 10, 8);
  context.fillStyle = '#fff';
  context.fill();
  context.strokeStyle = '#d8e2df';
  context.lineWidth = 1;
  context.stroke();
  drawQr(context, rightX, qrY, board, limit);
}

export async function createSharePoster({ board, limit, name, items }, displayed = new Map(), signal) {
  const isAlbum = board === 'albums';
  if (!isAlbum && board !== 'artists') throw new Error('此收藏暂不支持生成海报。');
  const selectedLimit = ['15', '20', '30'].includes(String(limit)) ? Number(limit) : 10;
  const records = (items ?? []).filter((item) => text(item?.title)).slice(0, selectedLimit);
  if (!records.length) throw new Error('收藏中至少需要一个条目。');
  const wavePromise = loadImage(new URL('./media/night-tide.png', import.meta.url).href, 1600, signal);
  await Promise.race([
    Promise.allSettled([
      document.fonts?.load('400 108px Instrument'),
      document.fonts?.load('italic 400 108px Instrument'),
      document.fonts?.load('400 26px DM'),
    ]),
    new Promise((resolve) => setTimeout(resolve, 1400)),
  ]);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('当前浏览器无法绘制海报。');
  context.font = `400 25px ${sans}`;
  const nameLines = wrapText(context, name, bodyWidth - 140, 2);
  const gridTop = 180 + Math.max(0, nameLines.length - 1) * 29;
  const layout = positionCards(records, gridTop);
  const footerY = layout.bottom + 45;
  canvas.height = footerY + footerHeight;

  context.fillStyle = paper;
  context.fillRect(0, 0, width, canvas.height);
  const wave = await wavePromise;
  signal?.throwIfAborted();
  drawStage(context, wave, gridTop - 32, footerY);
  drawHeader(context, isAlbum, selectedLimit, records.length, nameLines);

  const sampler = document.createElement('canvas');
  const read = (image) => readArtwork(sampler, image, isAlbum ? .5 : .38);
  const loaded = layout.cards.map((card) => read(displayed.get(card.item.id)));
  const downloads = new Map();
  const download = (address) => {
    if (!downloads.has(address)) downloads.set(address, loadImage(address, coverTimeout, signal));
    return downloads.get(address);
  };
  let missingCovers = 0;
  let pending = 0;
  await Promise.all(Array.from({ length: Math.min(layout.cards.length, coverConcurrency) }, async () => {
    while (!signal?.aborted && pending < layout.cards.length) {
      const index = pending++;
      const card = layout.cards[index];
      const artwork = loaded[index] || await coverArtwork(card.item, displayed.get(card.item.id), board, read, download, signal);
      if (!artwork) missingCovers += 1;
      drawCard(context, card, artwork, wave, isAlbum);
    }
  }));

  signal?.throwIfAborted();
  drawFooter(context, footerY, board, selectedLimit);

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve({ blob, missingCovers }) : reject(new Error('无法导出海报图片。')), 'image/jpeg', .92);
  });
}

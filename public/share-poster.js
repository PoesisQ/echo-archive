import { paletteFromPixels } from './music/palette.js';
import { coverSources, findAlternateCovers } from './share-artwork.js?v=9';

// Match the collection page's title, cover colors, and ocean texture.
const paper = '#f3f4f4';
const ink = '#232827';
const soft = '#566461';
const sans = 'DM, "Microsoft YaHei Light", "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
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
const qrMaxEdge = 220;
const nameLineHeight = 29;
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

function qrLayout(qr) {
  const modules = qr.size + 2 * qrQuietZone;
  const scale = Math.floor(qrMaxEdge / modules);
  const edge = modules * scale;
  return { qr, scale, edge };
}

function drawQr(context, x, y, { qr, scale, edge }) {
  context.fillStyle = '#fff';
  context.fillRect(x, y, edge, edge);
  context.fillStyle = '#101716';
  for (let row = 0; row < qr.size; row++) {
    for (let col = 0; col < qr.size; col++) {
      if (qr.getModule(col, row)) {
        context.fillRect(x + (col + qrQuietZone) * scale, y + (row + qrQuietZone) * scale, scale, scale);
      }
    }
  }
}

function drawHeader(context, isAlbum, limit, count, nameLines) {
  const boardTitle = isAlbum ? 'Album' : 'Artist';
  const headerInset = 36;
  const baseline = 72;
  context.save();
  context.textBaseline = 'alphabetic';
  context.textAlign = 'left';
  context.fillStyle = ink;
  context.font = `400 64px ${sans}`;
  context.letterSpacing = '-3px';
  context.fillText(boardTitle, headerInset, baseline);
  const nextX = headerInset + context.measureText(boardTitle).width + 24;
  context.fillStyle = soft;
  context.font = `500 20px ${sans}`;
  context.letterSpacing = '2.8px';
  context.fillText(`TOP ${limit}`, nextX, baseline);

  context.letterSpacing = '0px';
  context.textAlign = 'right';
  context.font = `400 25px ${sans}`;
  context.fillText('2026年度私选 · Echo Archive', width - headerInset, 40);
  context.font = `400 20px ${sans}`;
  context.fillText(`${count} / ${limit}`, width - headerInset, baseline);

  context.textAlign = 'left';
  context.textBaseline = 'top';
  context.font = `400 25px ${sans}`;
  writeLines(context, nameLines, headerInset, 90, nameLineHeight);
  context.restore();
}

function drawFooter(context, top, code) {
  const pill = '扫码看这份收藏';
  const pillY = top + Math.floor(footerHeight / 2) - 42;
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
  context.fillText('也能做一份自己的收藏', margin + 18, pillY + 58);

  const qrEdge = code.edge;
  const rightX = width - margin - qrEdge;
  const qrY = top + Math.floor((footerHeight - qrEdge) / 2);
  roundedPath(context, rightX - 5, qrY - 5, qrEdge + 10, qrEdge + 10, 8);
  context.fillStyle = '#fff';
  context.fill();
  context.strokeStyle = '#d8e2df';
  context.lineWidth = 1;
  context.stroke();
  drawQr(context, rightX, qrY, code);
  return { left: rightX, top: qrY, edge: qrEdge };
}

export async function createSharePoster({ board, limit, name, items }, displayed = new Map(), signal, sharing) {
  const isAlbum = board === 'albums';
  if (!isAlbum && board !== 'artists') throw new Error('此收藏暂不支持生成海报。');
  const selectedLimit = ['15', '20', '30'].includes(String(limit)) ? Number(limit) : 10;
  const records = (items ?? []).filter((item) => text(item?.title)).slice(0, selectedLimit);
  if (!records.length) throw new Error('收藏中至少需要一个条目。');
  if (!sharing) {
    const { prepareShareLink } = await import('./share-link.js?v=2');
    sharing = await prepareShareLink({ board, limit: selectedLimit, name, items: records });
  }
  const code = qrLayout(sharing.qr);
  const wavePromise = loadImage(new URL('./media/night-tide.png', import.meta.url).href, 1600, signal);
  await Promise.race([
    Promise.allSettled([
      document.fonts?.load('400 64px DM'),
      document.fonts?.load('500 20px DM'),
    ]),
    new Promise((resolve) => setTimeout(resolve, 1400)),
  ]);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('当前浏览器无法绘制海报。');
  context.font = `400 25px ${sans}`;
  const nameLines = wrapText(context, name, bodyWidth - 140, 2);
  const gridTop = 118 + nameLines.length * nameLineHeight;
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
  const { left, top, edge } = drawFooter(context, footerY, code);
  const qrArea = { left: left / width, top: top / canvas.height, width: edge / width, height: edge / canvas.height };

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve({ blob, missingCovers, shareUrl: sharing.url, qrArea }) : reject(new Error('无法导出海报图片。')), 'image/jpeg', .94);
  });
}

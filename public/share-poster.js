import { paletteFromPixels } from './music/palette.js';
import { coverSources, findAlternateCovers } from './share-artwork.js?v=9';

// Match the collection page's title, cover colors, and ocean texture.
const paper = '#f3f4f4';
const ink = '#232827';
const soft = '#566461';
const sans = 'DM, "Microsoft YaHei Light", "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
const fallbackTone = { color: '#abc3bf', ink: '#263c39' };
const width = 1200;
const margin = 40;
const bodyWidth = width - 2 * margin;
const gutter = 20;
const artInset = 4;
const coverTimeout = 4200;
const coverConcurrency = 8;
const paletteSample = 48;
const qrQuietZone = 4;
const qrMaxEdge = 220;
const headingFont = `400 104px ${sans}`;
const limitFont = `500 26px ${sans}`;
const editionFont = `400 26px ${sans}`;
const headingBaseline = 96;
const nameLineHeight = 29;
const words = globalThis.Intl?.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'word' }) : null;
const characters = globalThis.Intl?.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
const closingMark = /^[.,!?;:%)\]}、。，．！？；：）］｝〉》」』】〕〗〙〛”’…％]/u;
const openingMark = /[(\[{（［｛〈《「『【〔〖〘〚“‘]$/u;
const text = (value) => String(value ?? '').replace(/\s+/gu, ' ').trim();
const segments = (value, segmenter) => segmenter ? Array.from(segmenter.segment(value), ({ segment }) => segment) : Array.from(value);

// Keep brackets and trailing punctuation with their word, even when a long word has to split.
function breakUnits(value, segmenter, fits) {
  const units = [];
  for (const part of segments(value, segmenter)) {
    const last = units.length - 1;
    const attached = last >= 0 && (closingMark.test(part) || openingMark.test(units[last]));
    if (attached && (!fits || fits(units[last] + part))) units[last] += part;
    else units.push(part);
  }
  return units;
}

function wrapText(context, value, maxWidth, maxLines) {
  const lines = [];
  const fits = (line) => context.measureText(line).width <= maxWidth;
  let line = '';
  const push = () => {
    if (line.trim()) lines.push(line.trim());
    line = '';
  };

  for (const token of breakUnits(text(value), words)) {
    if (fits(line + token)) {
      line += line ? token : token.trimStart();
      continue;
    }
    push();
    if (fits(token.trimStart())) {
      line = token.trimStart();
      continue;
    }
    for (const part of breakUnits(token.trimStart(), characters, fits)) {
      if (line && !fits(line + part)) push();
      line += part;
    }
  }
  push();
  if (lines.length <= maxLines) return lines;

  const kept = lines.slice(0, maxLines);
  const tail = segments(kept[maxLines - 1], characters);
  while (tail.length && !fits(`${tail.join('')}…`)) tail.pop();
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
  const rowStart = Math.floor((width - columns * cardWidth - (columns - 1) * gutter) / 2);
  const cards = [];
  let y = top;

  for (let first = 0; first < items.length; first += columns) {
    const row = items.slice(first, first + columns);
    let x = rowStart;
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
  // Let the sea texture fade into the paper within the first two rows, even on a Top 30.
  const depth = Math.min(bottom - top, 680);
  const shade = context.createLinearGradient(0, top, 0, top + depth);
  shade.addColorStop(0, paper);
  shade.addColorStop(.25, '#e2e8e6');
  shade.addColorStop(.65, '#e9edeb');
  shade.addColorStop(1, paper);
  context.fillStyle = shade;
  context.fillRect(0, top, width, depth);
  if (!wave) return;

  const texture = document.createElement('canvas');
  texture.width = width;
  texture.height = depth;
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
  context.globalAlpha = .18;
  context.drawImage(texture, 0, top);
  context.restore();
}

function drawCard(context, card, artwork, wave, isAlbum) {
  const { item, x, y, cardWidth, cardHeight } = card;
  const image = artwork?.image;
  const tone = artwork?.tone ?? fallbackTone;
  const square = cardWidth - 2 * artInset;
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
  const compact = cardWidth <= 235;
  const titleFont = `500 ${compact ? 24 : 28}px ${sans}`;
  const metaFont = `400 ${compact ? 18 : 21}px ${sans}`;
  const titleLeading = compact ? 27 : 32;
  const metaLeading = compact ? 22 : 25;
  const inset = compact ? 11 : 14;
  const available = cardWidth - 2 * inset;
  const bottom = y + cardHeight - inset;

  context.textBaseline = 'top';
  context.fillStyle = tone.ink;
  context.font = metaFont;
  const caption = wrapText(context, meta, available, 2);
  const captionTop = bottom - caption.length * metaLeading;
  writeLines(context, caption, x + inset, captionTop, metaLeading);

  context.font = titleFont;
  const titleBottom = captionTop - (caption.length ? 5 : 0);
  const titleTop = y + artInset + square + inset;
  const maxLines = Math.max(1, Math.min(5, Math.floor((titleBottom - titleTop) / titleLeading)));
  const lines = wrapText(context, title, available, maxLines);
  writeLines(context, lines, x + inset, titleBottom - lines.length * titleLeading, titleLeading);
}

function qrLayout(qr) {
  const modules = qr.size + 2 * qrQuietZone;
  const scale = Math.floor(qrMaxEdge / modules);
  const edge = modules * scale;
  return { qr, scale, edge };
}

function drawQr(context, x, y, { qr, scale }) {
  // The light paper in this area provides the four-module quiet zone.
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
  context.save();
  context.textBaseline = 'alphabetic';
  context.textAlign = 'left';
  context.fillStyle = ink;
  context.font = headingFont;
  context.letterSpacing = '-5px';
  context.fillText(boardTitle, margin, headingBaseline);
  const nextX = margin + context.measureText(boardTitle).width + 24;
  context.fillStyle = soft;
  context.font = limitFont;
  context.letterSpacing = '2.8px';
  const limitLabel = `TOP ${limit}`;
  context.fillText(limitLabel, nextX, headingBaseline);
  const limitEnd = nextX + context.measureText(limitLabel).width;
  context.letterSpacing = '.6px';
  context.font = editionFont;
  context.fillText('·', limitEnd + 14, headingBaseline);
  context.fillText('2026 年度私选', limitEnd + 33, headingBaseline);

  context.letterSpacing = '0px';
  context.textAlign = 'right';
  context.font = `400 23px ${sans}`;
  if (count !== limit) context.fillText(`${count} / ${limit}`, width - margin, headingBaseline);

  context.textAlign = 'left';
  context.textBaseline = 'top';
  context.font = `400 25px ${sans}`;
  writeLines(context, nameLines, margin, headingBaseline + 16, nameLineHeight);
  context.restore();
}

function drawFooter(context, top, code, colors) {
  const qrX = width - margin - code.edge;
  const middle = top + code.edge / 2;
  context.save();
  const shade = context.createLinearGradient(0, top, 0, context.canvas.height);
  shade.addColorStop(0, paper);
  shade.addColorStop(1, '#e7ece9');
  context.fillStyle = shade;
  context.fillRect(0, top, width, context.canvas.height - top);

  // These small swatches follow the same reading order as the sleeves above.
  const swatchWidth = Math.min(22, Math.floor(240 / colors.length));
  colors.forEach((color, index) => {
    context.fillStyle = color;
    context.fillRect(margin + index * swatchWidth, Math.round(middle) - 4, swatchWidth, 8);
  });
  const invitation = '生成个人年度私选';
  context.font = `400 27px ${sans}`;
  const captionX = qrX - 16 - context.measureText(invitation).width;
  context.textAlign = 'left';
  context.textBaseline = 'middle';
  context.font = `500 32px ${sans}`;
  context.fillStyle = ink;
  context.fillText('扫码查看详情', captionX, middle - 19);
  context.font = `400 27px ${sans}`;
  context.fillStyle = soft;
  context.fillText(invitation, captionX, middle + 21);
  context.restore();

  drawQr(context, qrX, top, code);
  return { left: qrX, top, edge: code.edge };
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
      document.fonts?.load(headingFont),
      document.fonts?.load(limitFont),
    ]),
    new Promise((resolve) => setTimeout(resolve, 1400)),
  ]);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('当前浏览器无法绘制海报。');
  context.font = `400 25px ${sans}`;
  const nameLines = wrapText(context, name, bodyWidth, 2);
  const gridTop = headingBaseline + 36 + nameLines.length * nameLineHeight;
  const layout = positionCards(records, gridTop);
  const footerY = layout.bottom + gutter / 2;
  canvas.height = footerY + code.edge + gutter;

  context.fillStyle = paper;
  context.fillRect(0, 0, width, canvas.height);
  const wave = await wavePromise;
  signal?.throwIfAborted();
  drawStage(context, wave, gridTop - 32, footerY);
  drawHeader(context, isAlbum, selectedLimit, records.length, nameLines);

  const sampler = document.createElement('canvas');
  const read = (image) => readArtwork(sampler, image, isAlbum ? .5 : .38);
  const loaded = layout.cards.map((card) => read(displayed.get(card.item.id)));
  const colors = new Array(layout.cards.length);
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
      colors[index] = (artwork?.tone ?? fallbackTone).color;
      drawCard(context, card, artwork, wave, isAlbum);
    }
  }));

  signal?.throwIfAborted();
  const { left, top, edge } = drawFooter(context, footerY, code, colors);
  const qrArea = { left: left / width, top: top / canvas.height, width: edge / width, height: edge / canvas.height };

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve({ blob, missingCovers, shareUrl: sharing.url, qrArea }) : reject(new Error('无法导出海报图片。')), 'image/jpeg', .94);
  });
}

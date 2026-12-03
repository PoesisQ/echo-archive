import { localServer } from './runtime.js';

// Title and covers lead, with a single collection link in the footer.
const paper = '#f5f4ee';
const ink = '#192f30';
const soft = '#4f6865';
const teal = '#28504e';
const sans = 'DM, "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
const serif = 'Instrument, "Songti SC", "Noto Serif CJK SC", SimSun, serif';
const width = 1200;
const margin = 70;
const bodyWidth = width - 2 * margin;
const gutter = 24;
const footerHeight = 300;
const artDeadline = 5400;
const qrQuietZone = 4;
const qrModuleSize = 6;
// Bit-packed QR codes for the public album and artist boards, at 10, 15, and 20 slots.
const qrMatrices = {
  'albums-10': [33, '/hD/P8E0lxBuvsOrt1oIZdup+dLsFTNFB/qqqv4BNV8AvgR6vnZqXZtvseGawTCE/dO4vy3BSSr5nQ2XM5SIvkzME0NRWNLffrvwv2AGxItxx+01lgnGJD7JBqwgiG0wnRkOsuRa+IB3XEV/mmrq0FjQ8eushw/d1lr6TuvtLNkEYjzc/udz9QA='],
  'albums-15': [33, '/tD/P8FJIdBula4Lt1sIZdulzwrsEt7xB/qqqv4Bk4QAt2nMJbJKXZtzlzr3a5EyJrvyvy3ETnGUKqgh6PjJrkzMhpg87npJpdZyvmAGyhyccTXrDWR2Kf7JBHktPrbjdnS4k+Ra+IB66sY/oIdqEFiQ8eunEd+11LdMluuPLNkExeex/orFLgA='],
  'albums-20': [33, '/lD/P8E0lxBuvsOrt1oIZduo+dLsFbNFB/qqqv4BJV8AvgR6vjJKXZttqeGawDiE/d+0Py3AZSr5nQu3M5SqrkzME0NRWNb/frvQr2AGxY8xx+C/lgnHCX7JBuxgiG1SnRkOs/Ra+IB1XEV/i/rq0FxU8euo5w/d1or6TuuNLNkEYjzc/vdz9QA='],
  'artists-10': [33, '/nz7P8EnhhBup0Ort1tYddur0/LsF/9FB/qqqv4BRkwAvmV6vir0f5tR1mgayw1A/dQxlSXApP75nFkhE5STWV/MtxZQWMIDXrv/4+GGxI71h+GvViHFK3rZBn7EqG0wsjkNs9Fa+IBufkV/neJq0FrQ8eupj4/d19KqTuv3LNkEAjzc/plz9QA='],
  'artists-15': [33, '/jz7P8EHhhBur0Ort15Ydduq0/LsF/9FB/qqqv4BZkwAvmV6vi7Uf5tD3mgawwVA/dk5FSXDhX75nNthE5SzWV/MlgZQWMIhXrv/8+GG3IY1h+BvNiHGCnrZBvrmqG0SkzkNktFa+IBsfkV/leJq0FbQ8eutr4/d14KqTuu3LNkEAjzc/olz9QA='],
  'artists-20': [33, '/jz7P8EHhhBur0Ort1NYdduoU/LsF39FB/qqqv4BVkwAvnV6vmr0f5twzmga2gVA/dG1lSXDAT75nJtBE5SReV/MlhZQWMYBXrvP+mGGzAp1h+RpdiHEhurZBriEqG0SkjkNstFa+IBufkV/hOJq0FZQ8eurr4/d1hKqTuvVLNkEIDzc/plz9QA='],
};

const words = globalThis.Intl?.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'word' }) : null;
const characters = globalThis.Intl?.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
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

function artworkSources(item) {
  const sources = [];
  if (/^data:image\/(?:jpeg|png|webp|gif|avif);base64,[\w+/=]+$/i.test(item.imageData)) sources.push(item.imageData);
  if (/^\/media\/[\w.-]+$/.test(item.image) || (localServer && /^\/artwork\/[\w.-]+$/.test(item.image))) {
    sources.push(new URL(item.image.slice(1), import.meta.url).href);
  } else if (/^https?:\/\//i.test(item.image)) {
    sources.push(item.image);
  }
  return sources;
}

function loadImage(source, timeout) {
  return new Promise((resolve) => {
    const image = new Image();
    if (/^https?:/i.test(source)) image.crossOrigin = 'anonymous';
    const finish = (result) => {
      clearTimeout(timer);
      image.onload = null;
      image.onerror = null;
      if (!result) image.removeAttribute('src');
      resolve(result);
    };
    const timer = setTimeout(() => finish(null), timeout);
    image.onload = () => finish(image.naturalWidth && image.naturalHeight ? image : null);
    image.onerror = () => finish(null);
    image.src = source;
  });
}

async function coverImage(item, deadline) {
  for (const source of artworkSources(item)) {
    const timeLeft = deadline - performance.now();
    if (timeLeft <= 0) break;
    const image = await loadImage(source, Math.min(timeLeft, 1750));
    if (image) return image;
  }
  return null;
}

function positionCards(context, items, isAlbum, top) {
  const count = items.length;
  const columns = count <= 2 ? 1 : count <= 4 ? 2 : count <= 9 ? 3 : 4;
  const size = columns === 1 ? (count === 1 ? 940 : 604) : Math.floor((bodyWidth - gutter * (columns - 1)) / columns);
  const titleSize = columns >= 4 ? 29 : columns === 3 ? 32 : columns === 2 ? 38 : 45;
  const metaSize = columns >= 4 ? 23 : columns === 3 ? 25 : 29;
  const titleFont = `600 ${titleSize}px ${sans}`;
  const metaFont = `400 ${metaSize}px ${sans}`;
  const lineHeight = Math.ceil(titleSize * 1.3);
  const cards = [];
  let y = top;

  for (let first = 0; first < count; first += columns) {
    const row = items.slice(first, first + columns);
    let x = Math.floor((width - row.length * size - (row.length - 1) * gutter) / 2);
    let rowHeight = 0;
    for (const item of row) {
      const title = text(item.title);
      const supporting = isAlbum ? [item.creator, item.genre] : [item.subtitle, item.genre, item.creator];
      const metadata = supporting.map(text).find((entry) => entry && entry !== title);
      context.font = titleFont;
      const lines = wrapText(context, title, size, 3);
      context.font = metaFont;
      const caption = wrapText(context, metadata, size, 1);
      const labelY = y + size + 12;
      const captionY = labelY + lines.length * lineHeight + 2;
      rowHeight = Math.max(rowHeight, captionY - y + (caption.length ? metaSize + 7 : 0));
      cards.push({ item, title, x, y, size, labelY, captionY, lines, caption });
      x += size + gutter;
    }
    y += rowHeight + 28;
  }

  return { cards, bottom: y - 28, titleFont, metaFont, lineHeight };
}

function drawArtwork(context, { x, y, size, title }, image, isAlbum) {
  if (image) {
    const edge = Math.min(image.naturalWidth, image.naturalHeight);
    const left = (image.naturalWidth - edge) / 2;
    const top = (image.naturalHeight - edge) * (isAlbum ? .5 : .38);
    context.drawImage(image, left, top, edge, edge, x, y, size, size);
  } else {
    const shade = context.createLinearGradient(x, y, x + size, y + size);
    shade.addColorStop(0, '#82a39e');
    shade.addColorStop(1, teal);
    context.fillStyle = shade;
    context.fillRect(x, y, size, size);
    context.fillStyle = '#f5f4ee';
    context.font = `400 ${Math.floor(size * .25)}px ${serif}`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(segments(title, characters).slice(0, 2).join(''), x + size / 2, y + size / 2);
    context.textAlign = 'left';
    context.textBaseline = 'top';
  }
  context.strokeStyle = '#283f3c45';
  context.lineWidth = 1;
  context.strokeRect(x + .5, y + .5, size - 1, size - 1);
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

export async function createSharePoster({ board, limit, name, items }) {
  const isAlbum = board === 'albums';
  if (!isAlbum && board !== 'artists') throw new Error('此收藏暂不支持生成海报。');
  const selectedLimit = ['15', '20'].includes(String(limit)) ? Number(limit) : 10;
  const records = (items ?? []).filter((item) => text(item?.title)).slice(0, selectedLimit);
  if (!records.length) throw new Error('收藏中至少需要一个条目。');
  await Promise.race([
    Promise.allSettled([document.fonts?.load('400 72px Instrument'), document.fonts?.load('600 32px DM')]),
    new Promise((resolve) => setTimeout(resolve, 600)),
  ]);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('当前浏览器无法绘制海报。');
  const label = isAlbum ? '专辑收藏' : '音乐人收藏';
  const customName = text(name);
  const titleFont = `400 ${customName ? 74 : 85}px ${serif}`;
  context.font = titleFont;
  const titleLines = wrapText(context, customName || label, bodyWidth, 2);
  const ruleY = 79 + titleLines.length * 91 + 24;
  const layout = positionCards(context, records, isAlbum, ruleY + 32);
  const footerY = Math.max(1480, layout.bottom + 70);
  const verticalOffset = Math.floor((footerY - (layout.bottom + 70)) / 2);
  canvas.height = footerY + footerHeight;

  context.textBaseline = 'top';
  context.fillStyle = paper;
  context.fillRect(0, 0, width, canvas.height);
  context.fillStyle = soft;
  context.font = `400 26px ${sans}`;
  const section = customName && customName !== label ? `${label} · ` : '';
  context.fillText(`${section}${records.length} / ${selectedLimit} ${isAlbum ? '张' : '位'}`, margin, 46);
  context.fillStyle = ink;
  context.font = titleFont;
  writeLines(context, titleLines, margin, 82, 91);
  context.fillStyle = '#b2c3bd';
  context.fillRect(margin, ruleY, bodyWidth, 2);

  const deadline = performance.now() + artDeadline;
  let pending = 0;
  await Promise.all(Array.from({ length: Math.min(layout.cards.length, 5) }, async () => {
    while (pending < layout.cards.length) {
      const card = layout.cards[pending++];
      const image = await coverImage(card.item, deadline);
      drawArtwork(context, { ...card, y: card.y + verticalOffset }, image, isAlbum);
      context.fillStyle = ink;
      context.font = layout.titleFont;
      writeLines(context, card.lines, card.x, card.labelY + verticalOffset, layout.lineHeight);
      context.fillStyle = soft;
      context.font = layout.metaFont;
      writeLines(context, card.caption, card.x, card.captionY + verticalOffset, 0);
    }
  }));

  context.fillStyle = teal;
  context.fillRect(0, footerY, width, footerHeight);
  context.fillStyle = '#f8f8f0';
  context.font = `600 51px ${sans}`;
  context.fillText('做一份自己的收藏', margin, footerY + 95);
  context.fillStyle = '#c9dcda';
  context.font = `400 28px ${sans}`;
  context.fillText('微信长按识别二维码', margin, footerY + 168);
  const qrEdge = (qrMatrices[`${board}-${selectedLimit}`][0] + 2 * qrQuietZone) * qrModuleSize;
  drawQr(context, width - margin - qrEdge, footerY + Math.floor((footerHeight - qrEdge) / 2), board, selectedLimit);

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('无法导出海报图片。')), 'image/jpeg', .92);
  });
}

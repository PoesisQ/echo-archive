const bucketCount = 24;
const sampleSize = 56;
const palettes = new Map();
const fallback = { color: '#3b4144', ink: '#fffcf3' };
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

const linear = Array.from({ length: 256 }, (_, byte) => {
  const value = byte / 255;
  return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
});

function toLab(red, green, blue) {
  const r = linear[red], g = linear[green], b = linear[blue];
  const l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * b);
  const m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b);
  const s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b);
  return [
    .2104542553 * l + .7936177850 * m - .0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + .4505937099 * s,
    .0259040371 * l + .7827717662 * m - .8086757660 * s,
  ];
}

function linearRgb(light, a, b) {
  const l = (light + .3963377774 * a + .2158037573 * b) ** 3;
  const m = (light - .1055613458 * a - .0638541728 * b) ** 3;
  const s = (light - .0894841775 * a - 1.2914855480 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + .2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - .3413193965 * s,
    -.0041960863 * l - .7034186147 * m + 1.7076147010 * s,
  ];
}

function tone(light, a, b) {
  let rgb = linearRgb(light, a, b);
  while (rgb.some((channel) => channel < -0.001 || channel > 1.001)) {
    a *= .88;
    b *= .88;
    rgb = linearRgb(light, a, b);
  }
  const bytes = rgb.map((channel) => {
    const value = clamp(channel, 0, 1);
    return Math.round(255 * (value <= .0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - .055));
  });
  const luminance = .2126 * linear[bytes[0]] + .7152 * linear[bytes[1]] + .0722 * linear[bytes[2]];
  const lightContrast = (1.02) / (luminance + .05);
  const darkContrast = (luminance + .05) / .051;
  const ink = darkContrast > lightContrast ? '#0a0a09' : '#fffcf3';
  const color = `#${bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('')}`;
  return { color, ink };
}

export function paletteFromPixels(pixels) {
  const hues = Array.from({ length: bucketCount }, () => ({ count: 0, weight: 0, light: 0, a: 0, b: 0 }));
  const lights = [];
  let vivid = 0;
  for (let index = 0; index < pixels.length; index += 4) {
    if (pixels[index + 3] < 150) continue;
    const [light, a, b] = toLab(pixels[index], pixels[index + 1], pixels[index + 2]);
    lights.push(light);
    const chroma = Math.hypot(a, b);
    if (light < .15 || light > .965 || chroma < .023) continue;
    if (chroma > .092) vivid += 1;
    const angle = (Math.atan2(b, a) + 2 * Math.PI) % (2 * Math.PI);
    const hue = hues[Math.floor(bucketCount * angle / (2 * Math.PI))];
    const weight = Math.min(chroma, .23) ** .8;
    hue.count++;
    hue.weight += weight;
    hue.light += light * weight;
    hue.a += a * weight;
    hue.b += b * weight;
  }
  if (!lights.length) return fallback;

  const neighbor = (index, offset) => hues[(index + offset + bucketCount) % bucketCount];
  const strength = (index) => [0, -1, 1].reduce((total, offset) => total + neighbor(index, offset).weight * (offset === 0 ? 1 : .8), 0);
  const best = hues.reduce((current, _hue, index) => strength(index) > strength(current) ? index : current, 0);
  const grouped = [-1, 0, 1].map((offset) => neighbor(best, offset));
  const coverage = grouped.reduce((total, hue) => total + hue.count, 0) / lights.length;
  const average = (field) => grouped.reduce((total, hue) => total + hue[field], 0);
  const weight = average('weight');

  // A color needs a meaningful area or a clearly vivid accent. Otherwise pick a gray by tonal balance.
  if (weight) {
    const a = average('a') / weight;
    const b = average('b') / weight;
    const chroma = Math.hypot(a, b);
    const dominant = coverage > .27 || coverage > .13 && chroma > .038;
    const distinctive = coverage > .045 && chroma > .07 && vivid / lights.length > .035;
    if (dominant || distinctive) {
      const boost = clamp(chroma * 1.08, .035, .165) / chroma;
      return tone(clamp(average('light') / weight, .28, .84), a * boost, b * boost);
    }
  }

  lights.sort((a, b) => a - b);
  const at = (fraction) => lights[Math.floor((lights.length - 1) * fraction)];
  const middle = .28 * at(.25) + .45 * at(.5) + .27 * at(.76);
  return tone(clamp(middle, .24, .91), 0, 0);
}

function readImage(image) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = sampleSize;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const crop = Math.min(image.naturalWidth, image.naturalHeight);
  const left = (image.naturalWidth - crop) / 2;
  const top = (image.naturalHeight - crop) * .4;
  context.drawImage(image, left, top, crop, crop, 0, 0, sampleSize, sampleSize);
  return paletteFromPixels(context.getImageData(0, 0, sampleSize, sampleSize).data);
}

function colorFromImage(image) {
  try {
    return Promise.resolve(readImage(image));
  } catch {
    // The picture can remain visible when the CDN allows display but declines pixel access.
    if (!image.currentSrc.startsWith('https:')) return Promise.resolve(fallback);
    return new Promise((resolve) => {
      const readable = new Image();
      const timeout = setTimeout(() => resolve(fallback), 4500);
      readable.crossOrigin = 'anonymous';
      readable.onload = () => {
        clearTimeout(timeout);
        try { resolve(readImage(readable)); } catch { resolve(fallback); }
      };
      readable.onerror = () => {
        clearTimeout(timeout);
        resolve(fallback);
      };
      readable.src = image.currentSrc;
    });
  }
}

export function applyPalette(card, apply) {
  const image = card.querySelector('img');
  if (!image) return;
  const loaded = () => {
    if (!image.naturalWidth) return;
    const address = image.currentSrc;
    if (!palettes.has(address)) palettes.set(address, colorFromImage(image));
    palettes.get(address).then(apply);
  };
  if (image.complete) loaded();
  else image.addEventListener('load', loaded, { once: true });
}

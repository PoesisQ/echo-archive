import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const input = process.argv[2];
if (!input) throw new Error('Usage: node scripts/stage-works.mjs <deployment-checkout>');
const destination = resolve(input);
const relativeDestination = relative(root, destination);
if (!relativeDestination || (!isAbsolute(relativeDestination) && !relativeDestination.split(/[\\/]/).includes('..'))) {
  throw new Error('Choose a deployment checkout outside the source workspace.');
}

const source = join(root, 'public');
const samples = JSON.parse(await readFile(join(source, 'data', 'works.json'), 'utf8'));
const artwork = [...new Set(samples.map((sample) => sample.image))];
if (!artwork.every((path) => /^\/media\/work-[\w-]+\.jpg$/.test(path))) {
  throw new Error('Only bundled work covers can be staged.');
}

const files = [
  'album-selection.js', 'app.js', 'bangumi.js', 'browser-store.js', 'markup.js', 'runtime.js', 'style.css',
  'works/index.html', 'works/style.css', 'works/page.js', 'works/chart.js', 'data/works.json',
  'fonts/dm-sans.woff2', 'fonts/instrument.woff2', 'fonts/instrument-italic.woff2',
  'fonts/DM-Sans-OFL.txt', 'fonts/Instrument-Serif-OFL.txt',
  ...artwork.map((path) => path.slice(1)),
];
await Promise.all(files.map(async (path) => {
  const target = join(destination, path);
  await mkdir(dirname(target), { recursive: true });
  await copyFile(join(source, path), target);
}));

await writeFile(join(destination, '.nojekyll'), '');
await writeFile(join(destination, 'index.html'), `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="refresh" content="0; url=./works/">
  <title>作品指数</title>
</head>
<body><a href="./works/">打开作品指数</a></body>
</html>
`);
console.log(`Staged ${files.length + 2} files in ${destination}`);

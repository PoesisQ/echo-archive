import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStore, RequestError } from './lib/store.mjs';

const publicPath = fileURLToPath(new URL('./public/', import.meta.url));
const dataPath = process.env.ECHO_DATA_DIR ? resolve(process.env.ECHO_DATA_DIR) : fileURLToPath(new URL('./data/', import.meta.url));
const store = createStore(dataPath, publicPath);
const boards = new Set(['albums', 'artists', 'works']);
const host = '127.0.0.1';
const port = Number(process.env.PORT ?? 4173);
const mime = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif',
  '.avif': 'image/avif', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.json': 'application/json; charset=utf-8',
};

function json(response, status, value) {
  response.writeHead(status, { 'content-type': mime['.json'], 'cache-control': 'no-store' });
  response.end(JSON.stringify(value));
}

async function requestBody(request) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 20 * 1024 * 1024) throw new RequestError(413, '提交的内容太大。');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new RequestError(400, '无法读取提交的数据。');
  }
}

async function serveFile(request, response, root, name) {
  const file = resolve(root, name);
  if (!file.startsWith(`${resolve(root)}${sep}`)) throw new RequestError(404, '找不到这个页面。');
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) throw new RequestError(404, '找不到这个文件。');
  response.writeHead(200, {
    'content-type': mime[extname(file).toLowerCase()] ?? 'application/octet-stream',
    'content-length': info.size,
    'cache-control': name.startsWith('media/') || name.startsWith('fonts/') || root === store.artworkPath ? 'public, max-age=3600' : 'no-cache',
  });
  if (request.method === 'HEAD') return response.end();
  createReadStream(file).on('error', () => response.destroy()).pipe(response);
}

const server = createServer(async (request, response) => {
  response.setHeader('x-content-type-options', 'nosniff');
  response.setHeader('referrer-policy', 'no-referrer');
  try {
    if (!new Set([`${host}:${server.address().port}`, `localhost:${server.address().port}`]).has(request.headers.host)) {
      throw new RequestError(403, '请通过本机地址打开。');
    }
    const url = new URL(request.url, `http://${request.headers.host}`);
    const path = decodeURIComponent(url.pathname);
    const [, namespace, resource, identifier] = path.split('/');
    if (namespace === 'api') {
      if (resource === 'boards' && boards.has(identifier)) {
        if (request.method === 'GET') return json(response, 200, store.read(identifier));
        if (request.method === 'PUT') {
          if (request.headers.origin && request.headers.origin !== url.origin) throw new RequestError(403, '请在榜单页面内保存。');
          if (!request.headers['content-type']?.startsWith('application/json')) throw new RequestError(415, '提交内容需要使用 JSON。');
          return json(response, 200, await store.write(identifier, await requestBody(request)));
        }
      }
      if (resource === 'search' && boards.has(identifier) && request.method === 'GET') {
        const query = url.searchParams.get('q')?.trim().slice(0, 300);
        if (!query) throw new RequestError(400, '请填写关键词或条目链接。');
        if (identifier === 'works') {
          const { searchBangumi } = await import('./lib/bangumi.mjs');
          return json(response, 200, await searchBangumi({ query, category: url.searchParams.get('category') }));
        }
        const { searchMusic } = await import('./lib/music.mjs');
        return json(response, 200, await searchMusic({ query, type: identifier === 'albums' ? 'album' : 'artist', source: url.searchParams.get('source') || 'all' }));
      }
      throw new RequestError(404, '找不到这个数据接口。');
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') throw new RequestError(405, '此操作不可用。');
    if (path === '/runtime.js') {
      response.writeHead(200, { 'content-type': mime['.js'], 'cache-control': 'no-cache' });
      return response.end(request.method === 'HEAD' ? undefined : 'export const localServer = true;');
    }
    const legacyBoard = /^\/b\/(albums|artists)(?:\/index\.html|\/)?$/.exec(path)?.[1];
    if (legacyBoard || path === '/' || boards.has(namespace) && path === `/${namespace}`) {
      const destination = legacyBoard ? `/${legacyBoard}/` : path === '/' ? '/albums/' : `${path}/`;
      response.writeHead(302, { location: destination + url.search });
      return response.end();
    }
    if (namespace === 'artwork') return await serveFile(request, response, store.artworkPath, path.slice('/artwork/'.length));
    return await serveFile(request, response, publicPath, path.slice(1) + (path.endsWith('/') ? 'index.html' : ''));
  } catch (error) {
    if (!(error instanceof RequestError)) console.error(error);
    if (!response.headersSent) return json(response, error.status ?? 500, error.status ? error.message : '暂时无法完成请求。请稍后重试或手动填写。');
    response.end();
  }
});

server.listen(port, host, () => {
  const base = `http://${host}:${server.address().port}`;
  console.log(`回声档案 ECHO ARCHIVE\n专辑榜单 ${base}/albums/\n音乐人榜 ${base}/artists/\n作品指数 ${base}/works/`);
});

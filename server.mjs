import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deleteLevel, isCollisionBody, isDataBody, readData, writeData, isMapBody, levelPath, listLevels, orderLevels, readCollision, renameLevel, writeCollision, writeLevel } from './maps-api.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)));
const distDir = path.join(root, 'dist');
const assetRoot = path.join(root, 'assets');

const types = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

function inside(parent, file) {
  const rel = path.relative(parent, file);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function sendFile(res, file, { cache, type }) {
  const stat = fs.statSync(file);
  res.writeHead(200, {
    'Content-Type': type ?? types[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': cache,
  });
  fs.createReadStream(file).pipe(res);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function resolveSafe(parent, rel) {
  const file = path.resolve(parent, rel);
  if (!inside(parent, file)) return null;
  return file;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const pathname = decodeURIComponent(url.pathname);

    if (pathname === '/__levels' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(listLevels()));
      return;
    }

    if (pathname === '/__levels' && req.method === 'POST') {
      const data = JSON.parse(await readBody(req));
      const levels = orderLevels(data?.ids);
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(levels));
      return;
    }

    if (pathname === '/__data') {
      const name = url.searchParams.get('name') ?? '';
      if (req.method === 'GET') {
        const data = readData(name);
        if (!data) {
          res.writeHead(404, { 'Content-Type': 'text/plain' }).end('no such data');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(data));
        return;
      }
      if (req.method === 'POST') {
        const data = JSON.parse(await readBody(req));
        if (!isDataBody(name, data)) {
          res.writeHead(400, { 'Content-Type': 'text/plain' }).end('invalid data');
          return;
        }
        writeData(name, data);
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end('{"ok":true}');
        return;
      }
      res.writeHead(405).end('method not allowed');
      return;
    }

    if (pathname === '/__collision') {
      if (req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(readCollision()));
        return;
      }
      if (req.method === 'POST') {
        const data = JSON.parse(await readBody(req));
        if (!isCollisionBody(data)) {
          res.writeHead(400, { 'Content-Type': 'text/plain' }).end('invalid collision');
          return;
        }
        writeCollision(data);
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end('{"ok":true}');
        return;
      }
      res.writeHead(405).end('method not allowed');
      return;
    }

    if (pathname === '/__map') {
      const id = url.searchParams.get('id') || 'town';
      const file = levelPath(id);
      if (!file) {
        res.writeHead(400).end('bad id');
        return;
      }
      if (req.method === 'GET') {
        if (!fs.existsSync(file)) {
          res.writeHead(404, { 'Content-Type': 'application/json' }).end('null');
          return;
        }
        sendFile(res, file, { cache: 'no-store', type: 'application/json; charset=utf-8' });
        return;
      }
      if (req.method === 'DELETE') {
        try {
          const levels = deleteLevel(id);
          res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify(levels));
        } catch (err) {
          const message = err instanceof Error ? err.message : 'bad id';
          res.writeHead(message === 'missing' ? 404 : 400).end(message);
        }
        return;
      }
      if (req.method === 'POST' && url.searchParams.get('rename')) {
        try {
          const levels = renameLevel(id, url.searchParams.get('rename') || '');
          res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify(levels));
        } catch (err) {
          const message = err instanceof Error ? err.message : 'bad id';
          const status = message === 'exists' ? 409 : message === 'missing' ? 404 : 400;
          res.writeHead(status).end(message);
        }
        return;
      }
      if (req.method === 'POST') {
        const data = JSON.parse(await readBody(req));
        if (!isMapBody(data)) {
          res.writeHead(400, { 'Content-Type': 'text/plain' }).end('invalid map');
          return;
        }
        writeLevel(id, data);
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end('{"ok":true}');
        return;
      }
      res.writeHead(405).end('method not allowed');
      return;
    }

    if (pathname.startsWith('/assets/')) {
      const file = resolveSafe(assetRoot, pathname.slice('/assets/'.length));
      if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
        res.writeHead(404).end('not found');
        return;
      }
      sendFile(res, file, { cache: 'public, max-age=86400' });
      return;
    }

    const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const bundled = resolveSafe(distDir, rel);
    if (bundled && fs.existsSync(bundled) && fs.statSync(bundled).isFile()) {
      const hashed = rel.startsWith('bundle/');
      sendFile(res, bundled, { cache: hashed ? 'public, max-age=31536000, immutable' : 'no-cache' });
      return;
    }

    if (path.extname(pathname)) {
      res.writeHead(404).end('not found');
      return;
    }
    sendFile(res, path.join(distDir, 'index.html'), { cache: 'no-cache' });
  } catch {
    if (!res.headersSent) res.writeHead(500).end('error');
  }
});

const port = Number(process.env.PORT) || 3000;
server.listen(port, '0.0.0.0', () => {
  console.log(`ZombieTown listening on ${port}`);
});

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)));
const distDir = path.join(root, 'dist');
const assetRoot = path.join(root, 'assets');
const mapFile = path.join(root, 'maps', 'town.json');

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

    if (pathname === '/__map') {
      if (req.method === 'GET') {
        if (!fs.existsSync(mapFile)) {
          res.writeHead(404, { 'Content-Type': 'application/json' }).end('null');
          return;
        }
        sendFile(res, mapFile, { cache: 'no-store', type: 'application/json; charset=utf-8' });
        return;
      }
      if (req.method === 'POST') {
        const data = JSON.parse(await readBody(req));
        if (data?.version !== 1 || typeof data.cols !== 'number' || !data.vertices) {
          res.writeHead(400, { 'Content-Type': 'text/plain' }).end('invalid map');
          return;
        }
        fs.mkdirSync(path.dirname(mapFile), { recursive: true });
        const tmp = `${mapFile}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(data));
        fs.renameSync(tmp, mapFile);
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

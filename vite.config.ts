import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { deleteLevel, isCollisionBody, isDataBody, readData, writeData, isMapBody, levelPath, listLevels, orderLevels, readCollision, renameLevel, writeCollision, writeLevel } from './maps-api.mjs';

const assetRoot = path.resolve('assets');

function contentType(file: string): string {
  if (file.endsWith('.png')) return 'image/png';
  if (file.endsWith('.webp')) return 'image/webp';
  if (file.endsWith('.json')) return 'application/json';
  if (file.endsWith('.wav')) return 'audio/wav';
  if (file.endsWith('.html')) return 'text/html';
  return 'application/octet-stream';
}

function devFiles(): Plugin {
  const handle = (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, next: () => void) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const pathname = url.pathname;
    if (pathname === '/__levels' && req.method === 'GET') {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify(listLevels()));
      return;
    }
    if (pathname === '/__levels' && req.method === 'POST') {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
      req.on('end', () => {
        try {
          const data: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          const ids = data && typeof data === 'object' && Array.isArray((data as { ids?: unknown }).ids)
            ? (data as { ids: unknown[] }).ids
            : null;
          const levels = orderLevels(ids);
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(levels));
        } catch {
          res.statusCode = 400;
          res.end('bad order');
        }
      });
      return;
    }
    if (pathname === '/__data') {
      const name = url.searchParams.get('name') ?? '';
      if (req.method === 'GET') {
        const data = readData(name);
        res.statusCode = data ? 200 : 404;
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        res.end(JSON.stringify(data));
        return;
      }
      if (req.method === 'POST') {
        const chunks: Buffer[] = [];
        req.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        req.on('end', () => {
          try {
            const data: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            if (!isDataBody(name, data)) throw new Error('invalid data');
            writeData(name, data);
            res.setHeader('Content-Type', 'application/json');
            res.end('{"ok":true}');
          } catch {
            res.statusCode = 400;
            res.end('invalid data');
          }
        });
        return;
      }
    }
    if (pathname === '/__collision' && req.method === 'GET') {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify(readCollision()));
      return;
    }
    if (pathname === '/__collision' && req.method === 'POST') {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
      req.on('end', () => {
        try {
          const data: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (!isCollisionBody(data)) {
            res.statusCode = 400;
            res.end('invalid collision');
            return;
          }
          writeCollision(data as Record<string, { x0: number; y0: number; x1: number; y1: number }[]>);
          res.setHeader('Content-Type', 'application/json');
          res.end('{"ok":true}');
        } catch {
          res.statusCode = 400;
          res.end('bad json');
        }
      });
      return;
    }
    if (pathname === '/__map') {
      const id = url.searchParams.get('id') || 'town';
      const file = levelPath(id);
      if (!file) {
        res.statusCode = 400;
        res.end('bad id');
        return;
      }
      if (req.method === 'GET') {
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        if (!fs.existsSync(file)) {
          res.statusCode = 404;
          res.end('null');
          return;
        }
        fs.createReadStream(file).pipe(res);
        return;
      }
      if (req.method === 'DELETE') {
        try {
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(deleteLevel(id)));
        } catch (err) {
          res.statusCode = err instanceof Error && err.message === 'missing' ? 404 : 400;
          res.end(err instanceof Error ? err.message : 'bad id');
        }
        return;
      }
      if (req.method === 'POST' && url.searchParams.get('rename')) {
        try {
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(renameLevel(id, url.searchParams.get('rename') ?? '')));
        } catch (err) {
          const message = err instanceof Error ? err.message : 'bad id';
          res.statusCode = message === 'exists' ? 409 : message === 'missing' ? 404 : 400;
          res.end(message);
        }
        return;
      }
      if (req.method === 'POST') {
        const chunks: Buffer[] = [];
        req.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        req.on('end', () => {
          try {
            const data: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            if (!isMapBody(data)) {
              res.statusCode = 400;
              res.end('invalid map');
              return;
            }
            writeLevel(id, data);
            res.setHeader('Content-Type', 'application/json');
            res.end('{"ok":true}');
          } catch {
            res.statusCode = 400;
            res.end('bad json');
          }
        });
        return;
      }
    }
    if (pathname.startsWith('/assets/')) {
      const rel = decodeURIComponent(pathname.slice('/assets/'.length));
      const file = path.normalize(path.join(assetRoot, rel));
      if (!file.startsWith(assetRoot) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.statusCode = 404;
        res.end('not found');
        return;
      }
      res.setHeader('Content-Type', contentType(file));
      fs.createReadStream(file).pipe(res);
      return;
    }
    next();
  };
  return {
    name: 'zombietown-dev-files',
    configureServer(server) {
      server.middlewares.use(handle);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handle);
    },
  };
}

export default defineConfig({
  plugins: [devFiles()],
  // The tileset is served from /assets. Keep the JS/CSS bundle on another path.
  build: { assetsDir: 'bundle' },
  // Saving from the game editor rewrites data/*.json; the page already has the edit, so no reload.
  server: { port: 5173, strictPort: false, watch: { ignored: ['**/data/**'] } },
  preview: { host: '0.0.0.0', port: Number(process.env.PORT) || 4173 },
});

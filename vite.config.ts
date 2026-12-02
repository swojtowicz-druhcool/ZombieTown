import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';

const mapFile = path.resolve('maps/town.json');
const assetRoot = path.resolve('assets');

function contentType(file: string): string {
  if (file.endsWith('.png')) return 'image/png';
  if (file.endsWith('.json')) return 'application/json';
  if (file.endsWith('.html')) return 'text/html';
  return 'application/octet-stream';
}

function devFiles(): Plugin {
  const handle = (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, next: () => void) => {
    const url = (req.url ?? '').split('?')[0] ?? '';
    if (url === '/__map') {
      if (req.method === 'GET') {
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        if (!fs.existsSync(mapFile)) {
          res.statusCode = 404;
          res.end('null');
          return;
        }
        fs.createReadStream(mapFile).pipe(res);
        return;
      }
      if (req.method === 'POST') {
        const chunks: Buffer[] = [];
        req.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        req.on('end', () => {
          try {
            const text = Buffer.concat(chunks).toString('utf8');
            const data = JSON.parse(text) as { version?: number; cols?: number; vertices?: unknown };
            if (data.version !== 1 || typeof data.cols !== 'number' || !data.vertices) {
              res.statusCode = 400;
              res.end('invalid map');
              return;
            }
            fs.mkdirSync(path.dirname(mapFile), { recursive: true });
            const tmp = mapFile + '.tmp';
            fs.writeFileSync(tmp, JSON.stringify(data));
            fs.renameSync(tmp, mapFile);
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
    if (url.startsWith('/assets/')) {
      const rel = decodeURIComponent(url.slice('/assets/'.length));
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
  server: { port: 5173, strictPort: false },
  preview: { host: '0.0.0.0', port: Number(process.env.PORT) || 4173 },
});

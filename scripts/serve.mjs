#!/usr/bin/env node
// Zero-dependency local server mirroring Cloudflare Pages routing:
// - 308 redirects /index.html -> / and /<name>.html -> /<name> (preserving query string)
// - Serves extensionless /<name> from <name>.html
// - Serves 404.html with HTTP 404 on unmatched routes
// - Supports HEAD and HTTP Range (206 Partial Content) for MP4 video scrubbing
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.argv[2]) || 8000;
const HOST = '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.woff2': 'font/woff2',
};

const safeResolve = rel => {
  const full = resolve(ROOT, '.' + rel);
  if (full !== ROOT && !full.startsWith(ROOT + sep)) return null;
  return full;
};

const isFile = p => {
  try {
    return !!p && statSync(p).isFile();
  } catch {
    return false;
  }
};

const sendFile = (req, res, filePath, status = 200) => {
  const st = statSync(filePath);
  const size = st.size;
  const type = MIME[extname(filePath).toLowerCase()] || 'application/octet-stream';
  const headers = {
    'Content-Type': type,
    'Accept-Ranges': 'bytes',
  };

  const range = req.headers.range;
  if (status === 200 && range && req.method === 'GET') {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (m) {
      let start = m[1] === '' ? 0 : Number(m[1]);
      let end = m[2] === '' ? size - 1 : Number(m[2]);
      if (m[1] === '' && m[2] !== '') {
        const suffix = Number(m[2]);
        start = Math.max(0, size - suffix);
        end = size - 1;
      }
      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= size) {
        res.writeHead(416, { 'Content-Range': `bytes */${size}` });
        res.end();
        return;
      }
      end = Math.min(end, size - 1);
      res.writeHead(206, {
        ...headers,
        'Content-Range': `bytes ${start}-${end}/${size}`,
        'Content-Length': end - start + 1,
      });
      createReadStream(filePath, { start, end }).pipe(res);
      return;
    }
  }

  headers['Content-Length'] = size;
  res.writeHead(status, headers);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  createReadStream(filePath).pipe(res);
};

const send404 = (req, res) => {
  const notFound = join(ROOT, '404.html');
  if (isFile(notFound)) {
    sendFile(req, res, notFound, 404);
    return;
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not Found');
};

const server = createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }

  let url;
  try {
    url = new URL(req.url || '/', `http://${HOST}:${PORT}`);
  } catch {
    res.writeHead(400);
    res.end('Bad Request');
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400);
    res.end('Bad Request');
    return;
  }

  const search = url.search || '';

  // Cloudflare Pages Pretty URLs: 308 redirect /index.html -> / and /<name>.html -> /<name>
  if (pathname === '/index.html') {
    res.writeHead(308, { Location: '/' + search });
    res.end();
    return;
  }

  const htmlExtMatch = /^\/([^/]+)\.html$/.exec(pathname);
  if (htmlExtMatch && htmlExtMatch[1] !== '404') {
    const targetFile = join(ROOT, htmlExtMatch[1] + '.html');
    if (isFile(targetFile)) {
      res.writeHead(308, { Location: '/' + htmlExtMatch[1] + search });
      res.end();
      return;
    }
  }

  if (pathname === '/') {
    const idx = join(ROOT, 'index.html');
    if (isFile(idx)) {
      sendFile(req, res, idx, 200);
      return;
    }
  }

  // Extensionless root HTML route (e.g., /car -> car.html)
  const cleanMatch = /^\/([^/.]+)$/.exec(pathname);
  if (cleanMatch && cleanMatch[1] !== '404') {
    const htmlFile = join(ROOT, cleanMatch[1] + '.html');
    if (isFile(htmlFile)) {
      sendFile(req, res, htmlFile, 200);
      return;
    }
  }

  const candidate = safeResolve(pathname);
  if (candidate && existsSync(candidate) && isFile(candidate)) {
    sendFile(req, res, candidate, 200);
    return;
  }

  send404(req, res);
});

server.listen(PORT, HOST, () => {
  console.log(`Serving ${ROOT} at http://${HOST}:${PORT} (Cloudflare Pages pretty URLs)`);
});

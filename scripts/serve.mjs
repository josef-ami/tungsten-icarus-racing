#!/usr/bin/env node
// Zero-dependency local server mirroring Cloudflare Pages routing + functions/_middleware.js:
// - 308 redirects /index.html -> /, /<path>.html -> /<path>, and non-root trailing slashes -> stripped
// - Serves extensionless /<path> from <path>.html (including nested /builds/talos, /guides/gg-diagram, /log/<slug>)
// - Returns HTTP 404 for internal repo tooling (/tests/, /scripts/, /private/, /.github/, /functions/, /README.md)
// - Implements proactive Accept: text/markdown content negotiation + Vary / Link / Content-Signal / X-Markdown-Tokens
// - Supports HEAD and HTTP Range (206 Partial Content) for MP4 video scrubbing
import { createServer } from 'node:http';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.argv[2]) || 8000;
const HOST = '127.0.0.1';
const PROD_ORIGIN = 'https://tungstenicarus.pages.dev';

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

const BLOCKED_PREFIXES = ['/tests/', '/scripts/', '/private/', '/.github/', '/functions/'];
const BLOCKED_EXACT = new Set(['/README.md', '/.gitignore', '/.nojekyll', '/_routes.json']);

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

function prefersMarkdown(acceptHeader) {
  if (!acceptHeader || !/text\/markdown/i.test(acceptHeader)) return false;
  let mdQ = -1;
  let htmlQ = -1;
  for (const part of acceptHeader.split(',')) {
    const [rawType, ...params] = part.trim().split(';');
    const type = rawType.trim().toLowerCase();
    let q = 1;
    for (const p of params) {
      const m = /^q\s*=\s*([0-9.]+)$/i.exec(p.trim());
      if (m) q = Number(m[1]);
    }
    if (type === 'text/markdown') mdQ = Math.max(mdQ, q);
    if (type === 'text/html' || type === 'application/xhtml+xml') htmlQ = Math.max(htmlQ, q);
  }
  return mdQ > 0 && mdQ >= htmlQ;
}

const sendFile = (req, res, filePath, status = 200, extraHeaders = {}) => {
  const st = statSync(filePath);
  const size = st.size;
  const ext = extname(filePath).toLowerCase();
  let type = MIME[ext] || 'application/octet-stream';
  if (filePath.endsWith('feed.xml')) type = 'application/atom+xml; charset=utf-8';
  if (filePath.endsWith('feed.json')) type = 'application/feed+json; charset=utf-8';
  const headers = {
    'Content-Type': type,
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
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
    sendFile(req, res, notFound, 404, { 'X-Robots-Tag': 'noindex, nofollow' });
    return;
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Robots-Tag': 'noindex, nofollow' });
  res.end('Not Found');
};

const mdPathForRoute = route => (route === '/' ? '/index.md' : `${route}.md`);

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

  // Block internal tooling just like functions/_middleware.js
  if (
    BLOCKED_EXACT.has(pathname) ||
    BLOCKED_PREFIXES.some(prefix => pathname.startsWith(prefix) || pathname + '/' === prefix)
  ) {
    send404(req, res);
    return;
  }

  // Cloudflare Pages Pretty URLs: 308 redirect /index.html -> / and /<path>.html -> /<path>
  if (pathname === '/index.html') {
    res.writeHead(308, { Location: '/' + search });
    res.end();
    return;
  }

  const htmlExtMatch = /^\/(.+)\.html$/.exec(pathname);
  if (htmlExtMatch && htmlExtMatch[1] !== '404' && !htmlExtMatch[1].startsWith('google')) {
    const targetFile = safeResolve('/' + htmlExtMatch[1] + '.html');
    if (isFile(targetFile)) {
      res.writeHead(308, { Location: '/' + htmlExtMatch[1] + search });
      res.end();
      return;
    }
  }

  // Strip trailing slash on non-root canonical HTML pages (e.g. /car/ -> /car)
  if (pathname.length > 1 && pathname.endsWith('/')) {
    const stripped = pathname.replace(/\/+$/, '');
    const targetHtml = safeResolve(stripped + '.html');
    if (isFile(targetHtml)) {
      res.writeHead(308, { Location: stripped + search });
      res.end();
      return;
    }
  }

  // Serve root or extensionless clean HTML route with Accept: text/markdown negotiation
  const htmlTarget =
    pathname === '/'
      ? join(ROOT, 'index.html')
      : !pathname.includes('.') && pathname !== '/404'
        ? safeResolve(pathname + '.html')
        : null;

  if (htmlTarget && isFile(htmlTarget)) {
    const mdRel = mdPathForRoute(pathname);
    const mdFile = safeResolve(mdRel);
    const hasMd = isFile(mdFile);
    if (hasMd && prefersMarkdown(req.headers.accept || '')) {
      const body = readFileSync(mdFile, 'utf8');
      const approxTokens = Math.max(1, Math.ceil(body.length / 4));
      sendFile(req, res, mdFile, 200, {
        'Vary': 'Accept',
        'X-Markdown-Tokens': String(approxTokens),
        'Content-Signal': 'ai-train=yes, search=yes, ai-input=yes',
        'Link': `<${PROD_ORIGIN}${pathname}>; rel="canonical"`,
      });
      return;
    }
    const extra = hasMd
      ? {
          'Vary': 'Accept',
          'Link': `<${mdRel}>; rel="alternate"; type="text/markdown"`,
          'Content-Signal': 'ai-train=yes, search=yes, ai-input=yes',
        }
      : {};
    sendFile(req, res, htmlTarget, 200, extra);
    return;
  }

  const candidate = safeResolve(pathname);
  if (candidate && existsSync(candidate) && isFile(candidate)) {
    const extra = {};
    if (pathname.endsWith('.md')) {
      const canon = pathname === '/index.md' ? '/' : pathname.slice(0, -3);
      if (isFile(safeResolve(canon === '/' ? '/index.html' : canon + '.html'))) {
        extra['Link'] = `<${PROD_ORIGIN}${canon}>; rel="canonical"`;
        extra['Content-Signal'] = 'ai-train=yes, search=yes, ai-input=yes';
      }
    } else if (pathname === '/llms.txt' || pathname === '/llms-full.txt') {
      extra['X-Robots-Tag'] = 'noindex, follow';
      extra['Content-Signal'] = 'ai-train=yes, search=yes, ai-input=yes';
    }
    sendFile(req, res, candidate, 200, extra);
    return;
  }

  send404(req, res);
});

server.listen(PORT, HOST, () => {
  console.log(`Serving ${ROOT} at http://${HOST}:${PORT} (Cloudflare Pages pretty URLs + Markdown negotiation)`);
});

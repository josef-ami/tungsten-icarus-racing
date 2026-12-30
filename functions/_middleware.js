// Cloudflare Pages middleware for Tungsten Icarus Racing (zero dependencies, Free Tier).
// - Enforces noindex on preview/branch hosts (*.tungstenicarus.pages.dev)
// - Returns real HTTP 404 for internal repository tooling (/tests/, /scripts/, /private/, /README.md, etc.)
// - Implements proactive Accept: text/markdown content negotiation for AI agents using pre-rendered .md companions
// - Emits Vary: Accept, Link (alternate markdown / canonical), Content-Signal, and X-Markdown-Tokens headers

const PROD_HOST = 'tungstenicarus.pages.dev';

const MD_ROUTES = new Map([
  ['/', '/index.md'],
  ['/car', '/car.md'],
  ['/mach-daemon', '/mach-daemon.md'],
  ['/back', '/back.md'],
  ['/log', '/log.md'],
  ['/builds/talos', '/builds/talos.md'],
  ['/team', '/team.md'],
  ['/press', '/press.md'],
  ['/bn', '/bn.md'],
  ['/guides/gg-diagram', '/guides/gg-diagram.md'],
  ['/log/meghnad-69-tube-spaceframe-design', '/log/meghnad-69-tube-spaceframe-design.md'],
  ['/log/cfmoto-300sr-vs-ktm-390-formula-student', '/log/cfmoto-300sr-vs-ktm-390-formula-student.md'],
  ['/log/why-meghnad-runs-no-wings', '/log/why-meghnad-runs-no-wings.md'],
  ['/log/phone-imu-gg-telemetry-architecture', '/log/phone-imu-gg-telemetry-architecture.md'],
]);

const MD_TO_CANONICAL = new Map([...MD_ROUTES.entries()].map(([canon, md]) => [md, canon]));

const BLOCKED_PREFIXES = ['/tests/', '/scripts/', '/private/', '/.github/', '/functions/'];
const BLOCKED_EXACT = new Set(['/README.md', '/.gitignore', '/.nojekyll', '/_routes.json']);

const SECURITY_HEADERS = [
  ['Strict-Transport-Security', 'max-age=31536000; includeSubDomains'],
  ['X-Content-Type-Options', 'nosniff'],
  ['Referrer-Policy', 'strict-origin-when-cross-origin'],
  ['X-Frame-Options', 'DENY'],
  ['Permissions-Policy', 'camera=(), microphone=(), geolocation=()'],
  [
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self'; font-src 'self'; connect-src 'self' https://fesoquybttwolzvadtjf.supabase.co https://cloudflareinsights.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  ],
];

function applySecurityHeaders(headers) {
  for (const [k, v] of SECURITY_HEADERS) {
    if (!headers.has(k)) headers.set(k, v);
  }
}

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

export async function onRequest(context) {
  const url = new URL(context.request.url);
  const rawPath = url.pathname;
  const normPath = rawPath.length > 1 ? rawPath.replace(/\/+$/, '') : '/';
  const isPreview = url.hostname !== PROD_HOST && !/^(127\.0\.0\.1|localhost)$/.test(url.hostname);

  // 1. Block internal repo files cleanly with real 404 (prevents indexing without robots.txt/X-Robots-Tag conflicts)
  if (
    BLOCKED_EXACT.has(rawPath) ||
    BLOCKED_PREFIXES.some(prefix => rawPath.startsWith(prefix) || rawPath + '/' === prefix)
  ) {
    const notFound = await context.env.ASSETS.fetch(new URL('/404.html', url.origin));
    return new Response(notFound.body, {
      status: 404,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'X-Robots-Tag': 'noindex, nofollow',
        'Cache-Control': 'public, max-age=60',
      },
    });
  }

  const mdAssetPath = MD_ROUTES.get(normPath);

  // 2. Serve curated pre-rendered Markdown when AI agents negotiate Accept: text/markdown
  if (mdAssetPath && prefersMarkdown(context.request.headers.get('accept') || '')) {
    const mdResp = await context.env.ASSETS.fetch(new URL(mdAssetPath, url.origin));
    if (mdResp.ok) {
      const body = await mdResp.text();
      const approxTokens = Math.max(1, Math.ceil(body.length / 4));
      const headers = new Headers({
        'Content-Type': 'text/markdown; charset=utf-8',
        'Vary': 'Accept',
        'X-Markdown-Tokens': String(approxTokens),
        'Content-Signal': 'ai-train=yes, search=yes, ai-input=yes',
        'Link': `<https://${PROD_HOST}${normPath}>; rel="canonical"`,
        'Cache-Control': 'public, max-age=300, stale-while-revalidate=3600',
      });
      applySecurityHeaders(headers);
      if (isPreview) headers.set('X-Robots-Tag', 'noindex, nofollow');
      return new Response(body, { status: 200, headers });
    }
  }

  // 3. Standard asset/HTML response with enrichment headers
  const resp = await context.next();
  const headers = new Headers(resp.headers);
  applySecurityHeaders(headers);

  if (mdAssetPath) {
    headers.append('Vary', 'Accept');
    headers.append('Link', `<${mdAssetPath}>; rel="alternate"; type="text/markdown"`);
    headers.set('Content-Signal', 'ai-train=yes, search=yes, ai-input=yes');
  }

  const canonForMd = MD_TO_CANONICAL.get(rawPath);
  if (canonForMd) {
    headers.set('Content-Type', 'text/markdown; charset=utf-8');
    headers.append('Link', `<https://${PROD_HOST}${canonForMd}>; rel="canonical"`);
    headers.set('Content-Signal', 'ai-train=yes, search=yes, ai-input=yes');
  }

  if (isPreview) {
    headers.set('X-Robots-Tag', 'noindex, nofollow');
  }

  return new Response(resp.body, {
    status: resp.status,
    statusText: resp.statusText,
    headers,
  });
}

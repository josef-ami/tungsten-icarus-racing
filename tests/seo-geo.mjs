// Comprehensive SEO, GEO, AEO, AIO & LLMO verification suite.
// Checks raw HTTP HTML (non-JS crawlers), rendered DOM (390x844 & 1440x900 parity),
// JSON-LD @graph validity & visible-text parity, robots.txt, sitemap.xml, llms*.txt,
// per-page .md companions, internal link graph, forbidden words, and 6-viewport overflow.
import { readFileSync } from 'node:fs';
const { size, reduce, go, js, log, done } = await import('./chrome.mjs');

const BASE = 'http://127.0.0.1:8123/';
const site = JSON.parse(readFileSync(new URL('../data/site.json', import.meta.url), 'utf8'));
const origin = site.origin.replace(/\/+$/, '');

let passed = 0;
let failed = 0;
const ok = (name, cond, detail = '') => {
  if (cond) {
    passed++;
    console.log('PASS', name, detail);
  } else {
    failed++;
    console.log('FAIL', name, detail);
  }
};

const PAGES = [
  { path: '', file: 'index.html', url: `${origin}/`, md: 'index.md', minWords: 150 },
  { path: 'car', file: 'car.html', url: `${origin}/car`, md: 'car.md', minWords: 150 },
  { path: 'mach-daemon', file: 'mach-daemon.html', url: `${origin}/mach-daemon`, md: 'mach-daemon.md', minWords: 150 },
  { path: 'back', file: 'back.html', url: `${origin}/back`, md: 'back.md', minWords: 150 },
  { path: 'log', file: 'log.html', url: `${origin}/log`, md: 'log.md', minWords: 150 },
];

ok('site.json origin matches Cloudflare Pages domain', origin === 'https://tungstenicarus.pages.dev', origin);

const decodeEntities = s =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");

const stripHtmlText = html =>
  decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();

const countWords = text => (text ? text.split(/\s+/).filter(Boolean).length : 0);

const getMetaAttr = (html, attr, key) => {
  const re = new RegExp(`<meta[^>]*${attr}="${key}"[^>]*content="([^"]*)"`, 'i');
  const m = html.match(re);
  return m ? decodeEntities(m[1]) : '';
};

const getLinkHref = (html, rel, type) => {
  const re = type
    ? new RegExp(`<link[^>]*rel="${rel}"[^>]*type="${type}"[^>]*href="([^"]*)"`, 'i')
    : new RegExp(`<link[^>]*rel="${rel}"[^>]*href="([^"]*)"`, 'i');
  const m = html.match(re);
  return m ? decodeEntities(m[1]) : '';
};

const titles = new Map();
const descs = new Map();
const mainIncoming = new Map(PAGES.map(p => [p.file, new Set()]));
const allInternalAssets = new Set();
const allForbiddenTargets = [];

// =========================================================================
// 1. Raw HTTP HTML checks (what non-JS search & AI crawlers receive)
// =========================================================================
for (const page of PAGES) {
  const resp = await fetch(BASE + page.path);
  ok(`raw HTTP 200: /${page.path}`, resp.status === 200, `status=${resp.status}`);
  const html = await resp.text();
  allForbiddenTargets.push({ name: page.file, text: stripHtmlText(html) + ' ' + html });

  ok(`${page.file}: <html lang="en">`, /<html[^>]*\blang="en"/i.test(html));
  ok(`${page.file}: viewport meta`, /<meta[^>]*name="viewport"/i.test(html));

  const titleMatch = html.match(/<title>([^<]*)<\/title>/i);
  const title = titleMatch ? decodeEntities(titleMatch[1].trim()) : '';
  ok(`${page.file}: title length 10..60`, title.length >= 10 && title.length <= 60, `(${title.length}) "${title}"`);
  ok(`${page.file}: unique title`, !titles.has(title), titles.has(title) ? `dup with ${titles.get(title)}` : '');
  titles.set(title, page.file);

  const desc = getMetaAttr(html, 'name', 'description');
  ok(`${page.file}: meta description 50..160`, desc.length >= 50 && desc.length <= 160, `(${desc.length})`);
  ok(`${page.file}: unique description`, !descs.has(desc), descs.has(desc) ? `dup with ${descs.get(desc)}` : '');
  descs.set(desc, page.file);

  const canonical = getLinkHref(html, 'canonical');
  ok(`${page.file}: canonical matches origin`, canonical === page.url, canonical);

  const altMd = getLinkHref(html, 'alternate', 'text/markdown');
  ok(`${page.file}: markdown alternate link`, altMd === page.md, altMd);

  const ogUrl = getMetaAttr(html, 'property', 'og:url');
  const ogTitle = getMetaAttr(html, 'property', 'og:title');
  const ogDesc = getMetaAttr(html, 'property', 'og:description');
  const ogImg = getMetaAttr(html, 'property', 'og:image');
  const twCard = getMetaAttr(html, 'name', 'twitter:card');
  ok(
    `${page.file}: OG & Twitter tags complete`,
    ogUrl === page.url && ogTitle === title && ogDesc === desc && ogImg === `${origin}/img/share.jpg` && twCard === 'summary_large_image'
  );

  const h1Count = (html.match(/<h1\b/gi) || []).length;
  ok(`${page.file}: exactly one <h1>`, h1Count === 1, `count=${h1Count}`);

  const mainMatch = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  const mainHtml = mainMatch ? mainMatch[1] : '';
  const bodyWords = countWords(stripHtmlText(mainHtml));
  ok(`${page.file}: raw <main> word count >= ${page.minWords}`, bodyWords >= page.minWords, `${bodyWords} words`);

  if (page.file === 'index.html' || page.file === 'log.html') {
    ok(`${page.file}: zero "could not load" placeholder in raw HTML`, !html.includes('The log could not load'));
    ok(`${page.file}: static log entry present in raw HTML`, html.includes('Nothing built yet. First cut next.'));
  }

  // Track contextual in-body <main> links to the 5 pages
  const routeToFile = new Map([
    ['', 'index.html'],
    ['./', 'index.html'],
    ['/', 'index.html'],
    ['car', 'car.html'],
    ['mach-daemon', 'mach-daemon.html'],
    ['back', 'back.html'],
    ['log', 'log.html'],
  ]);
  const toReqPath = ref => ref.replace(/^\.\//, '').replace(/^\//, '');
  for (const m of mainHtml.matchAll(/<a[^>]*href="([^"#?]+)/gi)) {
    const href = m[1];
    if (/^(https?:|mailto:|tel:)/i.test(href)) continue;
    const reqPath = toReqPath(href);
    const fileNorm = routeToFile.get(reqPath) ?? routeToFile.get(href) ?? reqPath;
    if (mainIncoming.has(fileNorm) && fileNorm !== page.file) mainIncoming.get(fileNorm).add(page.file);
    allInternalAssets.add(reqPath);
  }
  for (const m of html.matchAll(/(?:href|src)="([^"#?]+)"/gi)) {
    const ref = m[1];
    if (/^(https?:|mailto:|tel:|data:)/i.test(ref)) continue;
    allInternalAssets.add(toReqPath(ref));
  }

  // Validate JSON-LD @graph & visible-text parity
  const ldMatches = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi)];
  ok(`${page.file}: single JSON-LD block`, ldMatches.length === 1, `count=${ldMatches.length}`);
  if (ldMatches[0]) {
    let parsed = null;
    try { parsed = JSON.parse(ldMatches[0][1]); } catch (e) { console.log('JSON parse err:', e.message); }
    const graph = parsed?.['@graph'];
    ok(`${page.file}: JSON-LD @graph valid`, parsed?.['@context'] === 'https://schema.org' && Array.isArray(graph) && graph.length >= 4);
    if (Array.isArray(graph)) {
      const ldStr = JSON.stringify(graph);
      const hasOrg = graph.some(n => n['@id'] === `${origin}/#organization`);
      const hasFaq = graph.some(n => n['@type'] === 'FAQPage' || (Array.isArray(n['@type']) && n['@type'].includes('FAQPage')));
      const hasInvented = /"aggregateRating"|"reviewCount"|"price"|"offers"|"telephone"/.test(ldStr);
      ok(`${page.file}: JSON-LD has #organization, no FAQPage, no invented ratings/prices/phone`, hasOrg && !hasFaq && !hasInvented);

      // Visible-text parity for named entities in JSON-LD
      const visibleLower = stripHtmlText(html).toLowerCase();
      const missing = [];
      for (const n of graph) {
        const types = Array.isArray(n['@type']) ? n['@type'] : [n['@type']];
        if (types.includes('Person') || types.includes('Vehicle') || types.includes('SoftwareApplication')) {
          if (n.name && !visibleLower.includes(n.name.toLowerCase())) missing.push(n.name);
        }
      }
      ok(`${page.file}: JSON-LD entities match visible HTML`, missing.length === 0, missing.join(', '));
    }
  }

  // Formula SAE Japan must state unconfirmed entry
  if (/Formula SAE Japan/i.test(stripHtmlText(html))) {
    ok(`${page.file}: Formula SAE Japan states unconfirmed entry`, /not confirmed/i.test(stripHtmlText(html)));
  }

  // Android attribution check where Android CTA appears
  if (page.file === 'index.html' || page.file === 'mach-daemon.html') {
    const t = stripHtmlText(html);
    ok(
      `${page.file}: Android trademark & CC 3.0 attribution present`,
      t.includes('Android is a trademark of Google LLC.') && t.includes('Creative Commons 3.0 Attribution License')
    );
  }
}

// =========================================================================
// 2. Internal link graph (>= 2 distinct <main> sources per page) & assets
// =========================================================================
for (const page of PAGES) {
  const sources = [...mainIncoming.get(page.file)];
  ok(`in-body <main> link sources >= 2 for ${page.file}`, sources.length >= 2, `from: ${sources.join(', ')}`);
}

const brokenAssets = [];
for (const ref of allInternalAssets) {
  const r = await fetch(BASE + ref, { method: 'HEAD' });
  if (r.status !== 200) brokenAssets.push(`${ref || '/'} (${r.status})`);
}
ok('zero broken internal links or assets', brokenAssets.length === 0, brokenAssets.join(', '));

// Cloudflare Pages pretty-URL redirect & real 404 checks
const redirResp = await fetch(BASE + 'car.html', { redirect: 'manual' });
ok(
  'Cloudflare Pages parity: /car.html 308 redirects to /car',
  redirResp.status === 308 && redirResp.headers.get('location') === '/car',
  `status=${redirResp.status} location=${redirResp.headers.get('location')}`
);
const notFoundResp = await fetch(BASE + 'nonexistent-route-check');
ok(
  'Cloudflare Pages parity: unknown route returns 404',
  notFoundResp.status === 404,
  `status=${notFoundResp.status}`
);

// =========================================================================
// 3. Discovery & Markdown companions (robots.txt, sitemap.xml, llms*.txt, *.md)
// =========================================================================
const robotsResp = await fetch(BASE + 'robots.txt');
const robots = await robotsResp.text();
const requiredBots = ['*', 'Googlebot', 'Bingbot', 'OAI-SearchBot', 'ChatGPT-User', 'GPTBot', 'Claude-SearchBot', 'ClaudeBot', 'PerplexityBot', 'CCBot', 'Google-Extended', 'Applebot'];
const missingBots = requiredBots.filter(b => !robots.includes(`User-agent: ${b}`));
ok('robots.txt 200, allows AI crawlers, lists Sitemap', robotsResp.status === 200 && missingBots.length === 0 && robots.includes(`Sitemap: ${origin}/sitemap.xml`), missingBots.join(', '));

const smResp = await fetch(BASE + 'sitemap.xml');
const sm = await smResp.text();
const locs = [...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
const lastmods = [...sm.matchAll(/<lastmod>([^<]+)<\/lastmod>/g)].map(m => m[1]);
const expectedLocs = PAGES.map(p => p.url);
ok(
  'sitemap.xml 200 with all 5 canonical URLs and ISO lastmod',
  smResp.status === 200 &&
    locs.length === 5 &&
    expectedLocs.every(u => locs.includes(u)) &&
    lastmods.length === 5 &&
    lastmods.every(d => /^\d{4}-\d{2}-\d{2}$/.test(d)),
  locs.join(' ')
);

for (const doc of ['llms.txt', 'llms-full.txt', 'index.md', 'car.md', 'mach-daemon.md', 'back.md', 'log.md']) {
  const r = await fetch(BASE + doc);
  const body = await r.text();
  allForbiddenTargets.push({ name: doc, text: body });
  ok(`${doc}: HTTP 200 & non-empty`, r.status === 200 && body.trim().length > 100, `${body.length}B`);
}

// =========================================================================
// 4. Forbidden words check across all 5 HTML pages, .md companions, llms*.txt
// =========================================================================
const bannedPhrases = [
  'prometheus',
  'stolen',
  'spacex',
  'meghnad saha',
  'open source.',
  'software and design.',
  'circuits and firmware.',
  'world robot olympiad',
  'tk ',
];
const bannedWordRegexes = [/\bgods\b/i, /\bshares\b/i, /\bequity\b/i];

const forbiddenHits = [];
for (const target of allForbiddenTargets) {
  const low = target.text.toLowerCase();
  for (const ph of bannedPhrases) {
    if (low.includes(ph)) forbiddenHits.push(`${target.name}: "${ph}"`);
  }
  for (const re of bannedWordRegexes) {
    if (re.test(target.text)) forbiddenHits.push(`${target.name}: ${re}`);
  }
  // Check speed / free rules on visible text (HTML checked via stripped text in separate pass below)
  if (!target.name.endsWith('.html')) {
    const cleanSpeed = low.replace(/speed doesn['’]t count/g, '').replace(/practice run\. real speed\./g, '');
    if (/\bspeed\b/.test(cleanSpeed)) forbiddenHits.push(`${target.name}: unauthorized "speed"`);
    if (/\bfree\b/.test(low)) forbiddenHits.push(`${target.name}: unauthorized "free"`);
  }
}
for (const page of PAGES) {
  const html = await (await fetch(BASE + page.path)).text();
  const visible = stripHtmlText(html).toLowerCase();
  const cleanSpeed = visible.replace(/speed doesn['’]t count/g, '').replace(/practice run\. real speed\./g, '');
  if (/\bspeed\b/.test(cleanSpeed)) forbiddenHits.push(`${page.file}: unauthorized "speed"`);
  const cleanFree = page.file === 'index.html' ? visible.replace(/free\. we['’]ll use it on meghnad too\./g, '') : visible;
  if (/\bfree\b/.test(cleanFree)) forbiddenHits.push(`${page.file}: unauthorized "free"`);
}
ok('zero forbidden words across all HTML, .md, and llms*.txt files', forbiddenHits.length === 0, forbiddenHits.join('; '));

// =========================================================================
// 5. Mobile (390x844) vs Desktop (1440x900) parity & 6-viewport overflow
// =========================================================================
await reduce(true);
for (const page of PAGES) {
  const snap = async (w, h) => {
    await size(w, h);
    await go(page.path, 550);
    return await js(`(() => {
      const ld = document.querySelector('script[type="application/ld+json"]');
      let ids = [];
      try { ids = (JSON.parse(ld?.textContent || '{}')['@graph'] || []).map(n => n['@id']).sort(); } catch {}
      const footLinks = [...document.querySelectorAll('.foot-nav a')].map(a => a.getAttribute('href')).sort();
      return {
        title: document.title,
        desc: document.querySelector('meta[name="description"]')?.getAttribute('content') || '',
        canon: document.querySelector('link[rel="canonical"]')?.getAttribute('href') || '',
        h1: document.querySelector('h1')?.textContent.trim() || '',
        ids,
        footLinks,
      };
    })()`);
  };
  const d = await snap(1440, 900);
  const m = await snap(390, 844);
  ok(
    `${page.file}: mobile/desktop parity (title, desc, canonical, H1, JSON-LD @ids, footer links)`,
    d.title === m.title &&
      d.desc === m.desc &&
      d.canon === m.canon &&
      d.h1 === m.h1 &&
      JSON.stringify(d.ids) === JSON.stringify(m.ids) &&
      JSON.stringify(d.footLinks) === JSON.stringify(m.footLinks) &&
      d.footLinks.length === 5
  );
}

for (const page of ['car', 'mach-daemon']) {
  for (const [w, h] of [[360, 800], [390, 844], [768, 1024], [1366, 650], [1440, 900], [1920, 1080]]) {
    await size(w, h);
    await go(page, 400);
    const okW = await js('document.documentElement.scrollWidth <= innerWidth');
    ok(`${page} ${w}x${h} no sideways scroll`, okW);
  }
}

const errs = log.filter(l => l.startsWith('EXC') || (l.startsWith('error') && !l.includes('favicon')));
ok('zero console errors in SEO/GEO suite', errs.length === 0, JSON.stringify(errs));
console.log(`SEO/GEO SUMMARY: ${passed}/${passed + failed} passed`);
if (failed > 0 || errs.length > 0) process.exitCode = 1;
done();

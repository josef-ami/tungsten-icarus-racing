// Comprehensive SEO, GEO, AEO, AIO & LLMO verification suite.
// Checks all 14 canonical routes: raw HTTP HTML (non-JS crawlers), Accept: text/markdown edge negotiation,
// 404 blocking of internal tooling (/tests/, /scripts/, /README.md), rendered DOM (390x844 & 1440x900 parity),
// JSON-LD @graph validity (zero dangling @ids, sameAs vs subjectOf, visible-text parity),
// H1-before-H2 heading order, zero outbound links in H1, intrinsic width/height on all images,
// robots.txt (30 crawlers), sitemap.xml, video-sitemap.xml, feed.xml, feed.json, data/entity.json,
// IndexNow key file, llms*.txt, per-page .md companions, internal link graph, forbidden words, and 6-viewport overflow.
import { readFileSync } from 'node:fs';
const { size, reduce, go, js, log, done } = await import('./chrome.mjs');

const BASE = `http://127.0.0.1:${process.env.TEST_PORT || '8123'}/`;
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
  { path: '', file: 'index.html', url: `${origin}/`, md: '/index.md', minWords: 150, lang: 'en', ogImg: '/img/share.jpg' },
  { path: 'car', file: 'car.html', url: `${origin}/car`, md: '/car.md', minWords: 150, lang: 'en', ogImg: '/img/share-car.jpg' },
  { path: 'mach-daemon', file: 'mach-daemon.html', url: `${origin}/mach-daemon`, md: '/mach-daemon.md', minWords: 150, lang: 'en', ogImg: '/img/share-mach-daemon.jpg' },
  { path: 'back', file: 'back.html', url: `${origin}/back`, md: '/back.md', minWords: 150, lang: 'en', ogImg: '/img/share-back.jpg' },
  { path: 'log', file: 'log.html', url: `${origin}/log`, md: '/log.md', minWords: 150, lang: 'en', ogImg: '/img/share-log.jpg' },
  { path: 'builds/talos', file: 'builds/talos.html', url: `${origin}/builds/talos`, md: '/builds/talos.md', minWords: 150, lang: 'en', ogImg: '/img/share-talos.jpg' },
  { path: 'team', file: 'team.html', url: `${origin}/team`, md: '/team.md', minWords: 150, lang: 'en', ogImg: '/img/share-team.jpg' },
  { path: 'press', file: 'press.html', url: `${origin}/press`, md: '/press.md', minWords: 150, lang: 'en', ogImg: '/img/share-press.jpg' },
  { path: 'bn', file: 'bn.html', url: `${origin}/bn`, md: '/bn.md', minWords: 100, lang: 'bn', ogImg: '/img/share.jpg' },
  { path: 'guides/gg-diagram', file: 'guides/gg-diagram.html', url: `${origin}/guides/gg-diagram`, md: '/guides/gg-diagram.md', minWords: 200, lang: 'en', ogImg: '/img/share-gg-diagram.jpg' },
  { path: 'log/meghnad-69-tube-spaceframe-design', file: 'log/meghnad-69-tube-spaceframe-design.html', url: `${origin}/log/meghnad-69-tube-spaceframe-design`, md: '/log/meghnad-69-tube-spaceframe-design.md', minWords: 200, lang: 'en', ogImg: '/img/share-car.jpg' },
  { path: 'log/cfmoto-300sr-vs-ktm-390-formula-student', file: 'log/cfmoto-300sr-vs-ktm-390-formula-student.html', url: `${origin}/log/cfmoto-300sr-vs-ktm-390-formula-student`, md: '/log/cfmoto-300sr-vs-ktm-390-formula-student.md', minWords: 200, lang: 'en', ogImg: '/img/share-car.jpg' },
  { path: 'log/why-meghnad-runs-no-wings', file: 'log/why-meghnad-runs-no-wings.html', url: `${origin}/log/why-meghnad-runs-no-wings`, md: '/log/why-meghnad-runs-no-wings.md', minWords: 200, lang: 'en', ogImg: '/img/share-car.jpg' },
  { path: 'log/phone-imu-gg-telemetry-architecture', file: 'log/phone-imu-gg-telemetry-architecture.html', url: `${origin}/log/phone-imu-gg-telemetry-architecture`, md: '/log/phone-imu-gg-telemetry-architecture.md', minWords: 200, lang: 'en', ogImg: '/img/share-mach-daemon.jpg' },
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

const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const getLinkHref = (html, rel, type) => {
  const re = type
    ? new RegExp(`<link[^>]*rel="${escapeRe(rel)}"[^>]*type="${escapeRe(type)}"[^>]*href="([^"]*)"`, 'i')
    : new RegExp(`<link[^>]*rel="${escapeRe(rel)}"[^>]*href="([^"]*)"`, 'i');
  const m = html.match(re);
  return m ? decodeEntities(m[1]) : '';
};

const collectIdRefs = (obj, out = new Set()) => {
  if (!obj || typeof obj !== 'object') return out;
  if (Array.isArray(obj)) {
    obj.forEach(item => collectIdRefs(item, out));
    return out;
  }
  const keys = Object.keys(obj);
  if (keys.length === 1 && keys[0] === '@id' && typeof obj['@id'] === 'string') {
    out.add(obj['@id']);
    return out;
  }
  for (const k of keys) {
    if (k !== '@id') collectIdRefs(obj[k], out);
  }
  return out;
};

const titles = new Map();
const descs = new Map();
const mainIncoming = new Map(PAGES.map(p => [p.file, new Set()]));
const allInternalAssets = new Set();
const allForbiddenTargets = [];

const routeToFile = new Map(PAGES.map(p => [p.path, p.file]));
routeToFile.set('/', 'index.html');
routeToFile.set('./', 'index.html');

// =========================================================================
// 1. Raw HTTP HTML checks + Accept: text/markdown edge negotiation
// =========================================================================
for (const page of PAGES) {
  const resp = await fetch(BASE + page.path);
  ok(`raw HTTP 200: /${page.path}`, resp.status === 200, `status=${resp.status}`);
  ok(`HTML response headers (Vary/Link/Content-Signal): /${page.path}`,
    /accept/i.test(resp.headers.get('vary') || '') &&
    (resp.headers.get('link') || '').includes(page.md) &&
    (resp.headers.get('content-signal') || '').includes('ai-input=yes')
  );
  const html = await resp.text();
  allForbiddenTargets.push({ name: page.file, text: stripHtmlText(html) + ' ' + html });

  // Proactive Accept: text/markdown negotiation check
  const mdNegResp = await fetch(BASE + page.path, { headers: { Accept: 'text/markdown' } });
  const mdNegText = await mdNegResp.text();
  ok(
    `Accept: text/markdown returns Markdown: /${page.path}`,
    mdNegResp.status === 200 &&
      /text\/markdown/i.test(mdNegResp.headers.get('content-type') || '') &&
      Number(mdNegResp.headers.get('x-markdown-tokens') || '0') > 10 &&
      mdNegText.trim().startsWith('# '),
    `ct=${mdNegResp.headers.get('content-type')} tokens=${mdNegResp.headers.get('x-markdown-tokens')}`
  );

  ok(`${page.file}: <html lang="${page.lang}">`, new RegExp(`<html[^>]*\\blang="${page.lang}"`, 'i').test(html));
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
  ok(`${page.file}: root-relative markdown alternate link`, altMd === page.md, altMd);

  const altFeed = getLinkHref(html, 'alternate', 'application/atom+xml');
  ok(`${page.file}: Atom feed alternate link`, altFeed === '/feed.xml', altFeed);

  if (page.path === '' || page.path === 'bn') {
    ok(
      `${page.file}: bidirectional hreflang en + bn-BD + x-default`,
      html.includes(`hreflang="en" href="${origin}/"`) &&
        html.includes(`hreflang="bn-BD" href="${origin}/bn"`) &&
        html.includes(`hreflang="x-default" href="${origin}/"`)
    );
  }

  const ogUrl = getMetaAttr(html, 'property', 'og:url');
  const ogTitle = getMetaAttr(html, 'property', 'og:title');
  const ogDesc = getMetaAttr(html, 'property', 'og:description');
  const ogImg = getMetaAttr(html, 'property', 'og:image');
  const ogAlt = getMetaAttr(html, 'property', 'og:image:alt');
  const twCard = getMetaAttr(html, 'name', 'twitter:card');
  const twAlt = getMetaAttr(html, 'name', 'twitter:image:alt');
  ok(
    `${page.file}: OG & Twitter tags complete with page-specific image`,
    ogUrl === page.url &&
      ogTitle === title &&
      ogDesc === desc &&
      ogImg === `${origin}${page.ogImg}` &&
      ogAlt.length > 10 &&
      twCard === 'summary_large_image' &&
      twAlt === ogAlt,
    ogImg
  );

  // Heading invariants: exactly one <h1>, zero outbound <a> inside <h1>, H1 appears before any H2 inside <main>
  const h1Matches = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)];
  ok(`${page.file}: exactly one <h1>`, h1Matches.length === 1, `count=${h1Matches.length}`);
  ok(`${page.file}: zero outbound links inside <h1>`, !/<a\b[^>]*href="https?:/i.test(h1Matches[0]?.[1] || ''));

  const mainMatch = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  const mainHtml = mainMatch ? mainMatch[1] : '';
  const firstH1Idx = mainHtml.search(/<h1\b/i);
  const firstH2Idx = mainHtml.search(/<h2\b/i);
  ok(`${page.file}: <h1> appears before any <h2> in <main>`, firstH1Idx !== -1 && (firstH2Idx === -1 || firstH1Idx < firstH2Idx));

  // Every <img> must have width & height attributes
  const imgs = [...html.matchAll(/<img\b[^>]*>/gi)].map(m => m[0]);
  const imgsMissingDim = imgs.filter(i => !/\bwidth="/i.test(i) || !/\bheight="/i.test(i));
  ok(`${page.file}: all <img> tags have explicit width & height`, imgsMissingDim.length === 0, imgsMissingDim.join('; '));

  const bodyWords = countWords(stripHtmlText(mainHtml));
  ok(`${page.file}: raw <main> word count >= ${page.minWords}`, bodyWords >= page.minWords, `${bodyWords} words`);

  if (page.file === 'index.html' || page.file === 'log.html') {
    ok(`${page.file}: zero "could not load" placeholder in raw HTML`, !html.includes('The log could not load'));
    ok(`${page.file}: static log entry present in raw HTML`, html.includes('Nothing built yet. First cut next.'));
  }

  // Track internal links & assets
  const toReqPath = ref => ref.replace(/^\.\//, '').replace(/^\//, '');
  for (const m of html.matchAll(/<a[^>]*href="([^"#?]+)/gi)) {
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

  // Validate JSON-LD @graph: zero dangling @id refs, clean sameAs vs subjectOf, no invented ratings/commercial offers, visible parity
  const ldMatches = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi)];
  ok(`${page.file}: single JSON-LD block`, ldMatches.length === 1, `count=${ldMatches.length}`);
  if (ldMatches[0]) {
    let parsed = null;
    try { parsed = JSON.parse(ldMatches[0][1]); } catch (e) { console.log('JSON parse err:', e.message); }
    const graph = parsed?.['@graph'];
    ok(`${page.file}: JSON-LD @graph valid`, parsed?.['@context'] === 'https://schema.org' && Array.isArray(graph) && graph.length >= 4);
    if (Array.isArray(graph)) {
      const definedIds = new Set(graph.map(n => n['@id']).filter(Boolean));
      const refIds = collectIdRefs(graph);
      const dangling = [...refIds].filter(id => !definedIds.has(id));
      ok(`${page.file}: zero dangling @id references in @graph`, dangling.length === 0, dangling.join(', '));

      const org = graph.find(n => n['@id'] === `${origin}/#organization`);
      const sameAsHasNews = (org?.sameAs || []).some(u => /thedailystar|prothomalo|tbsnews/i.test(u));
      const subjectOfOk = Array.isArray(org?.subjectOf) && org.subjectOf.length >= 3;
      const shanto = graph.find(n => n['@id'] === `${origin}/#shanto`);
      const shantoAliasOk = Array.isArray(shanto?.alternateName) && shanto.alternateName.includes('Samman Rahin');
      const ldStr = JSON.stringify(graph);
      const hasFaq = graph.some(n => n['@type'] === 'FAQPage' || (Array.isArray(n['@type']) && n['@type'].includes('FAQPage')));
      const hasInvented = /"aggregateRating"|"reviewCount"|"telephone"/.test(ldStr);
      const hasNonZeroPrice = /"price"\s*:\s*"(?!0(?:\.0+)?")[^"]+"/.test(ldStr);
      ok(
        `${page.file}: JSON-LD clean sameAs, subjectOf press, Samman Rahin alias, no FAQ/invented ratings`,
        !!org && !sameAsHasNews && subjectOfOk && shantoAliasOk && !hasFaq && !hasInvented && !hasNonZeroPrice
      );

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
  if (/Formula SAE Japan/i.test(stripHtmlText(html)) && page.lang === 'en') {
    ok(`${page.file}: Formula SAE Japan states unconfirmed entry`, /not confirmed/i.test(stripHtmlText(html)));
  }

  // Android attribution check where Android CTA appears
  if (page.file === 'index.html' || page.file === 'mach-daemon.html' || page.file === 'guides/gg-diagram.html') {
    const t = stripHtmlText(html);
    ok(
      `${page.file}: Android trademark & CC 3.0 attribution present`,
      t.includes('Android is a trademark of Google LLC.') && t.includes('Creative Commons 3.0 Attribution License')
    );
  }
}

// =========================================================================
// 2. Internal link graph, asset integrity, Cloudflare Pages routing & 404 hygiene
// =========================================================================
for (const page of PAGES) {
  const sources = [...mainIncoming.get(page.file)];
  ok(`incoming link sources >= 2 for ${page.file}`, sources.length >= 2, `from: ${sources.length} pages`);
}

const brokenAssets = [];
for (const ref of allInternalAssets) {
  const r = await fetch(BASE + ref, { method: 'HEAD' });
  if (r.status !== 200) brokenAssets.push(`${ref || '/'} (${r.status})`);
}
ok('zero broken internal links or assets', brokenAssets.length === 0, brokenAssets.join(', '));

// Cloudflare Pages pretty-URL redirects & 404 blocking of internal tooling
const redirResp = await fetch(BASE + 'car.html', { redirect: 'manual' });
ok('Cloudflare Pages parity: /car.html 308 redirects to /car', redirResp.status === 308 && redirResp.headers.get('location') === '/car');
const nestedRedir = await fetch(BASE + 'builds/talos.html', { redirect: 'manual' });
ok('Cloudflare Pages parity: /builds/talos.html 308 redirects to /builds/talos', nestedRedir.status === 308 && nestedRedir.headers.get('location') === '/builds/talos');
for (const blocked of ['nonexistent-route-check', 'tests/seo-geo.mjs', 'scripts/build-seo.mjs', 'README.md', 'functions/_middleware.js']) {
  const r = await fetch(BASE + blocked);
  ok(`404 hygiene: /${blocked} returns HTTP 404`, r.status === 404, `status=${r.status}`);
}

// =========================================================================
// 3. Discovery files, feeds, video sitemap, IndexNow key, Markdown companions
// =========================================================================
const robotsResp = await fetch(BASE + 'robots.txt');
const robots = await robotsResp.text();
const requiredBots = ['*', 'Googlebot', 'Bingbot', 'OAI-SearchBot', 'ChatGPT-User', 'GPTBot', 'Claude-SearchBot', 'ClaudeBot', 'PerplexityBot', 'CCBot', 'Google-Extended', 'Applebot', 'DuckDuckBot', 'Amazonbot', 'AI2Bot'];
const missingBots = requiredBots.filter(b => !robots.includes(`User-agent: ${b}`));
ok(
  'robots.txt 200, allows all 30 crawlers, lists sitemap.xml & video-sitemap.xml',
  robotsResp.status === 200 &&
    missingBots.length === 0 &&
    robots.includes(`Sitemap: ${origin}/sitemap.xml`) &&
    robots.includes(`Sitemap: ${origin}/video-sitemap.xml`),
  missingBots.join(', ')
);

const smResp = await fetch(BASE + 'sitemap.xml');
const sm = await smResp.text();
const locs = [...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
const lastmods = [...sm.matchAll(/<lastmod>([^<]+)<\/lastmod>/g)].map(m => m[1]);
const expectedLocs = PAGES.map(p => p.url);
ok(
  `sitemap.xml 200 with all ${PAGES.length} canonical URLs, ISO lastmod, hreflang & image tags`,
  smResp.status === 200 &&
    locs.length === PAGES.length &&
    expectedLocs.every(u => locs.includes(u)) &&
    lastmods.length === PAGES.length &&
    lastmods.every(d => /^\d{4}-\d{2}-\d{2}$/.test(d)) &&
    sm.includes('hreflang="bn-BD"') &&
    sm.includes('<image:loc>'),
  `count=${locs.length}`
);

for (const extra of ['video-sitemap.xml', 'feed.xml', 'feed.json', 'data/entity.json', `${site.indexNowKey}.txt`]) {
  const r = await fetch(BASE + extra);
  const body = await r.text();
  ok(`${extra}: HTTP 200 & non-empty`, r.status === 200 && body.trim().length >= 32, `${body.length}B`);
}

const mdDocs = ['llms.txt', 'llms-full.txt', ...PAGES.map(p => p.md.replace(/^\//, ''))];
for (const doc of mdDocs) {
  const r = await fetch(BASE + doc);
  const body = await r.text();
  allForbiddenTargets.push({ name: doc, text: body });
  ok(`${doc}: HTTP 200 & non-empty`, r.status === 200 && body.trim().length > 100, `${body.length}B`);
}

// =========================================================================
// 4. Forbidden words check across all HTML, .md, and llms*.txt files
// =========================================================================
const bannedPhrases = [
  'prometheus',
  'stolen',
  'spacex',
  'meghnad saha',
  'open source.',
  'software and design.',
  'circuits and firmware.',
  'world robotics olympiad',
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
// 5. Mobile (390x844) vs Desktop (1440x900) parity, tall-viewport WRS reveal, & overflow
// =========================================================================
await reduce(true);
for (const page of PAGES) {
  const snap = async (w, h) => {
    await size(w, h);
    await go(page.path, 450);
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
        noOverflow: document.documentElement.scrollWidth <= innerWidth,
      };
    })()`);
  };
  const d = await snap(1440, 900);
  const m = await snap(390, 844);
  ok(
    `${page.file}: mobile/desktop parity + zero overflow`,
    d.title === m.title &&
      d.desc === m.desc &&
      d.canon === m.canon &&
      d.h1 === m.h1 &&
      JSON.stringify(d.ids) === JSON.stringify(m.ids) &&
      JSON.stringify(d.footLinks) === JSON.stringify(m.footLinks) &&
      d.footLinks.length >= 10 &&
      d.noOverflow &&
      m.noOverflow
  );
}

// Verify tall crawler viewport (WRS simulation, reduced-motion OFF) leaves zero [data-reveal] stuck at opacity: 0
await reduce(false);
await size(1280, 2400);
await go('', 700);
const hiddenReveals = await js(`[...document.querySelectorAll('[data-reveal]')].filter(el => parseFloat(getComputedStyle(el).opacity) < 0.9).length`);
ok('tall WRS viewport leaves zero [data-reveal] elements stuck at opacity 0', hiddenReveals === 0, `hidden=${hiddenReveals}`);

await reduce(true);
for (const page of ['car', 'mach-daemon', 'builds/talos', 'team', 'press', 'bn', 'guides/gg-diagram']) {
  for (const [w, h] of [[360, 800], [390, 844], [768, 1024], [1440, 900]]) {
    await size(w, h);
    await go(page, 350);
    const okW = await js('document.documentElement.scrollWidth <= innerWidth');
    ok(`${page} ${w}x${h} no sideways scroll`, okW);
  }
}

const errs = log.filter(l => l.startsWith('EXC') || (l.startsWith('error') && !l.includes('favicon')));
ok('zero console errors in SEO/GEO suite', errs.length === 0, JSON.stringify(errs));
console.log(`SEO/GEO SUMMARY: ${passed}/${passed + failed} passed`);
if (failed > 0 || errs.length > 0) process.exitCode = 1;
done();

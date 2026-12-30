#!/usr/bin/env node
// Zero-dependency SEO, GEO, AEO, AIO & LLMO generator for Tungsten Icarus Racing.
// Reads data/site.json, data/parts.json, data/log.md, and data/club.json, then deterministically
// syncs pre-rendered HTML blocks, <head> metadata + JSON-LD @graph, sitemap.xml, robots.txt,
// llms.txt, llms-full.txt, and per-page Markdown companions.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const readJson = rel => JSON.parse(readFileSync(join(ROOT, rel), 'utf8'));
const readText = rel => readFileSync(join(ROOT, rel), 'utf8');
const writeText = (rel, body) => writeFileSync(join(ROOT, rel), body.replace(/\r\n/g, '\n'), 'utf8');

const site = readJson('data/site.json');
const partsData = readJson('data/parts.json');
const specsData = readJson('data/specs.json');
const buildsData = readJson('data/builds.json');
const club = readJson('data/club.json');
const logRaw = readText('data/log.md');
const origin = site.origin.replace(/\/+$/, '');

// =========================================================================
// Helpers
// =========================================================================
const escapeHtml = s =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const escapeAttr = s => escapeHtml(s).replace(/'/g, '&#39;');
const safeJsonLd = obj => JSON.stringify(obj, null, 2).replace(/</g, '\\u003c');

const replaceBlock = (html, name, inner) => {
  const start = `<!-- AUTO:${name}:START -->`;
  const end = `<!-- AUTO:${name}:END -->`;
  const i = html.indexOf(start);
  const j = html.indexOf(end);
  if (i === -1 || j === -1 || j < i) {
    throw new Error(`Missing marker block ${name}`);
  }
  return html.slice(0, i + start.length) + '\n' + inner + '\n' + html.slice(j);
};

const formatDateGb = iso => {
  const d = new Date(iso + 'T00:00:00Z');
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
};

const gitDate = (...rels) => {
  let latest = '';
  for (const rel of rels) {
    try {
      const out = execFileSync('git', ['log', '-1', '--format=%cs', '--', rel], {
        cwd: ROOT,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(out) && out > latest) latest = out;
    } catch {}
  }
  return latest;
};

// =========================================================================
// 1. Compute live build progress (identical logic to js/site.js)
// =========================================================================
const parts = partsData.parts || [];
const countable = parts.filter(p => p.state !== 'none');
const allBuilt = countable.length > 0 && countable.every(p => p.state === 'built');
const progSum = countable.reduce((acc, p) => {
  if (p.state === 'built') return acc + 1;
  if (typeof p.done === 'number' && typeof p.of === 'number' && p.of > 0) {
    return acc + Math.max(0, Math.min(1, p.done / p.of));
  }
  return acc;
}, 0);
const ratio = !countable.length ? 0 : allBuilt ? 1 : progSum / countable.length;
let pct = Math.floor(ratio * 100);
if (!allBuilt && pct >= 100) pct = 99;
if (allBuilt) pct = 100;

const partStatusLabel = p => {
  if (p.state === 'built') return 'Built';
  if (p.state === 'none') return 'None';
  if (p.state === 'open') return 'Open';
  if (typeof p.done === 'number' && typeof p.of === 'number' && p.of > 0) {
    return `${p.done} of ${p.of}`;
  }
  return 'Designed';
};

// =========================================================================
// 2. Parse data/log.md (identical rules to js/site.js)
// =========================================================================
const seenDates = {};
const logEntries = logRaw
  .split(/^##\s+/m)
  .slice(1)
  .map(chunk => {
    const [date, ...rest] = chunk.trim().split(/\r?\n/);
    const body = rest.join('\n');
    const photoMatch = body.match(/!\[([^\]]*)\]\(\s*([^)\s]+)\s*\)/);
    const runMatch = body.match(/^run:\s*(https:\/\/(?:machd\.pages\.dev|josef-ami\.github\.io\/mach-daemon-web)\/#\/run\/[\w-]+)\s*$/m);
    const words = body
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/^run:.*$/m, '')
      .trim();
    return {
      date: date.trim(),
      label: formatDateGb(date.trim()),
      photo: photoMatch && /^photos\//.test(photoMatch[2]) ? { alt: photoMatch[1], src: photoMatch[2] } : null,
      run: runMatch ? runMatch[1] : null,
      words,
      id: '',
    };
  });

logEntries.reverse().forEach(e => {
  const n = (seenDates[e.date] = (seenDates[e.date] || 0) + 1);
  e.id = n > 1 ? `${e.date}-${n}` : e.date;
});
logEntries.reverse().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

const latestLogDate = logEntries[0]?.date || '2026-12-27';

// =========================================================================
// 3. Render static HTML fragments
// =========================================================================
const renderLogArticles = (entries, includeId) =>
  entries
    .map(e => {
      const idAttr = includeId ? ` id="${escapeAttr(e.id)}"` : '';
      const photoHtml = e.photo
        ? `\n  <img src="${escapeAttr(e.photo.src)}" alt="${escapeAttr(e.photo.alt)}" loading="lazy">`
        : '';
      const runHtml = e.run
        ? `\n  <a class="run" href="${escapeAttr(e.run)}">See the Run</a>`
        : '';
      return `<article class="entry"${idAttr}>
  <a class="entry-date" href="/log#${escapeAttr(e.id)}"><svg class="entry-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4"/><path d="M16 3v4"/><path d="M3 10h18"/></svg><time datetime="${escapeAttr(e.date)}">${escapeHtml(e.label)}</time></a>
  <p class="entry-words">${escapeHtml(e.words)}</p>${photoHtml}${runHtml}
</article>`;
    })
    .join('\n');

const renderPartsTable = () => {
  const rows = parts
    .map(p => {
      const status = partStatusLabel(p);
      const cls = p.state === 'built' ? ' class="is-built-status"' : '';
      return `    <tr><td>${escapeHtml(p.name)}</td><td data-part-status="${escapeAttr(p.id)}"${cls}>${escapeHtml(status)}</td><td>${escapeHtml(p.line)}</td></tr>`;
    })
    .join('\n');
  return `<table class="spec-table">
  <thead>
    <tr>
      <th scope="col">Subsystem</th>
      <th scope="col">Status</th>
      <th scope="col">Current specification</th>
    </tr>
  </thead>
  <tbody>
${rows}
  </tbody>
</table>`;
};

const renderSpecSheet = () => {
  const groupsHtml = specsData.groups
    .map(g => {
      const rows = g.items
        .map(it => `      <div class="spec-row"><dt>${escapeHtml(it.label)}</dt><dd>${escapeHtml(it.value)}</dd></div>`)
        .join('\n');
      return `    <div class="spec-group">
      <p class="spec-group-title">${escapeHtml(g.group)}</p>
      <dl class="spec-rows">
${rows}
      </dl>
    </div>`;
    })
    .join('\n');
  const ep = specsData.enginePrompt;
  return `<section class="spec-sheet" aria-label="Spec Sheet">
  <h2>${escapeHtml(specsData.heading)}</h2>
  <p class="spec-sheet-note">${escapeHtml(specsData.note)}</p>
${groupsHtml}
  <div class="engine-prompt">
    <h3>${escapeHtml(ep.heading)}</h3>
    <p><a href="${escapeAttr(ep.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(ep.text)}</a></p>
  </div>
</section>`;
};

const renderCalloutsSvg = (fb, cls = 'talos-callouts') => {
  if (!fb || !Array.isArray(fb.callouts) || !fb.callouts.length) return '';
  return `<svg class="${escapeAttr(cls)}" viewBox="0 0 ${fb.width} ${fb.height}" aria-hidden="true">
${fb.callouts.map(c => {
  const tx = (c.tx / 100) * fb.width;
  const ty = (c.ty / 100) * fb.height;
  const ex = (c.ex / 100) * fb.width;
  const ey = (c.ey / 100) * fb.height;
  const lx = (c.lx / 100) * fb.width;
  const ly = (c.ly / 100) * fb.height + 9;
  return `              <line x1="${tx.toFixed(1)}" y1="${ty.toFixed(1)}" x2="${ex.toFixed(1)}" y2="${ey.toFixed(1)}"/><circle cx="${tx.toFixed(1)}" cy="${ty.toFixed(1)}" r="6"/><text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="${escapeAttr(c.anchor || 'start')}">${escapeHtml(c.label)}</text>`;
}).join('\n')}
            </svg>`;
};

const renderBuildsSection = () => {
  const count = buildsData.builds.length;
  const pad2 = n => String(n).padStart(2, '0');
  const stepBtns = buildsData.builds
    .map((b, i) => `<button class="build-step-btn${i === 0 ? ' is-active' : ''}" type="button" data-build-go="${i}" aria-pressed="${i === 0 ? 'true' : 'false'}" aria-label="Show category ${b.num}: ${escapeAttr(b.name)}">${escapeHtml(b.num)}</button>`)
    .join('\n        ');

  const renderVideoBox = (p, extraClass = '') => {
    const m = p.media;
    const scrubAttrs = m.scrubbable
      ? ` data-scrub-zone tabindex="0" role="slider" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" aria-label="${escapeAttr(p.name)} — drag sideways or use arrow keys to move"`
      : '';
    const hintHtml = m.hint ? `\n            <span class="build-hint">${escapeHtml(m.hint)}</span>` : '';
    const cls = extraClass ? ` ${extraClass}` : '';
    return `<div class="build-video-box${cls}"${scrubAttrs}>
            <img class="build-video-still" src="${escapeAttr(m.poster)}" alt="${escapeAttr(m.alt)}" width="${m.width}" height="${m.height}" loading="lazy" decoding="async">
            <video data-src="${escapeAttr(m.src)}" data-poster="${escapeAttr(m.poster)}" width="${m.width}" height="${m.height}" muted loop playsinline preload="none" aria-label="${escapeAttr(m.alt)}"></video>${hintHtml}
          </div>
          <button class="build-play-btn" type="button" aria-pressed="false">Play Video</button>`;
  };

  const slidesHtml = buildsData.builds
    .map((b, bi) => {
      const projects = Array.isArray(b.projects) ? b.projects : [];
      const hasTabs = projects.length > 1;

      // 01. SCARLETTE — preserve exact visual layout & drag behavior
      if (b.id === 'scarlette' && projects.length === 1) {
        const p = projects[0];
        return `      <article class="build-slide build-slide-scarlette" data-build-id="${escapeAttr(b.id)}">
        <div class="build-media-col">
          ${renderVideoBox(p)}
        </div>
        <div class="build-copy-col">
          <p class="build-counter">${escapeHtml(b.num)} / ${pad2(count)}</p>
          <h3>${escapeHtml(b.name)}</h3>
          <p class="build-words">${escapeHtml(p.words)}</p>
          <p class="build-carry">${escapeHtml(b.carryover)}</p>
        </div>
      </article>`;
      }

      // 02. The Racers — tabbed multi-project category
      if (hasTabs) {
        const tabsHtml = projects
          .map((p, pi) => {
            const on = pi === 0;
            return `<button class="build-project-tab${on ? ' is-active' : ''}" type="button" role="tab" id="tab-${escapeAttr(b.id)}-${escapeAttr(p.id)}" aria-selected="${on ? 'true' : 'false'}" aria-controls="panel-${escapeAttr(b.id)}-${escapeAttr(p.id)}" tabindex="${on ? '0' : '-1'}" data-project-go="${pi}">${escapeHtml(p.name)}</button>`;
          })
          .join('\n          ');

        const panelsHtml = projects
          .map((p, pi) => {
            let mediaInner = '';
            if (p.media.type === 'video') {
              const primaryHtml = `<div class="build-media-primary">
                ${renderVideoBox(p)}
              </div>`;
              if (p.companion) {
                const c = p.companion;
                const proofAttr = c.highlightProof ? ' data-proof-ignition' : '';
                mediaInner = `<div class="build-media-pair">
              ${primaryHtml}
              <figure class="build-proof-fig"${proofAttr}>
                <img src="${escapeAttr(c.src)}" alt="${escapeAttr(c.alt)}" width="${c.width}" height="${c.height}" loading="lazy" decoding="async">
                <figcaption>${escapeHtml(c.caption)}</figcaption>
              </figure>
            </div>`;
              } else if (p.secondaryPhoto) {
                const sp = p.secondaryPhoto;
                mediaInner = `<div class="build-media-pair build-media-pair-soccer">
              ${primaryHtml}
              <figure class="build-secondary-fig">
                <img src="${escapeAttr(sp.src)}" alt="${escapeAttr(sp.alt)}" width="${sp.width}" height="${sp.height}" loading="lazy" decoding="async">
                <figcaption>${escapeHtml(sp.caption)}</figcaption>
              </figure>
            </div>`;
              } else {
                mediaInner = primaryHtml;
              }
            } else if (p.media.type === 'image') {
              const maxW = p.media.maxWidth ? ` style="max-width:${Number(p.media.maxWidth)}px"` : '';
              mediaInner = `<div class="build-photo-box"${maxW}>
              <img src="${escapeAttr(p.media.src)}" alt="${escapeAttr(p.media.alt)}" width="${p.media.width}" height="${p.media.height}" loading="lazy" decoding="async">
            </div>`;
            }

            const resultsHtml = Array.isArray(p.results) && p.results.length
              ? `<ul class="build-results">
${p.results.map(r => `            <li${r.highlight ? ' data-win-highlight' : ''}>${escapeHtml(r.text)}</li>`).join('\n')}
          </ul>`
              : '';

            return `        <div class="build-project" role="tabpanel" id="panel-${escapeAttr(b.id)}-${escapeAttr(p.id)}" aria-labelledby="tab-${escapeAttr(b.id)}-${escapeAttr(p.id)}" data-project-id="${escapeAttr(p.id)}" data-project-idx="${pi}">
          <h4 class="build-project-heading">${escapeHtml(p.name)}</h4>
          <div class="build-project-media">
            ${mediaInner}
          </div>
          <div class="build-project-body">
            <p class="build-project-words">${escapeHtml(p.words)}</p>
            ${resultsHtml}
            <p class="build-project-cap">${escapeHtml(p.caption)}</p>
          </div>
        </div>`;
          })
          .join('\n');

        const alsoHtml = b.also ? `\n        <p class="build-also">${escapeHtml(b.also)}</p>` : '';
        const catLineHtml = b.line ? `\n        <p class="build-cat-line">${escapeHtml(b.line)}</p>` : '';
        const creditHtml = b.credit ? `\n        <p class="build-credit">${escapeHtml(b.credit)}</p>` : '';
        const closingHtml = b.closingPhoto
          ? `<div class="build-closing-band">
          <figure class="build-closing-fig">
            <img src="${escapeAttr(b.closingPhoto.src)}" alt="${escapeAttr(b.closingPhoto.alt)}" width="${b.closingPhoto.width}" height="${b.closingPhoto.height}" loading="lazy" decoding="async">
            <figcaption>${escapeHtml(b.closingPhoto.caption)}</figcaption>
          </figure>
          <div class="build-closing-copy">${creditHtml}
            <p class="build-carry build-carry-closing">${escapeHtml(b.carryover)}</p>
          </div>
        </div>`
          : `${creditHtml}\n        <p class="build-carry">${escapeHtml(b.carryover)}</p>`;

        return `      <article class="build-slide build-slide-racers" data-build-id="${escapeAttr(b.id)}">
        <div class="build-cat-head">
          <p class="build-counter">${escapeHtml(b.num)} / ${pad2(count)}</p>
          <h3>${escapeHtml(b.name)}</h3>${catLineHtml}
          <div class="build-project-tabs" role="tablist" aria-label="${escapeAttr(b.name)} projects">
          ${tabsHtml}
          </div>${alsoHtml}
        </div>
        <div class="build-projects-stage">
${panelsHtml}
        </div>
        ${closingHtml}
      </article>`;
      }

      // 03. Self-Driving Cars (Talos — single project, no buttons)
      const p = projects[0];
      const fb = p.fallbackImage;
      const calloutsSvg = renderCalloutsSvg(fb, 'talos-callouts');
      const gallery = Array.isArray(p.gallery) ? p.gallery : [];
      const stripHtml = gallery.length
        ? `<div class="talos-strip" aria-label="Talos photos">
${gallery.map((g, gi) => {
  const shortLabel = g.caption.replace(/\.$/, '');
  return `          <figure class="talos-thumb">
            <button type="button" class="talos-thumb-btn" data-lightbox-idx="${gi}" aria-label="View larger: ${escapeAttr(shortLabel)}">
              <img src="${escapeAttr(g.src)}" alt="${escapeAttr(g.alt)}" width="${g.width}" height="${g.height}" loading="lazy" decoding="async">
            </button>
            <figcaption>${escapeHtml(g.caption)}</figcaption>
          </figure>`;
}).join('\n')}
        </div>`
        : '';

      const resultsHtml = Array.isArray(p.results) && p.results.length
        ? `<ul class="build-results">
${p.results.map(r => `            <li>${escapeHtml(r.text)}</li>`).join('\n')}
          </ul>`
        : '';

      const lightboxData = JSON.stringify(gallery.map(g => ({
        src: g.src,
        width: g.width,
        height: g.height,
        alt: g.alt,
        caption: g.caption,
        callouts: !!g.callouts,
      }))).replace(/</g, '\\u003c');

      const otherHtml = b.otherNote
        ? `<div class="talos-other">
          <p class="talos-other-note">${escapeHtml(b.otherNote)}</p>${b.otherPhoto ? `
          <figure class="talos-other-fig">
            <img src="${escapeAttr(b.otherPhoto.src)}" alt="${escapeAttr(b.otherPhoto.alt)}" width="${b.otherPhoto.width}" height="${b.otherPhoto.height}" loading="lazy" decoding="async">
          </figure>` : ''}
        </div>`
        : '';

      return `      <article class="build-slide build-slide-talos" data-build-id="${escapeAttr(b.id)}">
        <div class="build-cat-head">
          <p class="build-counter">${escapeHtml(b.num)} / ${pad2(count)}</p>
          <h3>${escapeHtml(b.name)}</h3>
        </div>
        <div class="build-project talos-project" data-project-id="${escapeAttr(p.id)}" data-project-idx="0">
          <div class="build-project-media">
            <div class="talos-stage">
              <div class="talos-video-wrap">
                ${renderVideoBox(p, 'talos-video-box')}
              </div>
              <div class="talos-fallback-wrap">
                <img src="${escapeAttr(fb.src)}" alt="${escapeAttr(fb.alt)}" width="${fb.width}" height="${fb.height}" loading="lazy" decoding="async">
                ${calloutsSvg}
              </div>
            </div>
            ${stripHtml}
          </div>
          <div class="build-project-body">
            <p class="build-project-words">${escapeHtml(p.words)}</p>
            ${resultsHtml}
            <p class="build-project-cap"><span class="talos-cap-video">${escapeHtml(p.caption)}</span><span class="talos-cap-fallback">${escapeHtml(fb.caption)}</span></p>
            <p class="build-spec-line">${escapeHtml(p.specLine)}</p>
            <p class="build-credit">${escapeHtml(b.credit)}</p>
            <p class="build-carry">${escapeHtml(b.carryover)}</p>
          </div>
        </div>
        ${otherHtml}
        <script type="application/json" id="talos-gallery-data">${lightboxData}</script>
        <dialog class="talos-lightbox" id="talos-lightbox" aria-label="Talos photos">
          <div class="talos-lightbox-bar">
            <span class="talos-lightbox-count" data-lightbox-count>1 / ${gallery.length}</span>
            <div class="talos-lightbox-actions">
              <button type="button" class="build-nav-btn" data-lightbox-prev>Prev<span class="sr-only"> photo</span></button>
              <button type="button" class="build-nav-btn" data-lightbox-next>Next<span class="sr-only"> photo</span></button>
              <button type="button" class="build-nav-btn" data-lightbox-close>Close<span class="sr-only"> photo</span></button>
            </div>
          </div>
          <div class="talos-lightbox-stage">
            <img class="talos-lightbox-img" data-lightbox-img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" alt="" width="${fb.width}" height="${fb.height}">
            <div class="talos-lightbox-callouts" data-lightbox-callouts hidden>${calloutsSvg}</div>
          </div>
          <p class="talos-lightbox-cap" data-lightbox-cap></p>
        </dialog>
      </article>`;
    })
    .join('\n');

  return `<section class="builds" id="builds" tabindex="-1" aria-label="${escapeAttr(buildsData.heading)}">
  <div class="builds-inner">
    <div class="builds-top">
      <div class="builds-head">
        <h2>${escapeHtml(buildsData.heading)}</h2>
        <p>${escapeHtml(buildsData.line)}</p>
      </div>
      <div class="builds-nav" aria-label="Category selector">
        <span class="build-counter" data-build-counter aria-live="polite" style="margin:0 6px 0 0;">01 / ${pad2(count)}</span>
        <button class="build-nav-btn" type="button" data-build-prev>Prev<span class="sr-only"> category</span></button>
        ${stepBtns}
        <button class="build-nav-btn" type="button" data-build-next>Next<span class="sr-only"> category</span></button>
      </div>
    </div>
    <div class="builds-stage">
${slidesHtml}
    </div>
  </div>
</section>`;
};

// =========================================================================
// 4. Unified Schema.org JSON-LD @graph builder
// =========================================================================
const ORG_ID = `${origin}/#organization`;
const WEBSITE_ID = `${origin}/#website`;
const SHOLOK_ID = `${origin}/#sholok`;
const SHANTO_ID = `${origin}/#shanto`;
const MEGHNAD_ID = `${origin}/#meghnad`;
const APP_ID = `${origin}/#mach-daemon`;
const SHARE_IMG = `${origin}/img/share.jpg`;

const orgNode = {
  '@type': ['Organization', 'SportsTeam'],
  '@id': ORG_ID,
  name: site.brandName,
  alternateName: site.alternateNames,
  url: `${origin}/`,
  logo: {
    '@type': 'ImageObject',
    url: `${origin}/img/icon-512.png`,
    width: 512,
    height: 512,
  },
  image: SHARE_IMG,
  email: site.email,
  sport: 'Formula Student',
  location: {
    '@type': 'Place',
    name: `${site.location.city}, ${site.location.country}`,
    address: {
      '@type': 'PostalAddress',
      addressLocality: site.location.city,
      addressCountry: site.location.countryCode,
    },
  },
  areaServed: {
    '@type': 'Country',
    name: site.location.country,
  },
  award: 'Bronze Medal (3rd in Asia-Pacific, 1st in Bangladesh, highest score in the Open round), Future Engineers, World Robotics Olympiad Asia-Pacific Open Championship 2026 (as Team Blueprint)',
  founder: [{ '@id': SHOLOK_ID }, { '@id': SHANTO_ID }],
  member: [{ '@id': SHOLOK_ID }, { '@id': SHANTO_ID }],
  sameAs: site.sameAs,
  knowsAbout: [
    'Formula Student',
    'Motorsport engineering',
    'Steel tube spaceframe chassis',
    'Race telemetry',
    'Autonomous vehicles',
  ],
};

const sholokNode = {
  '@type': 'Person',
  '@id': SHOLOK_ID,
  name: 'Syed Subeh-Sadik Sholok',
  alternateName: 'Sholok',
  affiliation: {
    '@type': 'CollegeOrUniversity',
    name: 'Military Institute of Science and Technology (MIST)',
  },
  memberOf: { '@id': ORG_ID },
};

const shantoNode = {
  '@type': 'Person',
  '@id': SHANTO_ID,
  name: 'Shamman Rahin Shanto',
  alternateName: 'Shanto',
  affiliation: {
    '@type': 'CollegeOrUniversity',
    name: 'Islamic University of Technology (IUT)',
  },
  memberOf: { '@id': ORG_ID },
};

const websiteNode = {
  '@type': 'WebSite',
  '@id': WEBSITE_ID,
  url: `${origin}/`,
  name: site.brandName,
  inLanguage: 'en',
  publisher: { '@id': ORG_ID },
};

const meghnadNode = {
  '@type': 'Vehicle',
  '@id': MEGHNAD_ID,
  name: 'Meghnad',
  vehicleConfiguration: 'Formula Student race car',
  manufacturer: { '@id': ORG_ID },
  description: `Full-scale Formula Student race car designed in Dhaka, Bangladesh: 69-tube steel spaceframe (51 kg bare frame), double wishbones at all four corners, 10-inch rims with 18-inch slicks, steering (30°/22°) and seat drawn, engine not chosen yet, no wings. Currently ${pct}% built, targeting Formula SAE Japan in August 2027 (entry not confirmed yet).`,
  image: `${origin}/img/dawn/wide/fallback-0.webp`,
  url: `${origin}/car`,
};

const machDaemonNode = {
  '@type': 'SoftwareApplication',
  '@id': APP_ID,
  name: 'Mach Daemon',
  applicationCategory: 'SportsApplication',
  operatingSystem: 'Android',
  installUrl: site.clubUrl,
  url: `${origin}/mach-daemon`,
  description: 'Standalone Android race telemetry app recording braking, cornering and acceleration (g-g diagram / Envelope) on any motorcycle or car using only a phone, with optional leaderboards by vehicle class and a separate distance-only club tracking 4,620 km from Dhaka to Tokoname, Aichi, Japan. Planned for use on Meghnad.',
  author: { '@id': ORG_ID },
  publisher: { '@id': ORG_ID },
};

const PAGES = [
  {
    file: 'index.html',
    url: `${origin}/`,
    md: 'index.md',
    mdUrl: `${origin}/index.md`,
    crumbName: 'Home',
    title: 'Tungsten Icarus Racing — Motorsport Engineering, Bangladesh',
    description: 'Tungsten Icarus Racing in Bangladesh: building Meghnad (Formula Student race car) and Mach Daemon telemetry. WRO APAC 2026 bronze medallists.',
    ogAlt: 'Tungsten Icarus Racing — Meghnad Formula Student race car concept at sunset',
    buildGraph(page) {
      const pageId = `${page.url}#webpage`;
      const crumbId = `${page.url}#breadcrumb`;
      return [
        orgNode,
        sholokNode,
        shantoNode,
        websiteNode,
        {
          '@type': 'WebPage',
          '@id': pageId,
          url: page.url,
          name: page.title,
          description: page.description,
          inLanguage: 'en',
          isPartOf: { '@id': WEBSITE_ID },
          about: { '@id': ORG_ID },
          mainEntity: { '@id': ORG_ID },
          mentions: [{ '@id': MEGHNAD_ID }, { '@id': APP_ID }],
          breadcrumb: { '@id': crumbId },
        },
        {
          '@type': 'BreadcrumbList',
          '@id': crumbId,
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Home', item: `${origin}/` },
          ],
        },
      ];
    },
    lastmodDeps: ['index.html', 'data/parts.json', 'data/builds.json', 'data/log.md'],
  },
  {
    file: 'car.html',
    url: `${origin}/car`,
    md: 'car.md',
    mdUrl: `${origin}/car.md`,
    crumbName: 'Car Specs',
    title: 'Meghnad Formula Student Race Car — Tungsten Icarus Racing',
    description: 'Engineering specs and live build status of Meghnad: a 69-tube steel spaceframe Formula Student race car from Bangladesh targeting Formula SAE Japan 2027.',
    ogAlt: 'Meghnad Formula Student race car chassis rendered against a dark horizon before dawn',
    buildGraph(page) {
      const pageId = `${page.url}#webpage`;
      const crumbId = `${page.url}#breadcrumb`;
      return [
        orgNode,
        sholokNode,
        shantoNode,
        websiteNode,
        meghnadNode,
        {
          '@type': 'WebPage',
          '@id': pageId,
          url: page.url,
          name: page.title,
          description: page.description,
          inLanguage: 'en',
          isPartOf: { '@id': WEBSITE_ID },
          about: { '@id': MEGHNAD_ID },
          mainEntity: { '@id': MEGHNAD_ID },
          breadcrumb: { '@id': crumbId },
        },
        {
          '@type': 'BreadcrumbList',
          '@id': crumbId,
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Home', item: `${origin}/` },
            { '@type': 'ListItem', position: 2, name: page.crumbName, item: page.url },
          ],
        },
      ];
    },
    lastmodDeps: ['car.html', 'data/parts.json'],
  },
  {
    file: 'mach-daemon.html',
    url: `${origin}/mach-daemon`,
    md: 'mach-daemon.md',
    mdUrl: `${origin}/mach-daemon.md`,
    crumbName: 'Mach Daemon',
    title: 'Mach Daemon Race Telemetry App — Tungsten Icarus Racing',
    description: 'Mach Daemon records braking, cornering, and acceleration g-g race telemetry on any bike or car using only an Android phone. Private rides, distance club.',
    ogAlt: 'Mach Daemon race telemetry g-g envelope diagram on dark background',
    buildGraph(page) {
      const pageId = `${page.url}#webpage`;
      const crumbId = `${page.url}#breadcrumb`;
      return [
        orgNode,
        sholokNode,
        shantoNode,
        websiteNode,
        machDaemonNode,
        {
          '@type': 'WebPage',
          '@id': pageId,
          url: page.url,
          name: page.title,
          description: page.description,
          inLanguage: 'en',
          isPartOf: { '@id': WEBSITE_ID },
          about: { '@id': APP_ID },
          mainEntity: { '@id': APP_ID },
          breadcrumb: { '@id': crumbId },
        },
        {
          '@type': 'BreadcrumbList',
          '@id': crumbId,
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Home', item: `${origin}/` },
            { '@type': 'ListItem', position: 2, name: page.crumbName, item: page.url },
          ],
        },
      ];
    },
    lastmodDeps: ['mach-daemon.html', 'data/club.json'],
  },
  {
    file: 'back.html',
    url: `${origin}/back`,
    md: 'back.md',
    mdUrl: `${origin}/back.md`,
    crumbName: 'Back the Car',
    title: 'Sponsor Meghnad — Tungsten Icarus Racing, Bangladesh',
    description: 'Sponsor Tungsten Icarus Racing in Bangladesh: 12 places open on Meghnad, WRO APAC 2026 bronze track record, live preview, and how to ask for the deck.',
    ogAlt: 'Tungsten Icarus Racing sponsorship preview garage scene',
    buildGraph(page) {
      const pageId = `${page.url}#webpage`;
      const crumbId = `${page.url}#breadcrumb`;
      return [
        orgNode,
        sholokNode,
        shantoNode,
        websiteNode,
        {
          '@type': 'WebPage',
          '@id': pageId,
          url: page.url,
          name: page.title,
          description: page.description,
          inLanguage: 'en',
          isPartOf: { '@id': WEBSITE_ID },
          about: { '@id': ORG_ID },
          mainEntity: { '@id': ORG_ID },
          breadcrumb: { '@id': crumbId },
        },
        {
          '@type': 'BreadcrumbList',
          '@id': crumbId,
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Home', item: `${origin}/` },
            { '@type': 'ListItem', position: 2, name: page.crumbName, item: page.url },
          ],
        },
      ];
    },
    lastmodDeps: ['back.html', 'data/parts.json'],
  },
  {
    file: 'log.html',
    url: `${origin}/log`,
    md: 'log.md',
    mdUrl: `${origin}/log.md`,
    crumbName: 'Log',
    title: 'Meghnad Build Log — Tungsten Icarus Racing, Bangladesh',
    description: 'Chronological engineering build log of Meghnad, a Formula Student race car in Bangladesh, plus hardware and Mach Daemon telemetry updates.',
    ogAlt: 'Tungsten Icarus Racing engineering build log',
    buildGraph(page) {
      const pageId = `${page.url}#webpage`;
      const crumbId = `${page.url}#breadcrumb`;
      const blogId = `${page.url}#blog`;
      const postNodes = logEntries.map(e => {
        const node = {
          '@type': 'BlogPosting',
          '@id': `${page.url}#${e.id}`,
          url: `${page.url}#${e.id}`,
          headline: e.words.length > 100 ? e.words.slice(0, 97).trimEnd() + '...' : e.words,
          articleBody: e.words,
          datePublished: e.date,
          author: { '@id': ORG_ID },
          publisher: { '@id': ORG_ID },
          isPartOf: { '@id': blogId },
        };
        if (e.photo) node.image = `${origin}/${e.photo.src}`;
        return node;
      });
      return [
        orgNode,
        sholokNode,
        shantoNode,
        websiteNode,
        {
          '@type': 'Blog',
          '@id': blogId,
          name: 'Meghnad Build Log',
          url: page.url,
          description: page.description,
          publisher: { '@id': ORG_ID },
          blogPost: postNodes.map(n => ({ '@id': n['@id'] })),
        },
        ...postNodes,
        {
          '@type': 'WebPage',
          '@id': pageId,
          url: page.url,
          name: page.title,
          description: page.description,
          inLanguage: 'en',
          isPartOf: { '@id': WEBSITE_ID },
          about: { '@id': blogId },
          mainEntity: { '@id': blogId },
          breadcrumb: { '@id': crumbId },
        },
        {
          '@type': 'BreadcrumbList',
          '@id': crumbId,
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Home', item: `${origin}/` },
            { '@type': 'ListItem', position: 2, name: page.crumbName, item: page.url },
          ],
        },
      ];
    },
    lastmodDeps: ['log.html', 'data/log.md'],
  },
];

const renderHeadMeta = page => {
  const graph = {
    '@context': 'https://schema.org',
    '@graph': page.buildGraph(page),
  };
  return `<title>${escapeHtml(page.title)}</title>
<meta name="description" content="${escapeAttr(page.description)}">
<link rel="canonical" href="${escapeAttr(page.url)}">
<link rel="alternate" type="text/markdown" href="${escapeAttr(page.md)}" title="${escapeAttr(page.crumbName)} (Markdown)">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${escapeAttr(site.brandName)}">
<meta property="og:locale" content="en_GB">
<meta property="og:title" content="${escapeAttr(page.title)}">
<meta property="og:description" content="${escapeAttr(page.description)}">
<meta property="og:url" content="${escapeAttr(page.url)}">
<meta property="og:image" content="${escapeAttr(SHARE_IMG)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${escapeAttr(page.ogAlt)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${escapeAttr(page.title)}">
<meta name="twitter:description" content="${escapeAttr(page.description)}">
<meta name="twitter:image" content="${escapeAttr(SHARE_IMG)}">
<script type="application/ld+json">
${safeJsonLd(graph)}
</script>`;
};

// =========================================================================
// 5. Update all 5 HTML files
// =========================================================================
for (const page of PAGES) {
  let html = readText(page.file);
  html = replaceBlock(html, 'HEAD-META', renderHeadMeta(page));
  if (page.file === 'index.html') {
    html = replaceBlock(html, 'BUILDS', renderBuildsSection());
    html = replaceBlock(html, 'LOG-HOME', renderLogArticles(logEntries.slice(0, 3), false));
  } else if (page.file === 'log.html') {
    html = replaceBlock(html, 'LOG-ALL', renderLogArticles(logEntries, true));
  } else if (page.file === 'car.html') {
    html = replaceBlock(html, 'SPEC-SHEET', renderSpecSheet());
    html = replaceBlock(html, 'PARTS-TABLE', renderPartsTable());
  }
  // Sync visible <span data-percent>...</span> placeholders for non-JS crawlers
  html = html.replace(/<span data-percent>[^<]*<\/span>/g, `<span data-percent>${pct}%</span>`);
  writeText(page.file, html);
}

// =========================================================================
// 6. Generate robots.txt
// =========================================================================
const crawlers = [
  '*',
  'Googlebot',
  'Bingbot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'GPTBot',
  'Claude-SearchBot',
  'Claude-User',
  'ClaudeBot',
  'PerplexityBot',
  'Perplexity-User',
  'CCBot',
  'Google-Extended',
  'Applebot',
  'Applebot-Extended',
  'DuckAssistBot',
  'MistralAI-Index',
  'meta-webindexer',
];
const robotsBody =
  crawlers
    .map(ua => `User-agent: ${ua}\nAllow: /\nDisallow: /private/\nDisallow: /tests/\nDisallow: /scripts/\n`)
    .join('\n') +
  `\nSitemap: ${origin}/sitemap.xml\n`;
writeText('robots.txt', robotsBody);

// =========================================================================
// 7. Generate sitemap.xml (truthful git / log dates only)
// =========================================================================
const urlEntries = PAGES.map(page => {
  const lastmod = gitDate(...page.lastmodDeps) || latestLogDate;
  return `  <url>
    <loc>${escapeHtml(page.url)}</loc>
    <lastmod>${lastmod}</lastmod>
  </url>`;
}).join('\n');

const sitemapBody = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urlEntries}
</urlset>
`;
writeText('sitemap.xml', sitemapBody);

// =========================================================================
// 8. Generate per-page Markdown companions, llms.txt, and llms-full.txt
// =========================================================================
const partsMdTable = [
  '| Subsystem | Status | Current specification |',
  '| --- | --- | --- |',
  ...parts.map(p => `| ${p.name} | ${partStatusLabel(p)} | ${p.line} |`),
].join('\n');

const logMdEntries = logEntries
  .map(e => {
    const lines = [`### ${e.label} (${e.date})`, '', e.words];
    if (e.photo) lines.push('', `![${e.photo.alt}](${e.photo.src})`);
    if (e.run) lines.push('', `[See the Run](${e.run})`);
    return lines.join('\n');
  })
  .join('\n\n');

const pressMdList = [
  '- **The Daily Star** (30 September 2026): [Bangladeshi team wins bronze at WRO Asia-Pacific Open Championship 2026](https://www.thedailystar.net/news/technology/news/bangladeshi-team-wins-bronze-wro-asia-pacific-open-championship-2026-4287001)',
  '- **Prothom Alo** (4 October 2026): [চালক ছাড়াই ছুটে ব্রোঞ্জ জিতেছে বাংলাদেশের গাড়ি](https://www.prothomalo.com/lifestyle/n6i0r2gge9)',
  '- **The Business Standard** (28 September 2026): [Bangladesh\'s Team Blueprint wins bronze at WRO Asia-Pacific championship](https://www.tbsnews.net/economy/corporates/bangladeshs-team-blueprint-wins-bronze-wro-asia-pacific-championship-1556211)',
  '- Also covered by Bigganchinta, Kishor Alo and RTV.',
].join('\n');

const specsMdTable = specsData.groups
  .flatMap(g => g.items.map(it => `| ${g.group} | ${it.label} | ${it.value} |`))
  .join('\n');

const buildsMdList = buildsData.builds
  .map(b => {
    const lines = [`### ${b.num}. ${b.name}`];
    if (b.line) lines.push('', b.line);
    for (const p of b.projects || []) {
      if ((b.projects || []).length > 1 || b.id === 'talos') {
        lines.push('', `#### ${p.name}`);
      }
      lines.push('', p.words);
      if (Array.isArray(p.results) && p.results.length) {
        lines.push('', ...p.results.map(r => `- ${r.text}`));
      }
      if (p.caption) lines.push('', p.caption);
      if (p.specLine) lines.push('', p.specLine);
    }
    if (b.also) lines.push('', b.also);
    if (b.credit) lines.push('', b.credit);
    if (b.carryover) lines.push('', `Carries over: ${b.carryover}`);
    if (b.otherNote) lines.push('', b.otherNote);
    return lines.join('\n');
  })
  .join('\n\n');

const whyUsMd = `## Why Us

- **We've done this at a smaller scale.** We designed, built and programmed a self-driving car. It took bronze in Asia-Pacific.
- **You back a car and an app.** The car races at events. Mach Daemon is for riders and drivers all year.
- **You won't be a small logo in a crowd.** Two people. 12 places. You deal with the people who build the car.
- **You see where it goes.** Every step is in the public log. Sponsors get a spending report every month.

**Why our own team?**
Committees make minutes.
We make race cars.`;

const indexMd = `# Tungsten Icarus Racing

Canonical URL: ${origin}/

Motorsport and engineering team in Dhaka, Bangladesh, led by Syed Subeh-Sadik Sholok (Military Institute of Science and Technology, MIST) and Shamman Rahin Shanto (Islamic University of Technology, IUT).

Entity note: Tungsten Icarus Racing is a full-scale Formula Student and motorsport engineering team in Dhaka, Bangladesh (formerly **Team Blueprint** at the World Robotics Olympiad Asia-Pacific Open Championship 2026). Unrelated to European F1 in Schools or STEM Racing teams.

## Active programs

- **Meghnad** — Full-scale Formula Student race car. Fully designed (handling, brakes and cooling simulated), currently ${pct}% built. 69-tube steel spaceframe (51 kg bare frame), double wishbones at all four corners, 10-inch rims with 18-inch slicks, steering (30°/22°) and seat drawn, engine not chosen yet, no wings. Target: Formula SAE Japan, August 2027 (entry not confirmed yet). Details: [Car Specs](car.md)
- **Mach Daemon** — Standalone Android race telemetry app recording braking, cornering and acceleration (g-g diagram / Envelope) on any motorcycle or car using only a phone. Optional leaderboards by vehicle class; separate distance-only club tracking ${club.goalKm.toLocaleString('en-GB')} km from Dhaka to Tokoname, Aichi, Japan. Planned for use on Meghnad. Details: [Mach Daemon](mach-daemon.md)

## Track record

Before Meghnad, Syed Subeh-Sadik Sholok (MIST) and Shamman Rahin Shanto (IUT) built **Talos** in Dhaka, Bangladesh as **Team Blueprint** with Azmain Sheikh Rubayed (Northern University Bangladesh): an autonomous self-driving car running onboard YOLOv8 vision, LiDAR, Raspberry Pi 5 and STM32 with no cloud link.

- **1st** in Bangladesh national round (autonomous vehicle)
- **3rd** in Asia-Pacific (Bronze), Future Engineers — highest score in the Open round, 149 teams from 25 countries, World Robotics Olympiad Asia-Pacific Open Championship 2026, Hyderabad

### Press coverage

${pressMdList}

## ${buildsData.heading}

${buildsData.line}

${buildsMdList}

${whyUsMd}

## Build log (latest)

${logMdEntries}

## Social and contact

- Instagram: ${site.instagram}
- Facebook: ${site.facebook}
- 12 sponsor places open on Meghnad. Preview and deck request: [Back the Car](back.md)
- Contact: ${site.email}
- Full log: [Log](log.md)
`;

const carMd = `# Meghnad Formula Student Race Car

Canonical URL: ${origin}/car

Meghnad is a full-scale Formula Student race car engineered by Tungsten Icarus Racing in Dhaka, Bangladesh. The car is fully designed — handling, brakes and cooling are simulated — and stands at ${pct}% built, with 69 steel spaceframe tubes and no wings, targeting Formula SAE Japan in August 2027 (entry not confirmed yet).

## ${specsData.heading}

${specsData.note}

| Group | Item | Value |
| --- | --- | --- |
${specsMdTable}

**${specsData.enginePrompt.heading}** [${specsData.enginePrompt.text}](${specsData.enginePrompt.url})

## Subsystem specifications and build status

${partsMdTable}

## Questions and engineering facts

- **Competition target:** Formula SAE Japan, August 2027 — an international university race-car engineering competition. Entry not confirmed yet.
- **Why Meghnad has no wings:** None. Less to break. The engineering focus stays on a stiff 69-tube steel spaceframe, double wishbone suspension at all four corners, reliable brakes and cooling.
- **Who builds Meghnad:** Tungsten Icarus Racing, a full-scale Formula Student and motorsport engineering team in Dhaka, Bangladesh led by Syed Subeh-Sadik Sholok (MIST) and Shamman Rahin Shanto (IUT). Unrelated to European F1 in Schools or STEM Racing teams.
- **Prior engineering track record:** Formerly Team Blueprint with Azmain Sheikh Rubayed (Northern University Bangladesh), builders of Talos — an autonomous self-driving car (onboard YOLOv8 vision, LiDAR, Raspberry Pi 5, STM32, no cloud link) that placed 1st in Bangladesh and 3rd in Asia-Pacific (Bronze, highest score in the Open round, 149 teams from 25 countries) at the World Robotics Olympiad Asia-Pacific Open Championship 2026 in Hyderabad.
- **Telemetry and build log:** Planned to run [Mach Daemon](mach-daemon.md). Follow progress in the [build log](log.md), return to the [overview](index.md), or request sponsorship details on [Back the Car](back.md).

## Press coverage

${pressMdList}
`;

const machDaemonMd = `# Mach Daemon Race Telemetry App

Canonical URL: ${origin}/mach-daemon

Mach Daemon is a standalone Android race telemetry app built by Tungsten Icarus Racing in Dhaka, Bangladesh. Using only a phone, it records how hard a rider or driver brakes, corners and accelerates (g-g diagram / Envelope) on any motorcycle or car, alongside a private distance-only club tracking ${club.goalKm.toLocaleString('en-GB')} km from Dhaka to Tokoname, Aichi, Japan.

Club and Android early-version download page: ${site.clubUrl}

Android only for now. For the track and the road. The limits still apply.

## Capabilities at a glance

| Capability | Details |
| --- | --- |
| Axes recorded | Braking, cornering and acceleration (g-g diagram / Envelope) |
| Platform | Android — early version out now |
| Hardware required | Phone sensors only, no external logger needed |
| Compatible vehicles | Any motorcycle or car |
| Leaderboards | By vehicle class, for bikes and cars. Runs start private. You choose what goes public. |
| Privacy and club | The club counts distance only, and shows only its total. Leaderboards are separate. |
| Race car integration | Planned for use on Meghnad |

## Questions and answers

- **What a g-g diagram (Envelope) shows:** Sideways cornering force across, braking down and acceleration up — the same style of corner-by-corner record racing teams review, recorded directly on your phone.
- **Bike and car compatibility:** Works on any motorcycle or car with only an Android phone. An early version is out now through the club page.
- **Privacy and road safety:** Runs start private. You choose what goes public. The club counts distance only. For the track and the road.
- **Who builds Mach Daemon:** Built by Tungsten Icarus Racing in Dhaka, Bangladesh — Syed Subeh-Sadik Sholok (MIST) and Shamman Rahin Shanto (IUT), World Robotics Olympiad Asia-Pacific 2026 bronze medallists (as Team Blueprint).

Related: [Home](index.md) · [Car Specs](car.md) · [Log](log.md) · [Back the Car](back.md)
`;

const backMd = `# Sponsor Meghnad — Tungsten Icarus Racing

Canonical URL: ${origin}/back

Tungsten Icarus Racing in Dhaka, Bangladesh has 12 sponsor places open on Meghnad, a designed Formula Student race car (${pct}% built) targeting Formula SAE Japan in August 2027 (entry not confirmed yet). Built by the World Robotics Olympiad Asia-Pacific 2026 bronze medallists (3rd in Asia-Pacific, Future Engineers — 149 teams from 25 countries).

${whyUsMd}

## At a glance

| Item | Verified detail |
| --- | --- |
| Sponsor places | 12 places open on the car |
| Track record | World Robotics Olympiad Asia-Pacific Open Championship 2026 Bronze — 3rd in Asia-Pacific (Future Engineers), 149 teams from 25 countries, 1st in Bangladesh, highest score in the Open round (as Team Blueprint) |
| National press | The Daily Star, Prothom Alo, The Business Standard, plus Bigganchinta, Kishor Alo and RTV |
| Car status | Designed — handling, brakes and cooling simulated — ${pct}% built |
| Competition target | Formula SAE Japan, August 2027 — entry not confirmed yet |
| Contact | ${site.email} |

## Questions and answers

- **Who we are:** An engineering team in Bangladesh building Meghnad, a Formula Student race car, alongside standalone race telemetry software (Mach Daemon). We won bronze at the World Robotics Olympiad Asia-Pacific Open Championship 2026 in Hyderabad (3rd in Asia-Pacific, Future Engineers — 149 teams from 25 countries, highest score in the Open round, 1st in Bangladesh) with a self-driving car built from scratch. Led by Syed Subeh-Sadik Sholok (MIST) and Shamman Rahin Shanto (IUT).
- **What a sponsor gets:** Your name on the car, in every build and race video, and beside the story. 12 places open. Full details are in the deck.
- **Where the build stands:** Designed — handling, brakes and cooling are already simulated. ${pct}% built. See [Car Specs](car.md) and the [build log](log.md).
- **What Mach Daemon is:** [Mach Daemon](mach-daemon.md) is the app we're building alongside the car. It gives any rider or driver the kind of record a racing team keeps. An early version is out now, for Android.
- **Target:** Formula SAE Japan, August 2027 — an international university race-car engineering competition. Entry not confirmed yet.
- **The deck:** Write to Sholok at ${site.email}.

## Press coverage

${pressMdList}
`;

const logPageMd = `# Meghnad Build Log — Tungsten Icarus Racing

Canonical URL: ${origin}/log

Chronological engineering build log of Meghnad — a full-scale Formula Student race car engineered by Tungsten Icarus Racing in Dhaka, Bangladesh — alongside hardware and Mach Daemon race telemetry updates.

Every physical step is posted newest first, from the first cut of the 69-tube steel spaceframe through double wishbone suspension, steering, seat, engine choice and 10-inch wheels (no wings). Meghnad is fully designed — handling, brakes and cooling simulated — and currently ${pct}% built, targeting Formula SAE Japan in August 2027 (entry not confirmed yet). Each dated entry has its own permanent anchor link, optional workshop photo, and linked Mach Daemon run once testing begins.

## Entries

${logMdEntries}

Follow the build: [Instagram](${site.instagram}) · [Facebook](${site.facebook})

Related: [Home](index.md) · [Car Specs](car.md) · [Mach Daemon](mach-daemon.md) · [Back the Car](back.md)
`;

const llmsTxt = `# Tungsten Icarus Racing

> Motorsport and engineering team in Dhaka, Bangladesh building **Meghnad** (a full-scale Formula Student race car, currently ${pct}% built, targeting Formula SAE Japan in August 2027 — entry not confirmed yet) and **Mach Daemon** (a standalone Android race telemetry app). Formerly **Team Blueprint** at the World Robotics Olympiad Asia-Pacific Open Championship 2026 (Bronze, 3rd in Asia-Pacific, Future Engineers — 149 teams from 25 countries, 1st in Bangladesh, highest score in the Open round). Unrelated to European F1 in Schools or STEM Racing teams.

Led by Syed Subeh-Sadik Sholok (Military Institute of Science and Technology, MIST) and Shamman Rahin Shanto (Islamic University of Technology, IUT).

- Instagram: ${site.instagram}
- Facebook: ${site.facebook}

## Pages (Markdown companions)

- [Home](${origin}/index.md): Overview of Tungsten Icarus Racing, Meghnad, WRO APAC 2026 track record, Built Before Meghnad, Mach Daemon, Why Us, and latest build log.
- [Car Specs](${origin}/car.md): Engineering spec sheet and live build status of Meghnad (69-tube steel spaceframe, 51 kg bare frame, double wishbone suspension, no wings, engine not chosen yet).
- [Mach Daemon](${origin}/mach-daemon.md): Standalone Android race telemetry app (g-g diagram / Envelope), optional vehicle-class leaderboards, and separate distance-only club (4,620 km Dhaka to Tokoname, Aichi, Japan).
- [Back the Car](${origin}/back.md): Why Us, sponsorship overview (12 places open), track record summary, and deck request contact (${site.email}).
- [Build Log](${origin}/log.md): Chronological engineering build log of Meghnad, newest first.

## Complete reference and structured data

- [Full factual dossier](${origin}/llms-full.txt): Single-file Markdown reference combining all five pages, spec sheet, previous builds, press citations, and build log entries.
- [Live parts JSON](${origin}/data/parts.json): Machine-readable subsystem build status powering the live percentage (${pct}%).
- [Spec sheet JSON](${origin}/data/specs.json): Calculated design figures for Meghnad.
- [Previous builds JSON](${origin}/data/builds.json): SCARLETTE, The Racers, and Self-Driving Cars (Talos).

## ${buildsData.heading}

${buildsMdList}

## Verified press coverage

${pressMdList}
`;

const llmsFullTxt = [
  indexMd,
  '---',
  carMd,
  '---',
  machDaemonMd,
  '---',
  backMd,
  '---',
  logPageMd,
].join('\n\n');

writeText('index.md', indexMd);
writeText('car.md', carMd);
writeText('mach-daemon.md', machDaemonMd);
writeText('back.md', backMd);
writeText('log.md', logPageMd);
writeText('llms.txt', llmsTxt);
writeText('llms-full.txt', llmsFullTxt);

// Sanity verify generated JSON-LD parses cleanly on every page
for (const page of PAGES) {
  const html = readText(page.file);
  const m = html.match(/<script type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/);
  if (!m) throw new Error(`Missing JSON-LD in ${page.file}`);
  const parsed = JSON.parse(m[1]);
  if (!Array.isArray(parsed['@graph']) || parsed['@graph'].length < 4) {
    throw new Error(`Invalid @graph in ${page.file}`);
  }
}

console.log(`SEO/GEO build complete: ${PAGES.length} HTML pages, ${logEntries.length} log ${logEntries.length === 1 ? 'entry' : 'entries'}, ${pct}% built, sitemap.xml, robots.txt, llms.txt, llms-full.txt, 5 .md companions.`);

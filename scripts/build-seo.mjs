#!/usr/bin/env node
// Zero-dependency SEO, GEO, AEO, AIO & LLMO generator for Tungsten Icarus Racing.
// Reads data/site.json, data/parts.json, data/specs.json, data/builds.json, data/club.json,
// data/log.md, and data/posts/*.md, then deterministically syncs:
// - Minified css/site.min.css
// - All 5 core HTML templates + Wave 1-2 standalone HTML pages (/builds/talos, /team, /press, /bn, /guides/gg-diagram, /log/<slug>)
// - Complete JSON-LD @graph (Organization/SportsTeam, Person w/ aliases, Vehicle w/ specs, SoftwareApplication, VideoObject, TechArticle, WebPage w/ speakable & dateModified, BreadcrumbList)
// - Per-page Markdown companions (.md), llms.txt, llms-full.txt, data/entity.json
// - Truthful content-hash lastmod ledger (data/lastmod.json), sitemap.xml (with hreflang & images), video-sitemap.xml, robots.txt, feed.xml (Atom 1.0), feed.json, and IndexNow key file.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const readJson = rel => JSON.parse(readFileSync(join(ROOT, rel), 'utf8'));
const readText = rel => readFileSync(join(ROOT, rel), 'utf8');
const writeText = (rel, body) => {
  const full = join(ROOT, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, body.replace(/\r\n/g, '\n'), 'utf8');
};

const site = readJson('data/site.json');
const partsData = readJson('data/parts.json');
const specsData = readJson('data/specs.json');
const buildsData = readJson('data/builds.json');
const club = readJson('data/club.json');
const logRaw = readText('data/log.md');
const origin = site.origin.replace(/\/+$/, '');
const machDaemonOrigin = (site.machDaemonOrigin || 'https://machd.pages.dev').replace(/\/+$/, '');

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
      const out = execFileSync(
        'git',
        ['log', '-1', '--invert-grep', '--grep=^Sync SEO metadata', '--format=%cs', '--', rel],
        { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
      ).trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(out) && out > latest) latest = out;
    } catch {}
  }
  return latest;
};

const todayIso = () => new Date().toISOString().slice(0, 10);

const sha256 = s => createHash('sha256').update(s).digest('hex').slice(0, 16);

// Safe zero-dependency CSS minifier (preserves strings, calc() spaces, custom properties)
const minifyCss = css => {
  let out = '';
  let inStr = null;
  let inComment = false;
  for (let i = 0; i < css.length; i++) {
    const ch = css[i];
    const next = css[i + 1];
    if (inComment) {
      if (ch === '*' && next === '/') {
        inComment = false;
        i++;
      }
      continue;
    }
    if (inStr) {
      out += ch;
      if (ch === '\\' && next) {
        out += next;
        i++;
      } else if (ch === inStr) {
        inStr = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      inStr = ch;
      out += ch;
      continue;
    }
    if (ch === '/' && next === '*') {
      inComment = true;
      i++;
      continue;
    }
    out += ch;
  }
  return (
    out
      .replace(/\s+/g, ' ')
      .replace(/\s*([{}:;,>~])\s*/g, '$1')
      .replace(/;}/g, '}')
      .replace(/@media\s*\(/g, '@media(')
      .replace(/(\s)and\(/g, '$1and (')
      .replace(/(\s)or\(/g, '$1or (')
      .replace(/(@media\s+)not\(/g, '$1not (')
      .trim() + '\n'
  );
};

writeText('css/site.min.css', minifyCss(readText('css/site.css')));

// Write IndexNow verification key file at repo root
if (site.indexNowKey) {
  writeText(`${site.indexNowKey}.txt`, `${site.indexNowKey}\n`);
}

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
// 2. Parse data/log.md & data/posts/*.md
// =========================================================================
const seenDates = {};
const logEntries = logRaw
  .split(/^##\s+/m)
  .slice(1)
  .map(chunk => {
    const [date, ...rest] = chunk.trim().split(/\r?\n/);
    const body = rest.join('\n');
    const photoMatch = body.match(/!\[([^\]]*)\]\(\s*([^)\s]+)\s*\)/);
    const runMatch = body.match(
      /^run:\s*(https:\/\/(?:machd\.pages\.dev|josef-ami\.github\.io\/mach-daemon-web)\/#\/run\/[\w-]+)\s*$/m
    );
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

// Parse Markdown engineering posts from data/posts/*.md
const parseInlineMd = text => {
  let out = escapeHtml(text);
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, href) => {
    const isExt = /^https?:\/\//i.test(href);
    const attrs = isExt ? ' target="_blank" rel="noopener noreferrer"' : '';
    return `<a href="${escapeAttr(href)}"${attrs}>${label}</a>`;
  });
  return out;
};

const renderMarkdownToHtml = md => {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const html = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) {
      i++;
      continue;
    }
    if (line.startsWith('## ')) {
      html.push(`<h2>${parseInlineMd(line.slice(3).trim())}</h2>`);
      i++;
      continue;
    }
    if (line.startsWith('### ')) {
      html.push(`<h3>${parseInlineMd(line.slice(4).trim())}</h3>`);
      i++;
      continue;
    }
    // Markdown table
    if (line.startsWith('|') && i + 1 < lines.length && /^\|[\s:|-]+\|$/.test(lines[i + 1].trim())) {
      const parseCells = row =>
        row
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map(c => c.trim());
      const headers = parseCells(line);
      i += 2;
      const bodyRows = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        bodyRows.push(parseCells(lines[i]));
        i++;
      }
      const th = headers.map(h => `<th scope="col">${parseInlineMd(h)}</th>`).join('');
      const trs = bodyRows
        .map(cells => `<tr>${cells.map(c => `<td>${parseInlineMd(c)}</td>`).join('')}</tr>`)
        .join('\n');
      html.push(`<div class="spec-table-wrap"><table class="spec-table"><thead><tr>${th}</tr></thead><tbody>\n${trs}\n</tbody></table></div>`);
      continue;
    }
    // Unordered list
    if (line.startsWith('- ')) {
      const items = [];
      while (i < lines.length && lines[i].trim().startsWith('- ')) {
        items.push(`<li>${parseInlineMd(lines[i].trim().slice(2).trim())}</li>`);
        i++;
      }
      html.push(`<ul>\n${items.join('\n')}\n</ul>`);
      continue;
    }
    // Ordered list
    if (/^\d+\.\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(`<li>${parseInlineMd(lines[i].trim().replace(/^\d+\.\s+/, '').trim())}</li>`);
        i++;
      }
      html.push(`<ol>\n${items.join('\n')}\n</ol>`);
      continue;
    }
    // Paragraph
    const para = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith('## ') &&
      !lines[i].trim().startsWith('### ') &&
      !lines[i].trim().startsWith('- ') &&
      !/^\d+\.\s+/.test(lines[i].trim()) &&
      !lines[i].trim().startsWith('|')
    ) {
      para.push(lines[i].trim());
      i++;
    }
    html.push(`<p>${parseInlineMd(para.join(' '))}</p>`);
  }
  return html.join('\n');
};

const postsDir = join(ROOT, 'data/posts');
const postRecords = existsSync(postsDir)
  ? readdirSync(postsDir)
      .filter(f => f.endsWith('.md'))
      .sort()
      .map(fn => {
        const raw = readText(join('data/posts', fn));
        const sepIdx = raw.indexOf('\n\n');
        const headRaw = sepIdx === -1 ? raw : raw.slice(0, sepIdx);
        const bodyMd = sepIdx === -1 ? '' : raw.slice(sepIdx + 2).trim();
        const meta = {};
        for (const line of headRaw.split(/\r?\n/)) {
          const m = /^([a-zA-Z0-9_]+):\s*(.*)$/.exec(line);
          if (m) meta[m[1]] = m[2].trim();
        }
        return {
          file: `data/posts/${fn}`,
          slug: meta.slug || fn.replace(/\.md$/, ''),
          title: meta.title,
          h1: meta.h1,
          description: meta.description,
          datePublished: meta.datePublished || todayIso(),
          dateModified: meta.dateModified || meta.datePublished || todayIso(),
          author: meta.author || 'team',
          ogImage: meta.ogImage || '/img/share-log.jpg',
          ogAlt: meta.ogAlt || meta.h1,
          bluf: meta.bluf || meta.description,
          bodyMd,
        };
      })
      .sort((a, b) => (a.datePublished < b.datePublished ? 1 : a.datePublished > b.datePublished ? -1 : a.slug.localeCompare(b.slug)))
  : [];

// =========================================================================
// 3. Static HTML fragment renderers
// =========================================================================
const renderLogArticles = (entries, includeId) =>
  entries
    .map(e => {
      const idAttr = includeId ? ` id="${escapeAttr(e.id)}"` : '';
      const photoHtml = e.photo
        ? `\n  <img src="/${escapeAttr(e.photo.src)}" alt="${escapeAttr(e.photo.alt)}" loading="lazy">`
        : '';
      const runHtml = e.run ? `\n  <a class="run" href="${escapeAttr(e.run)}">See the Run</a>` : '';
      return `<article class="entry"${idAttr}>
  <a class="entry-date" href="/log#${escapeAttr(e.id)}"><svg class="entry-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4"/><path d="M16 3v4"/><path d="M3 10h18"/></svg><time datetime="${escapeAttr(e.date)}">${escapeHtml(e.label)}</time></a>
  <p class="entry-words">${escapeHtml(e.words)}</p>${photoHtml}${runHtml}
</article>`;
    })
    .join('\n');

const renderPostsList = () => {
  const cards = postRecords
    .map(
      p => `  <li class="post-card">
    <span class="post-card-date">${escapeHtml(formatDateGb(p.datePublished))}</span>
    <h3 class="post-card-title"><a href="/log/${escapeAttr(p.slug)}">${escapeHtml(p.h1)}</a></h3>
    <p class="post-card-desc">${escapeHtml(p.description)}</p>
  </li>`
    )
    .join('\n');
  return `<ul class="post-list">\n${cards}\n</ul>`;
};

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
      <h3 class="spec-group-title">${escapeHtml(g.group)}</h3>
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
${fb.callouts
  .map(c => {
    const tx = (c.tx / 100) * fb.width;
    const ty = (c.ty / 100) * fb.height;
    const ex = (c.ex / 100) * fb.width;
    const ey = (c.ey / 100) * fb.height;
    const lx = (c.lx / 100) * fb.width;
    const ly = (c.ly / 100) * fb.height + 9;
    return `              <line x1="${tx.toFixed(1)}" y1="${ty.toFixed(1)}" x2="${ex.toFixed(1)}" y2="${ey.toFixed(1)}"/><circle cx="${tx.toFixed(1)}" cy="${ty.toFixed(1)}" r="6"/><text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="${escapeAttr(c.anchor || 'start')}">${escapeHtml(c.label)}</text>`;
  })
  .join('\n')}
            </svg>`;
};

const renderBuildsSection = () => {
  const count = buildsData.builds.length;
  const pad2 = n => String(n).padStart(2, '0');
  const stepBtns = buildsData.builds
    .map(
      (b, i) =>
        `<button class="build-step-btn${i === 0 ? ' is-active' : ''}" type="button" data-build-go="${i}" aria-pressed="${i === 0 ? 'true' : 'false'}" aria-label="Show category ${b.num}: ${escapeAttr(b.name)}">${escapeHtml(b.num)}</button>`
    )
    .join('\n        ');

  const renderVideoBox = (p, extraClass = '') => {
    const m = p.media;
    const scrubAttrs = m.scrubbable
      ? ` data-scrub-zone tabindex="0" role="slider" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" aria-label="${escapeAttr(p.name)} — drag sideways or use arrow keys to move"`
      : '';
    const hintHtml = m.hint ? `\n            <span class="build-hint">${escapeHtml(m.hint)}</span>` : '';
    const cls = extraClass ? ` ${extraClass}` : '';
    return `<div class="build-video-box${cls}"${scrubAttrs}>
            <img class="build-video-still" src="/${escapeAttr(m.poster)}" alt="${escapeAttr(m.alt)}" width="${m.width}" height="${m.height}" loading="lazy" decoding="async">
            <video data-src="/${escapeAttr(m.src)}" data-poster="/${escapeAttr(m.poster)}" width="${m.width}" height="${m.height}" muted loop playsinline preload="none" aria-label="${escapeAttr(m.alt)}"></video>${hintHtml}
          </div>
          <button class="build-play-btn" type="button" aria-pressed="false">Play Video</button>`;
  };

  const slidesHtml = buildsData.builds
    .map(b => {
      const projects = Array.isArray(b.projects) ? b.projects : [];
      const hasTabs = projects.length > 1;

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
                <img src="/${escapeAttr(c.src)}" alt="${escapeAttr(c.alt)}" width="${c.width}" height="${c.height}" loading="lazy" decoding="async">
                <figcaption>${escapeHtml(c.caption)}</figcaption>
              </figure>
            </div>`;
              } else if (p.secondaryPhoto) {
                const sp = p.secondaryPhoto;
                mediaInner = `<div class="build-media-pair build-media-pair-soccer">
              ${primaryHtml}
              <figure class="build-secondary-fig">
                <img src="/${escapeAttr(sp.src)}" alt="${escapeAttr(sp.alt)}" width="${sp.width}" height="${sp.height}" loading="lazy" decoding="async">
                <figcaption>${escapeHtml(sp.caption)}</figcaption>
              </figure>
            </div>`;
              } else {
                mediaInner = primaryHtml;
              }
            } else if (p.media.type === 'image') {
              const maxW = p.media.maxWidth ? ` style="max-width:${Number(p.media.maxWidth)}px"` : '';
              mediaInner = `<div class="build-photo-box"${maxW}>
              <img src="/${escapeAttr(p.media.src)}" alt="${escapeAttr(p.media.alt)}" width="${p.media.width}" height="${p.media.height}" loading="lazy" decoding="async">
            </div>`;
            }

            const resultsHtml =
              Array.isArray(p.results) && p.results.length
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
            <img src="/${escapeAttr(b.closingPhoto.src)}" alt="${escapeAttr(b.closingPhoto.alt)}" width="${b.closingPhoto.width}" height="${b.closingPhoto.height}" loading="lazy" decoding="async">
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

      const p = projects[0];
      const fb = p.fallbackImage;
      const calloutsSvg = renderCalloutsSvg(fb, 'talos-callouts');
      const gallery = Array.isArray(p.gallery) ? p.gallery : [];
      const stripHtml = gallery.length
        ? `<div class="talos-strip" aria-label="Talos photos">
${gallery
  .map((g, gi) => {
    const shortLabel = g.caption.replace(/\.$/, '');
    return `          <figure class="talos-thumb">
            <button type="button" class="talos-thumb-btn" data-lightbox-idx="${gi}" aria-label="View larger: ${escapeAttr(shortLabel)}">
              <img src="/${escapeAttr(g.src)}" alt="${escapeAttr(g.alt)}" width="${g.width}" height="${g.height}" loading="lazy" decoding="async">
            </button>
            <figcaption>${escapeHtml(g.caption)}</figcaption>
          </figure>`;
  })
  .join('\n')}
        </div>`
        : '';

      const resultsHtml =
        Array.isArray(p.results) && p.results.length
          ? `<ul class="build-results">
${p.results.map(r => `            <li>${escapeHtml(r.text)}</li>`).join('\n')}
          </ul>`
          : '';

      const lightboxData = JSON.stringify(
        gallery.map(g => ({
          src: '/' + g.src,
          width: g.width,
          height: g.height,
          alt: g.alt,
          caption: g.caption,
          callouts: !!g.callouts,
        }))
      ).replace(/</g, '\\u003c');

      const otherHtml = b.otherNote
        ? `<div class="talos-other">
          <p class="talos-other-note">${escapeHtml(b.otherNote)}</p>${
            b.otherPhoto
              ? `
          <figure class="talos-other-fig">
            <img src="/${escapeAttr(b.otherPhoto.src)}" alt="${escapeAttr(b.otherPhoto.alt)}" width="${b.otherPhoto.width}" height="${b.otherPhoto.height}" loading="lazy" decoding="async">
          </figure>`
              : ''
          }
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
                <img src="/${escapeAttr(fb.src)}" alt="${escapeAttr(fb.alt)}" width="${fb.width}" height="${fb.height}" loading="lazy" decoding="async">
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
            <p class="build-project-cap"><a class="link-quiet" href="/builds/talos">Full Talos Case Study</a></p>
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
// 4. Unified Schema.org JSON-LD @graph nodes
// =========================================================================
const ORG_ID = `${origin}/#organization`;
const WEBSITE_ID = `${origin}/#website`;
const SHOLOK_ID = `${origin}/#sholok`;
const SHANTO_ID = `${origin}/#shanto`;
const MEGHNAD_ID = `${origin}/#meghnad`;
const APP_ID = `${origin}/#mach-daemon`;
const TALOS_ID = `${origin}/#talos`;

const pressNodes = (site.press || []).map(item => ({
  '@type': 'NewsArticle',
  headline: item.headline,
  url: item.url,
  datePublished: item.datePublished,
  inLanguage: item.inLanguage,
  publisher: {
    '@type': 'Organization',
    name: item.outlet,
  },
}));

const orgNode = {
  '@type': ['Organization', 'SportsTeam'],
  '@id': ORG_ID,
  name: site.brandName,
  alternateName: site.alternateNames,
  description: site.description,
  url: `${origin}/`,
  logo: {
    '@type': 'ImageObject',
    url: `${origin}/img/icon-512.png`,
    width: 512,
    height: 512,
  },
  image: `${origin}/img/share.jpg`,
  email: site.email,
  sport: 'Formula Student',
  knowsLanguage: ['en', 'bn'],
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
  award:
    'Bronze Medal (3rd in Asia-Pacific, 1st in Bangladesh, highest score in the Open round), Future Engineers, World Robot Olympiad Asia-Pacific Open Championship 2026 (as Team Blueprint)',
  founder: [{ '@id': SHOLOK_ID }, { '@id': SHANTO_ID }],
  member: [{ '@id': SHOLOK_ID }, { '@id': SHANTO_ID }],
  sameAs: site.sameAs,
  subjectOf: pressNodes,
  knowsAbout: [
    'Formula Student',
    'Formula SAE',
    'Motorsport engineering',
    'Steel tube spaceframe chassis',
    'Race telemetry',
    'G-G diagram friction circle analysis',
    'Autonomous vehicles',
    'World Robot Olympiad',
  ],
};

const sholokMeta = (site.founders || []).find(f => f.id === 'sholok') || {};
const shantoMeta = (site.founders || []).find(f => f.id === 'shanto') || {};

const sholokNode = {
  '@type': 'Person',
  '@id': SHOLOK_ID,
  name: sholokMeta.name || 'Syed Subeh-Sadik Sholok',
  alternateName: sholokMeta.alternateName || ['Sholok'],
  url: `${origin}/team#sholok`,
  affiliation: {
    '@type': 'CollegeOrUniversity',
    name: sholokMeta.affiliation || 'Military Institute of Science and Technology (MIST)',
    url: sholokMeta.affiliationUrl || 'https://mist.ac.bd/',
  },
  memberOf: { '@id': ORG_ID },
};

const shantoNode = {
  '@type': 'Person',
  '@id': SHANTO_ID,
  name: shantoMeta.name || 'Shamman Rahin Shanto',
  alternateName: shantoMeta.alternateName || ['Shanto', 'Samman Rahin'],
  url: `${origin}/team#shanto`,
  affiliation: {
    '@type': 'CollegeOrUniversity',
    name: shantoMeta.affiliation || 'Islamic University of Technology (IUT)',
    url: shantoMeta.affiliationUrl || 'https://www.iutoic-dhaka.edu/',
  },
  memberOf: { '@id': ORG_ID },
};

const websiteNode = {
  '@type': 'WebSite',
  '@id': WEBSITE_ID,
  url: `${origin}/`,
  name: site.brandName,
  inLanguage: ['en', 'bn'],
  publisher: { '@id': ORG_ID },
};

const specAdditionalProperties = specsData.groups.flatMap(g =>
  g.items.map(it => ({
    '@type': 'PropertyValue',
    name: `${g.group}: ${it.label}`,
    value: it.value,
  }))
);

const meghnadNode = {
  '@type': 'Vehicle',
  '@id': MEGHNAD_ID,
  name: 'Meghnad',
  vehicleConfiguration: 'Formula Student race car',
  manufacturer: { '@id': ORG_ID },
  description: `Full-scale Formula Student race car engineered in Dhaka: 69-tube steel spaceframe (51 kg bare, ~2,500 Nm/deg calculated), four-corner double wishbones, 10 in rims, 18 in slicks, 30°/22° steering, CAD seat, engine unchosen (CFMoto 300SR or KTM 390), zero wings. ${pct}% built; target Formula SAE Japan, August 2027 (entry not confirmed yet).`,
  image: `${origin}/img/share-car.jpg`,
  url: `${origin}/car`,
  additionalProperty: specAdditionalProperties,
};

const machDaemonNode = {
  '@type': 'SoftwareApplication',
  '@id': APP_ID,
  name: 'Mach Daemon',
  applicationCategory: 'SportsApplication',
  operatingSystem: 'Android',
  softwareRequirements: 'Android smartphone with built-in inertial sensors',
  installUrl: site.clubUrl,
  sameAs: `${machDaemonOrigin}/`,
  url: `${origin}/mach-daemon`,
  screenshot: `${origin}/img/share-mach-daemon.jpg`,
  description:
    'Standalone Android race telemetry engineered by Tungsten Icarus Racing (machd.pages.dev): phone IMU sensors alone log braking, cornering and acceleration (g-g Envelope) on any motorcycle or car, with optional vehicle-class leaderboards and a separate 4,620 km Dhaka-to-Tokoname, Aichi, Japan distance club. Planned for Meghnad.',
  featureList: [
    'Braking, cornering, and acceleration g-g Envelope logging',
    'Phone IMU only — zero external logger',
    'Any motorcycle or car',
    'Private-by-default runs; optional vehicle-class leaderboards',
    'Separate 4,620 km Dhaka-to-Tokoname, Aichi, Japan distance club',
  ],
  offers: {
    '@type': 'Offer',
    price: '0',
    priceCurrency: 'USD',
  },
  author: { '@id': ORG_ID },
  publisher: { '@id': ORG_ID },
};

const talosNode = {
  '@type': 'Vehicle',
  '@id': TALOS_ID,
  name: 'Talos',
  vehicleConfiguration: 'Autonomous self-driving competition vehicle (World Robot Olympiad Future Engineers)',
  manufacturer: { '@id': ORG_ID },
  description:
    'Ground-up autonomous racer engineered in Dhaka as Team Blueprint (Syed Subeh-Sadik Sholok, Shamman Rahin Shanto, Azmain Sheikh Rubayed): offline YOLOv8 vision, LiDAR, Raspberry Pi 5, STM32 — zero cloud. 1st in Bangladesh and 3rd (Bronze, fastest open-track run / Open-round high score, 149 teams, 25 countries) at World Robot Olympiad APAC 2026, Hyderabad.',
  image: `${origin}/img/share-talos.jpg`,
  url: `${origin}/builds/talos`,
  additionalProperty: [
    { '@type': 'PropertyValue', name: 'Steering', value: 'Ackermann steering (3 iterations)' },
    { '@type': 'PropertyValue', name: 'Drive', value: 'Locked rear axle, 5:1 gearing' },
    { '@type': 'PropertyValue', name: 'Compute & Sensors', value: 'Offline YOLOv8 vision, LiDAR, Raspberry Pi 5, STM32 (zero cloud)' },
    { '@type': 'PropertyValue', name: 'Competition Result', value: 'Bronze (3rd Asia-Pacific, 1st Bangladesh), WRO APAC 2026 Hyderabad' },
  ],
};

const VIDEOS = [
  {
    id: 'talos-run',
    pagePath: '/builds/talos',
    name: 'Talos autonomous self-driving car run — World Robot Olympiad Asia-Pacific 2026, Hyderabad',
    description:
      'Talos navigating past coloured pillars autonomously with onboard YOLOv8 vision, LiDAR, Raspberry Pi 5, and STM32 at the World Robot Olympiad Asia-Pacific Open Championship 2026 in Hyderabad.',
    contentUrl: `${origin}/img/builds/talos-run.mp4`,
    thumbnailUrl: `${origin}/img/builds/talos-run-still.webp`,
    uploadDate: '2026-12-29T00:00:00Z',
    duration: 'PT9S',
    width: 624,
    height: 256,
  },
  {
    id: 'scarlette-arm',
    pagePath: '/',
    name: 'SCARLETTE six-joint 3D-printed robot arm',
    description: 'SCARLETTE, a six-joint 3D-printed robot arm built by Shamman Rahin Shanto moving under motor control.',
    contentUrl: `${origin}/img/builds/scarlette-arm.mp4`,
    thumbnailUrl: `${origin}/img/builds/scarlette-arm-still.webp`,
    uploadDate: '2026-12-29T00:00:00Z',
    duration: 'PT8S',
    width: 480,
    height: 720,
  },
  {
    id: 'racer-run',
    pagePath: '/',
    name: 'Line-following robot practice track run — Team Blueprint',
    description: 'Autonomous line-following robot built by Shamman Rahin Shanto running a practice track.',
    contentUrl: `${origin}/img/builds/racer-run.mp4`,
    thumbnailUrl: `${origin}/img/builds/racer-run-still.webp`,
    uploadDate: '2026-12-29T00:00:00Z',
    duration: 'PT6S',
    width: 480,
    height: 700,
  },
  {
    id: 'soccer-goal',
    pagePath: '/',
    name: 'Robo Soccer match at Traction, BRAC University',
    description: 'Robo soccer match clip built by Team Blueprint, Accelerate 2025 IUT champion.',
    contentUrl: `${origin}/img/builds/soccer-goal.mp4`,
    thumbnailUrl: `${origin}/img/builds/soccer-goal-still.webp`,
    uploadDate: '2026-12-29T00:00:00Z',
    duration: 'PT7S',
    width: 480,
    height: 600,
  },
];

const toVideoSchema = v => ({
  '@type': 'VideoObject',
  '@id': `${origin}${v.pagePath}#video-${v.id}`,
  name: v.name,
  description: v.description,
  thumbnailUrl: v.thumbnailUrl,
  contentUrl: v.contentUrl,
  uploadDate: v.uploadDate,
  duration: v.duration,
  width: v.width,
  height: v.height,
  publisher: { '@id': ORG_ID },
});

// =========================================================================
// 5. Shared layout shell for generated Wave 1 & Wave 2 HTML pages
// =========================================================================
const SOCIAL_IG_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none"/></svg>';
const SOCIAL_FB_SVG =
  '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M14 8h3V4h-3c-2.8 0-4.5 1.8-4.5 4.8V11H7v4h2.5v5h4v-5H16l.8-4h-3.3V9.1c0-.7.3-1.1 1-1.1z"/></svg>';

const renderSubpageShell = ({ lang = 'en', headMeta, navActive = '', mainInner, includeAndroidCredit = false }) => {
  const navItems = [
    { href: '/car', label: 'Car' },
    { href: '/team', label: 'Team' },
    { href: '/builds/talos', label: 'Builds' },
    { href: '/mach-daemon', label: 'App' },
    { href: '/log', label: 'Log' },
  ];
  const navLinks = navItems
    .map(n => `    <a href="${n.href}"${navActive === n.href ? ' aria-current="page"' : ''}>${n.label}</a>`)
    .join('\n');
  const androidAttr = includeAndroidCredit
    ? ' Android is a trademark of Google LLC. The Android robot is reproduced or modified from work created and shared by Google and used according to terms described in the Creative Commons 3.0 Attribution License.'
    : ' Android is a trademark of Google LLC.';
  return `<!doctype html>
<html lang="${escapeAttr(lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<!-- AUTO:HEAD-META:START -->
${headMeta}
<!-- AUTO:HEAD-META:END -->
<meta name="theme-color" content="#141619">
<link rel="icon" href="/img/icon.svg" type="image/svg+xml">
<link rel="icon" href="/img/icon-32.png" sizes="32x32" type="image/png">
<link rel="apple-touch-icon" href="/img/icon-180.png">
<link rel="manifest" href="/site.webmanifest">
<link rel="preload" href="/fonts/big-shoulders-display-latin-800-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/ibm-plex-sans-condensed-latin-600-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/ibm-plex-sans-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/css/site.min.css">
</head>
<body>
<a class="skip" href="#main">Skip to Content</a>

<header class="bar scrolled">
  <a class="brand" href="/" aria-label="Tungsten Icarus Racing">
    <img class="brand-logo" src="/img/logo.svg" alt="Tungsten Icarus Racing" width="150" height="28">
    <img class="brand-mark" src="/img/mark.svg" alt="Tungsten Icarus Racing" width="66" height="26">
  </a>
  <nav aria-label="Main">
${navLinks}
  </nav>
  <div class="bar-right">
    <button class="nav-toggle" id="nav-toggle" type="button" aria-expanded="false" aria-controls="mobile-menu">Menu</button>
    <a class="btn-back" href="/back">Back the Car</a>
  </div>
</header>

<div class="mobile-menu" id="mobile-menu" hidden>
  <nav class="mobile-menu-nav" aria-label="Mobile navigation">
${navLinks}
  </nav>
  <div class="mobile-menu-social">
    <a class="social-btn" href="${escapeAttr(site.instagram)}" target="_blank" rel="noopener noreferrer" aria-label="Tungsten Icarus Racing on Instagram">${SOCIAL_IG_SVG}Instagram</a>
    <a class="social-btn" href="${escapeAttr(site.facebook)}" target="_blank" rel="noopener noreferrer" aria-label="Tungsten Icarus Racing on Facebook">${SOCIAL_FB_SVG}Facebook</a>
  </div>
</div>

<main id="main" class="page-main">
${mainInner}
</main>

<footer class="foot">
  <div class="foot-inner">
    <p class="foot-team">Tungsten Icarus Racing — Motorsport and engineering, Bangladesh</p>
    <p class="foot-contact">Contact: <a href="mailto:${escapeAttr(site.email)}">${escapeHtml(site.email)}</a></p>
    <nav class="foot-nav" aria-label="Footer">
      <a href="/">Home</a>
      <a href="/car">Car Specs</a>
      <a href="/mach-daemon">Mach Daemon</a>
      <a href="/builds/talos">Talos</a>
      <a href="/team">Team</a>
      <a href="/press">Press</a>
      <a href="/guides/gg-diagram">G-G Guide</a>
      <a href="/log">Log</a>
      <a href="/back">Back the Car</a>
      <a href="/bn" lang="bn">বাংলা</a>
    </nav>
    <div class="foot-social">
      <a class="foot-social-link" href="${escapeAttr(site.instagram)}" target="_blank" rel="noopener noreferrer" aria-label="Tungsten Icarus Racing on Instagram">${SOCIAL_IG_SVG}Instagram</a>
      <a class="foot-social-link" href="${escapeAttr(site.facebook)}" target="_blank" rel="noopener noreferrer" aria-label="Tungsten Icarus Racing on Facebook">${SOCIAL_FB_SVG}Facebook</a>
    </div>
    <p class="foot-credit">Night lights map: NASA Earth Observatory Black Marble 2016 (public domain).${androidAttr}</p>
  </div>
</footer>

<script src="/js/site.js" defer></script>
<script src="/js/motion.js" defer></script>
</body>
</html>
`;
};

// =========================================================================
// 6. Content builders for Wave 1 & Wave 2 pages
// =========================================================================
const talosProject = buildsData.builds.find(b => b.id === 'talos')?.projects?.[0];
const talosGallery = talosProject?.gallery || [];

const talosMainHtml = `  <section class="page-block">
    <h1>Talos — Autonomous Car (WRO 2026 Bronze)</h1>
    <p class="page-bluf">Ground-up autonomous racer built in Dhaka by Team Blueprint — Syed Subeh-Sadik Sholok (MIST), Shamman Rahin Shanto (IUT; press: Samman Rahin), and Azmain Sheikh Rubayed (Northern University Bangladesh). 1st in Bangladesh; World Robot Olympiad APAC 2026 Bronze in Hyderabad.</p>

    <div class="video-frame">
      <video controls playsinline muted preload="metadata" poster="/img/builds/talos-run-still.webp" width="624" height="256" aria-label="Talos navigating past coloured pillars on the competition track in Hyderabad">
        <source src="/img/builds/talos-run.mp4" type="video/mp4">
      </video>
      <p class="page-note">Hyderabad, September 2026. Nobody steering. Visa delays crushed a month into half a week — built practice tracks at home and outside our Hyderabad hotel.</p>
    </div>

    <h2>Architecture</h2>
    <div class="spec-table-wrap">
      <table class="spec-table">
        <thead>
          <tr>
            <th scope="col">Subsystem</th>
            <th scope="col">Verified spec</th>
          </tr>
        </thead>
        <tbody>
          <tr><td>Steering</td><td>Ackermann — dialed over 3 ground-up revisions</td></tr>
          <tr><td>Drivetrain</td><td>Locked rear axle, 5:1 gearing</td></tr>
          <tr><td>Perception</td><td>Offline YOLOv8 camera + lower-mounted LiDAR</td></tr>
          <tr><td>Compute</td><td>Raspberry Pi 5 + STM32 — zero cloud</td></tr>
          <tr><td>Category</td><td>World Robot Olympiad (WRO) Future Engineers 2026</td></tr>
          <tr><td>Bangladesh</td><td>1st — National Champion 2026</td></tr>
          <tr><td>Asia-Pacific</td><td>3rd (Bronze), fastest open-track run / Open-round high score — 149 teams, 25 countries, Hyderabad</td></tr>
          <tr><td>Builders</td><td>Team Blueprint: Syed Subeh-Sadik Sholok (MIST), Shamman Rahin Shanto / Samman Rahin (IUT), Azmain Sheikh Rubayed (NUB)</td></tr>
        </tbody>
      </table>
    </div>

    <h2>Hardware</h2>
    <div class="talos-gallery-grid">
${talosGallery
  .map(
    g => `      <figure>
        <img src="/${escapeAttr(g.src)}" alt="${escapeAttr(g.alt)}" width="${g.width}" height="${g.height}" loading="lazy" decoding="async">
        <figcaption>${escapeHtml(g.caption)}</figcaption>
      </figure>`
  )
  .join('\n')}
    </div>

    <h2>Next: Meghnad &amp; Mach Daemon</h2>
    <p class="page-note">Post-Hyderabad, Sholok and Shanto founded <a href="/team">Tungsten Icarus Racing</a> in Dhaka to build full-scale motorsport hardware: <a href="/car">Meghnad</a> (69-tube Formula Student car; Formula SAE Japan, August 2027 — entry not confirmed yet) and <a href="/mach-daemon">Mach Daemon</a>. <a href="/press">Press</a> · <a href="/log">Log</a> · <a href="/back">Back the Car</a>.</p>
  </section>`;

const teamMainHtml = `  <section class="page-block">
    <h1>Team &amp; Founders — Tungsten Icarus Racing</h1>
    <p class="page-bluf">Independent Dhaka Formula Student team founded by Syed Subeh-Sadik Sholok (MIST) &amp; Shamman Rahin Shanto (IUT) — formerly Team Blueprint (World Robot Olympiad APAC 2026 Bronze, 3rd, Future Engineers). Engineering Meghnad (Formula SAE Japan, August 2027 — entry not confirmed yet) and Mach Daemon telemetry.</p>

    <div class="callout-box">
      <p><strong>Disambiguation:</strong> Full-scale Formula Student team in Dhaka — unrelated to European F1 in Schools or STEM Racing. <a href="/mach-daemon">Mach Daemon</a> (<a href="${escapeAttr(machDaemonOrigin)}/" target="_blank" rel="noopener noreferrer">machd.pages.dev</a>) is motorsport telemetry, unrelated to OS Mach kernel daemons.</p>
    </div>

    <h2>Founders</h2>
    <div class="spec-table-wrap">
      <table class="spec-table">
        <thead>
          <tr>
            <th scope="col">Founder</th>
            <th scope="col">University</th>
            <th scope="col">Track record &amp; aliases</th>
          </tr>
        </thead>
        <tbody>
          <tr id="sholok"><td>Syed Subeh-Sadik Sholok</td><td><a href="https://mist.ac.bd/" target="_blank" rel="noopener noreferrer">Military Institute of Science and Technology (MIST)</a></td><td>Co-founder; co-builder of <a href="/builds/talos">Talos</a> (WRO APAC 2026 Bronze, Team Blueprint).</td></tr>
          <tr id="shanto"><td>Shamman Rahin Shanto</td><td><a href="https://www.iutoic-dhaka.edu/" target="_blank" rel="noopener noreferrer">Islamic University of Technology (IUT)</a></td><td>Co-founder; press &amp; WRO Bangladesh alias: <strong>Samman Rahin</strong>. Builder of SCARLETTE (6-joint robot arm), championship line-follower/robo-soccer/RC racers, and <a href="/builds/talos">Talos</a>.</td></tr>
        </tbody>
      </table>
    </div>

    <div class="talos-gallery-grid">
      <figure>
        <img src="/img/crew/shanto-cutting.webp" alt="Shamman Rahin Shanto cutting a board with a jigsaw" width="945" height="945" loading="lazy" decoding="async">
        <figcaption>Shanto. Cuts it. (Not Meghnad.)</figcaption>
      </figure>
      <figure>
        <img src="/img/crew/sholok-coding.webp" alt="Syed Subeh-Sadik Sholok coding on a laptop beside robot parts" width="945" height="945" loading="lazy" decoding="async">
        <figcaption>Sholok. Codes it. (Not Meghnad.)</figcaption>
      </figure>
    </div>

    <h2>Why our own team?</h2>
    <p class="page-note">Committees make minutes. We make race cars. Two engineers design, cut, weld and code every system — direct sponsor line, public <a href="/log">build log</a>, monthly spending reports.</p>

    <h2>Hardware track record</h2>
    <dl class="qa-list">
      <div>
        <dt>01. SCARLETTE, the robot arm</dt>
        <dd>Six joints. 3D-printed. Built by Shanto. Carryover: motors hitting exact marks.</dd>
      </div>
      <div>
        <dt>02. The Racers (Team Blueprint, IUT)</dt>
        <dd>Line Follower (Champion: Accelerate 2025 IUT, IUT Techathon; 1st runner-up: IGNITION 2026 KUET; 2nd runner-up: Traction BRAC University; 3rd: Techatron UAP), Robo Soccer (Champion: Accelerate 2025 IUT), RC Racing (Champion: Accelerate 2025 IUT; 2nd, Death Race: IUT Techathon), Robo Sumo (Champion: CYBERNAUTS 2026 NSU).</dd>
      </div>
      <div>
        <dt>03. Self-Driving Cars — Talos</dt>
        <dd>With Azmain Sheikh Rubayed (Northern University Bangladesh): 1st Bangladesh, Bronze (3rd APAC, fastest open-track run), World Robot Olympiad APAC 2026. <a href="/builds/talos">Case study</a> · <a href="/press">Press</a>.</dd>
      </div>
    </dl>

    <div class="page-links">
      <a href="/">Home</a>
      <a href="/car">Car Specs</a>
      <a href="/mach-daemon">Mach Daemon</a>
      <a href="/press">Press</a>
      <a href="/back">Back the Car</a>
    </div>
  </section>`;

const pressMainHtml = `  <section class="page-block">
    <h1>Press &amp; Media Kit</h1>
    <p class="page-bluf">Verified coverage of our World Robot Olympiad APAC 2026 Bronze run in Hyderabad (Team Blueprint), quick facts, and approved assets for Meghnad &amp; Mach Daemon.</p>

    <h2>Published coverage</h2>
    <div class="spec-table-wrap">
      <table class="spec-table">
        <thead>
          <tr>
            <th scope="col">Outlet</th>
            <th scope="col">Date</th>
            <th scope="col">Article &amp; summary</th>
          </tr>
        </thead>
        <tbody>
${(site.press || [])
  .map(
    item =>
      `          <tr><td>${escapeHtml(item.outlet)}</td><td>${escapeHtml(item.dateLabel)}</td><td><a href="${escapeAttr(item.url)}" target="_blank" rel="noopener noreferrer"${item.inLanguage === 'bn' ? ' lang="bn"' : ''}>${escapeHtml(item.headline)}</a><br>${escapeHtml(item.summary)}</td></tr>`
  )
  .join('\n')}
          <tr><td>Other outlets</td><td>2026</td><td><a href="${escapeAttr(site.wroBangladeshUrl)}" target="_blank" rel="noopener noreferrer">WRO Bangladesh (wrobd.org)</a> · Bigganchinta · Kishor Alo · RTV.</td></tr>
        </tbody>
      </table>
    </div>

    <h2>Fact sheet</h2>
    <div class="spec-table-wrap">
      <table class="spec-table">
        <thead>
          <tr>
            <th scope="col">Field</th>
            <th scope="col">Verified detail</th>
          </tr>
        </thead>
        <tbody>
          <tr><td>Team</td><td>Tungsten Icarus Racing (formerly Team Blueprint, WRO 2026)</td></tr>
          <tr><td>Base</td><td>Dhaka, Bangladesh</td></tr>
          <tr><td>Founders</td><td>Syed Subeh-Sadik Sholok (MIST) &amp; Shamman Rahin Shanto (IUT; press: Samman Rahin)</td></tr>
          <tr><td>Race car</td><td><a href="/car">Meghnad</a> — 69-tube steel spaceframe Formula Student car, <span data-percent>${pct}%</span> built; Formula SAE Japan, Aug 2027 (entry not confirmed yet)</td></tr>
          <tr><td>Software</td><td><a href="/mach-daemon">Mach Daemon</a> — Android g-g telemetry &amp; 4,620 km Dhaka–Japan club (<a href="${escapeAttr(machDaemonOrigin)}/" target="_blank" rel="noopener noreferrer">machd.pages.dev</a>)</td></tr>
          <tr><td>Contact</td><td><a href="mailto:${escapeAttr(site.email)}">${escapeHtml(site.email)}</a></td></tr>
        </tbody>
      </table>
    </div>

    <h2>Approved assets</h2>
    <div class="talos-gallery-grid">
      <figure>
        <img src="/img/crew/podium.webp" alt="Sholok, Azmain Sheikh Rubayed and Shanto on the World Robot Olympiad APAC 2026 podium holding the flag of Bangladesh" width="825" height="715" loading="lazy" decoding="async">
        <figcaption>WRO APAC 2026 Bronze podium — Hyderabad (<a href="/img/crew/podium.webp" target="_blank" rel="noopener noreferrer">open image</a>)</figcaption>
      </figure>
      <figure>
        <img src="/img/dawn/wide/fallback-0.webp" alt="Meghnad 69-tube Formula Student race car chassis rendered from CAD" width="1440" height="900" loading="lazy" decoding="async">
        <figcaption>Meghnad CAD — 69-tube spaceframe (<a href="/img/dawn/wide/fallback-0.webp" target="_blank" rel="noopener noreferrer">open image</a>)</figcaption>
      </figure>
    </div>

    <div class="page-links">
      <a href="/builds/talos">Talos</a>
      <a href="/team">Team</a>
      <a href="/car">Specs</a>
      <a href="/back">Back the Car</a>
      <a href="/log">Log</a>
    </div>
  </section>`;

const bnMainHtml = `  <section class="page-block">
    <p class="page-note"><a href="/" hreflang="en">Read in English</a></p>
    <h1>টাংস্টেন ইকারাস রেসিং — ফর্মুলা স্টুডেন্ট ও টেলিমেট্রি, বাংলাদেশ</h1>
    <p class="page-bluf bn-copy">ঢাকার স্বাধীন দুই-সদস্যের ইঞ্জিনিয়ারিং দল টাংস্টেন ইকারাস রেসিং (Tungsten Icarus Racing): ফর্মুলা স্টুডেন্ট কার <strong>মেঘনাদ (Meghnad)</strong> ও ফোন-IMU টেলিমেট্রি <strong>ম্যাক ডেমন (Mach Daemon)</strong>। এর আগে <strong>টিম ব্লুপ্রিন্ট (Team Blueprint)</strong> হয়ে চালকবিহীন গাড়ি টালোস (Talos) নিয়ে World Robot Olympiad এশিয়া-প্যাসিফিক ২০২৬-এ ব্রোঞ্জ (৩য়) ও বাংলাদেশে ১ম।</p>

    <h2>প্রকল্প</h2>
    <div class="spec-table-wrap">
      <table class="spec-table">
        <thead>
          <tr>
            <th scope="col">প্রকল্প</th>
            <th scope="col">মূল তথ্য</th>
          </tr>
        </thead>
        <tbody>
          <tr><td>মেঘনাদ (Meghnad)</td><td>৬৯-টিউব স্টিল স্পেসফ্রেম (৫১ কেজি, ~২,৫০০ এনএম/ডিগ্রি), ডাবল উইশবোন, ডানাবিহীন। <span data-percent>${pct}%</span> নির্মিত; লক্ষ্য Formula SAE Japan, আগস্ট ২০২৭ (এন্ট্রি নিশ্চিত নয়)। <a href="/car">স্পেকস</a>।</td></tr>
          <tr><td>ম্যাক ডেমন (Mach Daemon)</td><td>শুধু অ্যান্ড্রয়েড ফোন IMU-তে যেকোনো বাইক/গাড়ির ব্রেকিং, কর্নারিং ও অ্যাক্সেলারেশন (g-g); ৪,৬২০ কিমি ঢাকা–তোকোনামে প্রাইভেট ক্লাব (<a href="${escapeAttr(machDaemonOrigin)}/" target="_blank" rel="noopener noreferrer">machd.pages.dev</a>)। <a href="/mach-daemon">বিস্তারিত</a>।</td></tr>
          <tr><td>টালোস (Talos — WRO 2026)</td><td>অফলাইন YOLOv8, LiDAR, Raspberry Pi 5, STM32: ২৫ দেশের ১৪৯ দলের মধ্যে এশিয়া-প্যাসিফিকে ব্রোঞ্জ ও ওপেন রাউন্ডে সর্বোচ্চ স্কোর। <a href="/builds/talos">কেস স্টাডি</a>।</td></tr>
        </tbody>
      </table>
    </div>

    <h2>প্রতিষ্ঠাতা ও সংবাদ</h2>
    <p class="page-note bn-copy">সৈয়দ সুবেহ-সাদিক শ্লোক (Syed Subeh-Sadik Sholok, MIST) ও শাম্মান রাহিন শান্ত (Shamman Rahin Shanto / Samman Rahin, IUT)। সংবাদ: <a href="https://www.prothomalo.com/lifestyle/n6i0r2gge9" target="_blank" rel="noopener noreferrer">প্রথম আলো</a>, <a href="https://www.thedailystar.net/news/technology/news/bangladeshi-team-wins-bronze-wro-asia-pacific-open-championship-2026-4287001" target="_blank" rel="noopener noreferrer">দ্য ডেইলি স্টার</a>, <a href="https://www.tbsnews.net/economy/corporates/bangladeshs-team-blueprint-wins-bronze-wro-asia-pacific-championship-1556211" target="_blank" rel="noopener noreferrer">দ্য বিজনেস স্ট্যান্ডার্ড</a>, বিজ্ঞানচিন্তা, কিশোর আলো, আরটিভি।</p>

    <h2>স্পনসরশিপ</h2>
    <p class="page-note bn-copy">১২টি স্থান খোলা। <a href="/back">Back the Car</a> · <a href="mailto:${escapeAttr(site.email)}">${escapeHtml(site.email)}</a></p>

    <div class="page-links">
      <a href="/" hreflang="en">English Home</a>
      <a href="/car">Car Specs</a>
      <a href="/mach-daemon">Mach Daemon</a>
      <a href="/builds/talos">Talos (WRO 2026)</a>
      <a href="/team">Team</a>
      <a href="/press">Press</a>
      <a href="/log">Build Log</a>
      <a href="/back">Back the Car</a>
    </div>
  </section>`;

const ggGuideMainHtml = `  <section class="page-block">
    <h1>G-G Diagram (Friction Circle) — Android Guide</h1>
    <p class="page-bluf">A g-g diagram (friction circle / Envelope) plots lateral cornering against braking and acceleration in g. <a href="/mach-daemon">Mach Daemon</a> logs it on any motorcycle or car using Android phone IMU sensors alone — zero external hardware.</p>

    <figure class="page-media page-media-diagram">
      <img src="/img/fire-still.svg" alt="Example g-g diagram showing braking down, acceleration up, and cornering sideways" width="420" height="420">
      <figcaption>Example Mach Daemon Envelope: braking down, acceleration up, cornering left/right.</figcaption>
    </figure>

    <div class="article-body">
      <h2>Four quadrants</h2>
      <p>Every tyre has a finite grip budget. Centre <code>(0, 0)</code> is coasting; radius measures live tyre usage.</p>

      <div class="spec-table-wrap">
        <table class="spec-table">
          <thead>
            <tr>
              <th scope="col">Axis</th>
              <th scope="col">Force</th>
              <th scope="col">Signal</th>
            </tr>
          </thead>
          <tbody>
            <tr><td>Down (-Y)</td><td>Braking (-g)</td><td>Peak decel pre-turn-in — hard hit vs lazy bleed</td></tr>
            <tr><td>Up (+Y)</td><td>Acceleration (+g)</td><td>Exit drive capped by torque &amp; rear grip</td></tr>
            <tr><td>Left / Right (±X)</td><td>Cornering (±g)</td><td>Mid-corner grip (Meghnad calculated: 1.15 g)</td></tr>
            <tr><td>Lower diagonals</td><td>Trail braking</td><td>Trading braking into corner load toward apex</td></tr>
            <tr><td>Upper diagonals</td><td>Corner exit</td><td>Feeding throttle while unwinding lock</td></tr>
          </tbody>
        </table>
      </div>

      <h2>Reading trace shape</h2>
      <ul>
        <li><strong>Cross (+ shape):</strong> Disconnected brake, coast, corner, throttle — unused grip at transitions.</li>
        <li><strong>Rounded lower arc:</strong> Smooth trail braking blending brake release into lateral load without upsetting chassis.</li>
        <li><strong>Asymmetric lobes:</strong> Uneven left/right confidence — or tyre/suspension imbalance.</li>
      </ul>

      <h2>Logging clean data on Android</h2>
      <ol>
        <li><strong>Mount rigidly:</strong> Clamp solid to handlebar, triple clamp, or car mount — soft mounts inject chatter and drift.</li>
        <li><strong>Lock orientation:</strong> Mid-run movement rotates lateral/longitudinal axes.</li>
        <li><strong>Road limits apply:</strong> Start/stop stationary; never touch screens moving.</li>
        <li><strong>Audit shape:</strong> Read transition continuity and symmetry over isolated spikes.</li>
      </ol>

      <h2>Phone IMU vs dedicated logger</h2>
      <div class="spec-table-wrap">
        <table class="spec-table">
          <thead>
            <tr>
              <th scope="col">Factor</th>
              <th scope="col">Dedicated Logger</th>
              <th scope="col">Mach Daemon</th>
            </tr>
          </thead>
          <tbody>
            <tr><td>Hardware</td><td>External IMU/GPS, looms, brackets</td><td>Android phone IMU only</td></tr>
            <tr><td>Swap</td><td>Hard-wired per vehicle</td><td>Any bike or car in seconds</td></tr>
            <tr><td>Privacy</td><td>Local SD / export</td><td>Private by default; opt-in class leaderboards &amp; distance club</td></tr>
            <tr><td>Use case</td><td>Multi-channel CAN/damper logging</td><td>Track days, rider feedback, student &amp; Formula Student testing</td></tr>
          </tbody>
        </table>
      </div>

      <h2>Run Mach Daemon</h2>
      <p>Built in Dhaka by <a href="/team">Tungsten Icarus Racing</a> — Syed Subeh-Sadik Sholok (MIST) &amp; Shamman Rahin Shanto (IUT) — for riders and <a href="/car">Meghnad</a>, with a separate 4,620 km Dhaka–Tokoname, Aichi, Japan distance club.</p>

      <div class="page-cta-row">
        <a class="btn-app" href="${escapeAttr(site.clubUrl)}" target="_blank" rel="noopener noreferrer"><img class="android-icon" src="/img/android.svg" alt="" width="20" height="20" aria-hidden="true">Get Mach Daemon</a>
        <a class="link-quiet" href="/mach-daemon">Mach Daemon Specs</a>
        <a class="link-quiet" href="/log/phone-imu-gg-telemetry-architecture">Phone IMU Architecture</a>
      </div>
    </div>
  </section>`;

// =========================================================================
// 7. Page definitions (5 core + 4 Wave 1 + 1 Wave 2 guide + N Wave 2 posts)
// =========================================================================
const makeWebPageNode = (page, lastmod, extras = {}) => ({
  '@type': 'WebPage',
  '@id': `${page.url}#webpage`,
  url: page.url,
  name: page.title,
  description: page.description,
  inLanguage: page.lang || 'en',
  dateModified: lastmod,
  primaryImageOfPage: {
    '@type': 'ImageObject',
    url: `${origin}${page.ogImage}`,
    width: 1200,
    height: 630,
  },
  speakable: {
    '@type': 'SpeakableSpecification',
    cssSelector: page.path === '/' ? ['h1', '.sunset-lead'] : ['h1', '.page-bluf'],
  },
  isPartOf: { '@id': WEBSITE_ID },
  breadcrumb: { '@id': `${page.url}#breadcrumb` },
  ...extras,
});

const makeBreadcrumbs = (page, items) => ({
  '@type': 'BreadcrumbList',
  '@id': `${page.url}#breadcrumb`,
  itemListElement: items.map((it, idx) => ({
    '@type': 'ListItem',
    position: idx + 1,
    name: it.name,
    item: it.item,
  })),
});

const CORE_PAGES = [
  {
    kind: 'existing',
    path: '/',
    file: 'index.html',
    url: `${origin}/`,
    md: 'index.md',
    mdUrl: `${origin}/index.md`,
    crumbName: 'Home',
    lang: 'en',
    ogLocale: 'en_GB',
    ogImage: '/img/share.jpg',
    ogAlt: 'Tungsten Icarus Racing — Meghnad Formula Student race car concept at sunset',
    title: 'Tungsten Icarus Racing — Motorsport Engineering, Bangladesh',
    description:
      "Dhaka's two-man skunkworks: Meghnad (69-tube Formula Student race car) and Mach Daemon telemetry. WRO APAC 2026 Bronze medallists.",
    hreflang: [
      { lang: 'en', href: `${origin}/` },
      { lang: 'bn-BD', href: `${origin}/bn` },
      { lang: 'x-default', href: `${origin}/` },
    ],
    buildGraph(page, lastmod) {
      return [
        orgNode,
        sholokNode,
        shantoNode,
        websiteNode,
        meghnadNode,
        machDaemonNode,
        ...VIDEOS.filter(v => v.pagePath === '/').map(toVideoSchema),
        makeWebPageNode(page, lastmod, {
          about: { '@id': ORG_ID },
          mainEntity: { '@id': ORG_ID },
          mentions: [{ '@id': MEGHNAD_ID }, { '@id': APP_ID }],
        }),
        makeBreadcrumbs(page, [{ name: 'Home', item: `${origin}/` }]),
      ];
    },
    lastmodDeps: ['index.html', 'data/parts.json', 'data/builds.json', 'data/log.md', 'data/site.json'],
  },
  {
    kind: 'existing',
    path: '/car',
    file: 'car.html',
    url: `${origin}/car`,
    md: 'car.md',
    mdUrl: `${origin}/car.md`,
    crumbName: 'Car Specs',
    lang: 'en',
    ogLocale: 'en_GB',
    ogImage: '/img/share-car.jpg',
    ogAlt: 'Meghnad 69-tube Formula Student race car chassis rendered against a dark horizon before dawn',
    title: 'Meghnad Formula Student Race Car — Tungsten Icarus Racing',
    description:
      'Calculated specs and live build status for Meghnad: 69-tube steel spaceframe Formula Student car in Dhaka targeting Formula SAE Japan 2027.',
    buildGraph(page, lastmod) {
      return [
        orgNode,
        sholokNode,
        shantoNode,
        websiteNode,
        meghnadNode,
        makeWebPageNode(page, lastmod, {
          about: { '@id': MEGHNAD_ID },
          mainEntity: { '@id': MEGHNAD_ID },
        }),
        makeBreadcrumbs(page, [
          { name: 'Home', item: `${origin}/` },
          { name: page.crumbName, item: page.url },
        ]),
      ];
    },
    lastmodDeps: ['car.html', 'data/parts.json', 'data/specs.json', 'data/site.json'],
  },
  {
    kind: 'existing',
    path: '/mach-daemon',
    file: 'mach-daemon.html',
    url: `${origin}/mach-daemon`,
    md: 'mach-daemon.md',
    mdUrl: `${origin}/mach-daemon.md`,
    crumbName: 'Mach Daemon',
    lang: 'en',
    ogLocale: 'en_GB',
    ogImage: '/img/share-mach-daemon.jpg',
    ogAlt: 'Mach Daemon Android race telemetry g-g envelope diagram on dark background',
    title: 'Mach Daemon Race Telemetry App — Tungsten Icarus Racing',
    description:
      'Mach Daemon turns Android phone IMU sensors into a motorsport g-g friction circle on any bike or car — zero external logger, private by default.',
    buildGraph(page, lastmod) {
      return [
        orgNode,
        sholokNode,
        shantoNode,
        websiteNode,
        machDaemonNode,
        makeWebPageNode(page, lastmod, {
          about: { '@id': APP_ID },
          mainEntity: { '@id': APP_ID },
        }),
        makeBreadcrumbs(page, [
          { name: 'Home', item: `${origin}/` },
          { name: page.crumbName, item: page.url },
        ]),
      ];
    },
    lastmodDeps: ['mach-daemon.html', 'data/club.json', 'data/site.json'],
  },
  {
    kind: 'existing',
    path: '/back',
    file: 'back.html',
    url: `${origin}/back`,
    md: 'back.md',
    mdUrl: `${origin}/back.md`,
    crumbName: 'Back the Car',
    lang: 'en',
    ogLocale: 'en_GB',
    ogImage: '/img/share-back.jpg',
    ogAlt: 'Tungsten Icarus Racing sponsorship side-panel preview in dark garage',
    title: 'Sponsor Meghnad — Tungsten Icarus Racing, Bangladesh',
    description:
      'Sponsor Meghnad in Dhaka: 12 slots open, direct line to two builders, WRO APAC 2026 Bronze proof, live side-panel preview and deck request.',
    buildGraph(page, lastmod) {
      return [
        orgNode,
        sholokNode,
        shantoNode,
        websiteNode,
        makeWebPageNode(page, lastmod, {
          about: { '@id': ORG_ID },
          mainEntity: { '@id': ORG_ID },
        }),
        makeBreadcrumbs(page, [
          { name: 'Home', item: `${origin}/` },
          { name: page.crumbName, item: page.url },
        ]),
      ];
    },
    lastmodDeps: ['back.html', 'data/parts.json', 'data/site.json'],
  },
  {
    kind: 'existing',
    path: '/log',
    file: 'log.html',
    url: `${origin}/log`,
    md: 'log.md',
    mdUrl: `${origin}/log.md`,
    crumbName: 'Log',
    lang: 'en',
    ogLocale: 'en_GB',
    ogImage: '/img/share-log.jpg',
    ogAlt: 'Lit Dhaka workshop doorway at night — Meghnad engineering build log',
    title: 'Meghnad Build Log — Tungsten Icarus Racing, Bangladesh',
    description:
      'Unfiltered fabrication log and engineering notes for Meghnad (Formula Student, Dhaka) and Mach Daemon phone-only telemetry.',
    buildGraph(page, lastmod) {
      const blogId = `${page.url}#blog`;
      const logPostNodes = logEntries.map(e => {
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
      const articleRefs = postRecords.map(p => ({
        '@type': 'TechArticle',
        '@id': `${origin}/log/${p.slug}#article`,
        url: `${origin}/log/${p.slug}`,
        headline: p.h1,
        datePublished: p.datePublished,
      }));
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
          blogPost: [...articleRefs.map(a => ({ '@id': a['@id'] })), ...logPostNodes.map(n => ({ '@id': n['@id'] }))],
        },
        ...articleRefs,
        ...logPostNodes,
        makeWebPageNode(page, lastmod, {
          about: { '@id': blogId },
          mainEntity: { '@id': blogId },
        }),
        makeBreadcrumbs(page, [
          { name: 'Home', item: `${origin}/` },
          { name: page.crumbName, item: page.url },
        ]),
      ];
    },
    lastmodDeps: ['log.html', 'data/log.md', ...postRecords.map(p => p.file)],
  },
];

const GENERATED_STATIC_PAGES = [
  {
    kind: 'generated',
    path: '/builds/talos',
    file: 'builds/talos.html',
    url: `${origin}/builds/talos`,
    md: 'builds/talos.md',
    mdUrl: `${origin}/builds/talos.md`,
    crumbName: 'Talos',
    navActive: '/builds/talos',
    lang: 'en',
    ogLocale: 'en_GB',
    ogImage: '/img/share-talos.jpg',
    ogAlt: 'Talos red and black autonomous self-driving car built by Team Blueprint for WRO APAC 2026',
    title: 'Talos Autonomous Car (WRO 2026) — Tungsten Icarus Racing',
    description:
      'Talos case study: offline YOLOv8 + LiDAR autonomous racer built in Dhaka by Team Blueprint (now Tungsten Icarus Racing), WRO APAC 2026 Bronze.',
    mainInner: talosMainHtml,
    buildGraph(page, lastmod) {
      return [
        orgNode,
        sholokNode,
        shantoNode,
        websiteNode,
        talosNode,
        ...VIDEOS.filter(v => v.pagePath === '/builds/talos').map(toVideoSchema),
        makeWebPageNode(page, lastmod, {
          about: { '@id': TALOS_ID },
          mainEntity: { '@id': TALOS_ID },
        }),
        makeBreadcrumbs(page, [
          { name: 'Home', item: `${origin}/` },
          { name: 'Talos', item: page.url },
        ]),
      ];
    },
    lastmodDeps: ['data/builds.json', 'data/site.json', 'scripts/build-seo.mjs'],
  },
  {
    kind: 'generated',
    path: '/team',
    file: 'team.html',
    url: `${origin}/team`,
    md: 'team.md',
    mdUrl: `${origin}/team.md`,
    crumbName: 'Team',
    navActive: '/team',
    lang: 'en',
    ogLocale: 'en_GB',
    ogImage: '/img/share-team.jpg',
    ogAlt: 'Syed Subeh-Sadik Sholok, Azmain Sheikh Rubayed and Shamman Rahin Shanto on the WRO APAC 2026 podium',
    title: 'Team & Founders — Tungsten Icarus Racing, Bangladesh',
    description:
      'Syed Subeh-Sadik Sholok (MIST) and Shamman Rahin Shanto (IUT): founders of Tungsten Icarus Racing, formerly Team Blueprint (WRO APAC 2026 Bronze).',
    mainInner: teamMainHtml,
    buildGraph(page, lastmod) {
      return [
        orgNode,
        sholokNode,
        shantoNode,
        websiteNode,
        makeWebPageNode(page, lastmod, {
          '@type': 'AboutPage',
          about: { '@id': ORG_ID },
          mainEntity: { '@id': ORG_ID },
        }),
        makeBreadcrumbs(page, [
          { name: 'Home', item: `${origin}/` },
          { name: 'Team', item: page.url },
        ]),
      ];
    },
    lastmodDeps: ['data/site.json', 'data/builds.json', 'scripts/build-seo.mjs'],
  },
  {
    kind: 'generated',
    path: '/press',
    file: 'press.html',
    url: `${origin}/press`,
    md: 'press.md',
    mdUrl: `${origin}/press.md`,
    crumbName: 'Press',
    navActive: '',
    lang: 'en',
    ogLocale: 'en_GB',
    ogImage: '/img/share-press.jpg',
    ogAlt: 'Team Blueprint running Talos on the final track at World Robot Olympiad APAC 2026 in Hyderabad',
    title: 'Press & Media Kit — Tungsten Icarus Racing, Bangladesh',
    description:
      'Verified coverage (The Daily Star, Prothom Alo, The Business Standard, WRO Bangladesh), fact sheet and approved assets for Tungsten Icarus Racing.',
    mainInner: pressMainHtml,
    buildGraph(page, lastmod) {
      return [
        orgNode,
        sholokNode,
        shantoNode,
        websiteNode,
        makeWebPageNode(page, lastmod, {
          '@type': 'CollectionPage',
          about: { '@id': ORG_ID },
          mainEntity: { '@id': ORG_ID },
        }),
        makeBreadcrumbs(page, [
          { name: 'Home', item: `${origin}/` },
          { name: 'Press', item: page.url },
        ]),
      ];
    },
    lastmodDeps: ['data/site.json', 'data/parts.json', 'scripts/build-seo.mjs'],
  },
  {
    kind: 'generated',
    path: '/bn',
    file: 'bn.html',
    url: `${origin}/bn`,
    md: 'bn.md',
    mdUrl: `${origin}/bn.md`,
    crumbName: 'বাংলা',
    navActive: '',
    lang: 'bn',
    ogLocale: 'bn_BD',
    ogImage: '/img/share.jpg',
    ogAlt: 'টাংস্টেন ইকারাস রেসিং — মেঘনাদ ফর্মুলা স্টুডেন্ট রেস কার কনসেপ্ট',
    title: 'টাংস্টেন ইকারাস রেসিং — মেঘনাদ ও ম্যাক ডেমন, বাংলাদেশ',
    description:
      'ঢাকার স্বাধীন ফর্মুলা স্টুডেন্ট দল টাংস্টেন ইকারাস রেসিং: মেঘনাদ রেস কার, ম্যাক ডেমন টেলিমেট্রি এবং WRO 2026 ব্রোঞ্জ।',
    hreflang: [
      { lang: 'en', href: `${origin}/` },
      { lang: 'bn-BD', href: `${origin}/bn` },
      { lang: 'x-default', href: `${origin}/` },
    ],
    mainInner: bnMainHtml,
    buildGraph(page, lastmod) {
      return [
        orgNode,
        sholokNode,
        shantoNode,
        websiteNode,
        meghnadNode,
        machDaemonNode,
        makeWebPageNode(page, lastmod, {
          about: { '@id': ORG_ID },
          mainEntity: { '@id': ORG_ID },
        }),
        makeBreadcrumbs(page, [
          { name: 'Home', item: `${origin}/` },
          { name: 'বাংলা', item: page.url },
        ]),
      ];
    },
    lastmodDeps: ['data/site.json', 'data/parts.json', 'scripts/build-seo.mjs'],
  },
  {
    kind: 'generated',
    path: '/guides/gg-diagram',
    file: 'guides/gg-diagram.html',
    url: `${origin}/guides/gg-diagram`,
    md: 'guides/gg-diagram.md',
    mdUrl: `${origin}/guides/gg-diagram.md`,
    crumbName: 'G-G Diagram Guide',
    navActive: '/mach-daemon',
    lang: 'en',
    ogLocale: 'en_GB',
    ogImage: '/img/share-gg-diagram.jpg',
    ogAlt: 'G-G diagram friction circle plot showing braking, cornering and acceleration on Android',
    title: 'G-G Diagram (Friction Circle) Guide — Mach Daemon Telemetry',
    description:
      'How to read a motorsport g-g friction circle and log braking, cornering and acceleration on Android with Mach Daemon — phone IMU only.',
    mainInner: ggGuideMainHtml,
    includeAndroidCredit: true,
    buildGraph(page, lastmod) {
      const articleId = `${page.url}#article`;
      return [
        orgNode,
        sholokNode,
        shantoNode,
        websiteNode,
        machDaemonNode,
        {
          '@type': 'TechArticle',
          '@id': articleId,
          headline: 'G-G Diagram (Friction Circle) — Android Guide',
          description: page.description,
          image: `${origin}${page.ogImage}`,
          datePublished: '2026-12-30',
          dateModified: lastmod,
          inLanguage: 'en',
          author: { '@id': SHOLOK_ID },
          publisher: { '@id': ORG_ID },
          about: { '@id': APP_ID },
          mainEntityOfPage: { '@id': `${page.url}#webpage` },
        },
        makeWebPageNode(page, lastmod, {
          about: { '@id': APP_ID },
          mainEntity: { '@id': articleId },
        }),
        makeBreadcrumbs(page, [
          { name: 'Home', item: `${origin}/` },
          { name: 'Mach Daemon', item: `${origin}/mach-daemon` },
          { name: 'G-G Diagram Guide', item: page.url },
        ]),
      ];
    },
    lastmodDeps: ['data/site.json', 'data/club.json', 'scripts/build-seo.mjs'],
  },
];

const GENERATED_POST_PAGES = postRecords.map(p => {
  const authorRef =
    p.author === 'sholok'
      ? { '@id': SHOLOK_ID }
      : p.author === 'shanto'
        ? { '@id': SHANTO_ID }
        : { '@id': ORG_ID };
  const authorLabel =
    p.author === 'sholok'
      ? 'Syed Subeh-Sadik Sholok (MIST)'
      : p.author === 'shanto'
        ? 'Shamman Rahin Shanto (IUT)'
        : 'Tungsten Icarus Racing';
  const mainInner = `  <section class="page-block">
    <p class="article-meta"><span><a href="/log">Build Log</a></span><span>Published <time datetime="${escapeAttr(p.datePublished)}">${escapeHtml(formatDateGb(p.datePublished))}</time></span><span>By ${escapeHtml(authorLabel)}</span></p>
    <h1>${escapeHtml(p.h1)}</h1>
    <p class="page-bluf">${escapeHtml(p.bluf)}</p>
    <article class="article-body">
${renderMarkdownToHtml(p.bodyMd)}
    </article>
    <p class="page-note">Engineered in Dhaka by <a href="/team">Tungsten Icarus Racing</a> — Syed Subeh-Sadik Sholok (MIST) &amp; Shamman Rahin Shanto (IUT).</p>
    <div class="page-links">
      <a href="/log">All Build Log &amp; Notes</a>
      <a href="/car">Meghnad Specs</a>
      <a href="/mach-daemon">Mach Daemon</a>
      <a href="/back">Back the Car</a>
    </div>
  </section>`;

  return {
    kind: 'generated',
    isPost: true,
    post: p,
    path: `/log/${p.slug}`,
    file: `log/${p.slug}.html`,
    url: `${origin}/log/${p.slug}`,
    md: `log/${p.slug}.md`,
    mdUrl: `${origin}/log/${p.slug}.md`,
    crumbName: p.h1,
    navActive: '/log',
    lang: 'en',
    ogLocale: 'en_GB',
    ogImage: p.ogImage,
    ogAlt: p.ogAlt,
    title: p.title,
    description: p.description,
    mainInner,
    buildGraph(page, lastmod) {
      const articleId = `${page.url}#article`;
      const mentionsMeghnad = /meghnad/i.test(p.bluf + ' ' + p.bodyMd);
      const mentionsMach = /mach daemon/i.test(p.bluf + ' ' + p.bodyMd);
      return [
        orgNode,
        sholokNode,
        shantoNode,
        websiteNode,
        ...(mentionsMeghnad ? [meghnadNode] : []),
        ...(mentionsMach ? [machDaemonNode] : []),
        {
          '@type': 'TechArticle',
          '@id': articleId,
          headline: p.h1,
          description: p.description,
          image: `${origin}${p.ogImage}`,
          datePublished: p.datePublished,
          dateModified: lastmod,
          inLanguage: 'en',
          author: authorRef,
          publisher: { '@id': ORG_ID },
          mainEntityOfPage: { '@id': `${page.url}#webpage` },
        },
        makeWebPageNode(page, lastmod, {
          about: { '@id': articleId },
          mainEntity: { '@id': articleId },
        }),
        makeBreadcrumbs(page, [
          { name: 'Home', item: `${origin}/` },
          { name: 'Log', item: `${origin}/log` },
          { name: p.h1, item: page.url },
        ]),
      ];
    },
    lastmodDeps: [p.file, 'data/site.json'],
  };
});

const ALL_PAGES = [...CORE_PAGES, ...GENERATED_STATIC_PAGES, ...GENERATED_POST_PAGES];

// =========================================================================
// 8. Truthful content-hash lastmod ledger (data/lastmod.json)
// =========================================================================
const lastmodPath = join(ROOT, 'data/lastmod.json');
const prevLastmod = existsSync(lastmodPath) ? JSON.parse(readFileSync(lastmodPath, 'utf8')) : {};
const nextLastmod = {};

const renderHeadMeta = (page, lastmod) => {
  const graph = {
    '@context': 'https://schema.org',
    '@graph': page.buildGraph(page, lastmod),
  };
  const hreflangTags = (page.hreflang || [])
    .map(h => `<link rel="alternate" hreflang="${escapeAttr(h.lang)}" href="${escapeAttr(h.href)}">`)
    .join('\n');
  const ogImgAbs = `${origin}${page.ogImage}`;
  return `<title>${escapeHtml(page.title)}</title>
<meta name="description" content="${escapeAttr(page.description)}">
<link rel="canonical" href="${escapeAttr(page.url)}">
<link rel="alternate" type="text/markdown" href="/${escapeAttr(page.md)}" title="${escapeAttr(page.crumbName)} (Markdown)">
<link rel="alternate" type="application/atom+xml" href="/feed.xml" title="Tungsten Icarus Racing — Build Log &amp; Engineering Notes">${hreflangTags ? '\n' + hreflangTags : ''}
<meta property="og:type" content="${page.isPost || page.path === '/guides/gg-diagram' ? 'article' : 'website'}">
<meta property="og:site_name" content="${escapeAttr(site.brandName)}">
<meta property="og:locale" content="${escapeAttr(page.ogLocale || 'en_GB')}">
<meta property="og:title" content="${escapeAttr(page.title)}">
<meta property="og:description" content="${escapeAttr(page.description)}">
<meta property="og:url" content="${escapeAttr(page.url)}">
<meta property="og:image" content="${escapeAttr(ogImgAbs)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${escapeAttr(page.ogAlt)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${escapeAttr(page.title)}">
<meta name="twitter:description" content="${escapeAttr(page.description)}">
<meta name="twitter:image" content="${escapeAttr(ogImgAbs)}">
<meta name="twitter:image:alt" content="${escapeAttr(page.ogAlt)}">
<script type="application/ld+json">
${safeJsonLd(graph)}
</script>`;
};

const extractMainForHash = html => {
  const m = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  return (m ? m[1] : html).replace(/\s+/g, ' ').trim();
};

const resolveLastmod = (page, contentBody) => {
  const contentHash = sha256(`${page.title}|${page.description}|${contentBody}`);
  const prev = prevLastmod[page.path];
  let date;
  if (prev && prev.hash === contentHash && /^\d{4}-\d{2}-\d{2}$/.test(prev.lastmod)) {
    date = prev.lastmod;
  } else if (page.isPost && page.post?.dateModified) {
    date = page.post.dateModified;
  } else if (!prev) {
    date = gitDate(...(page.lastmodDeps || [])) || latestLogDate || todayIso();
  } else {
    date = todayIso();
  }
  nextLastmod[page.path] = { hash: contentHash, lastmod: date };
  return date;
};

// =========================================================================
// 9. Render & write all HTML pages (existing 5 + generated Wave 1-2)
// =========================================================================
for (const page of ALL_PAGES) {
  if (page.kind === 'existing') {
    let html = readText(page.file);
    if (page.file === 'index.html') {
      html = replaceBlock(html, 'BUILDS', renderBuildsSection());
      html = replaceBlock(html, 'LOG-HOME', renderLogArticles(logEntries.slice(0, 3), false));
    } else if (page.file === 'log.html') {
      html = replaceBlock(html, 'POSTS-LIST', renderPostsList());
      html = replaceBlock(html, 'LOG-ALL', renderLogArticles(logEntries, true));
    } else if (page.file === 'car.html') {
      html = replaceBlock(html, 'SPEC-SHEET', renderSpecSheet());
      html = replaceBlock(html, 'PARTS-TABLE', renderPartsTable());
    }
    html = html.replace(/<span data-percent>[^<]*<\/span>/g, `<span data-percent>${pct}%</span>`);
    const lastmod = resolveLastmod(page, extractMainForHash(html));
    page.lastmod = lastmod;
    html = replaceBlock(html, 'HEAD-META', renderHeadMeta(page, lastmod));
    writeText(page.file, html);
  } else {
    const mainNormalized = page.mainInner.replace(/<span data-percent>[^<]*<\/span>/g, `<span data-percent>${pct}%</span>`);
    const lastmod = resolveLastmod(page, mainNormalized.replace(/\s+/g, ' ').trim());
    page.lastmod = lastmod;
    const headMeta = renderHeadMeta(page, lastmod);
    const html = renderSubpageShell({
      lang: page.lang,
      headMeta,
      navActive: page.navActive,
      mainInner: mainNormalized,
      includeAndroidCredit: !!page.includeAndroidCredit,
    });
    writeText(page.file, html);
  }
}

writeText('data/lastmod.json', JSON.stringify(nextLastmod, null, 2) + '\n');

// =========================================================================
// 10. Generate robots.txt (all 30 crawlers explicitly allowed + both sitemaps)
// =========================================================================
const crawlers = [
  '*',
  'Googlebot',
  'Googlebot-Image',
  'Googlebot-News',
  'Bingbot',
  'Applebot',
  'Applebot-Extended',
  'DuckDuckBot',
  'DuckAssistBot',
  'YandexBot',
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
  'MistralAI-Index',
  'MistralAI-User',
  'MistralAI-Training',
  'meta-webindexer',
  'meta-externalfetcher',
  'Meta-ExternalAgent',
  'Amzn-SearchBot',
  'Amzn-User',
  'Amazonbot',
  'Bytespider',
  'AI2Bot',
];
const robotsBody =
  crawlers
    .map(ua => `User-agent: ${ua}\nAllow: /\nDisallow: /private/\nDisallow: /tests/\nDisallow: /scripts/\n`)
    .join('\n') +
  `\nSitemap: ${origin}/sitemap.xml\nSitemap: ${origin}/video-sitemap.xml\n`;
writeText('robots.txt', robotsBody);

// =========================================================================
// 11. Generate sitemap.xml (with hreflang & image tags) + video-sitemap.xml
// =========================================================================
const urlEntries = ALL_PAGES.map(page => {
  const xhtmlLinks = (page.hreflang || [])
    .map(h => `    <xhtml:link rel="alternate" hreflang="${escapeHtml(h.lang)}" href="${escapeHtml(h.href)}"/>`)
    .join('\n');
  const imgTag = `    <image:image>\n      <image:loc>${escapeHtml(`${origin}${page.ogImage}`)}</image:loc>\n      <image:caption>${escapeHtml(page.ogAlt)}</image:caption>\n    </image:image>`;
  return `  <url>\n    <loc>${escapeHtml(page.url)}</loc>\n    <lastmod>${page.lastmod}</lastmod>${xhtmlLinks ? '\n' + xhtmlLinks : ''}\n${imgTag}\n  </url>`;
}).join('\n');

const sitemapBody = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:xhtml="http://www.w3.org/1999/xhtml"
        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${urlEntries}
</urlset>
`;
writeText('sitemap.xml', sitemapBody);

const videosByPage = new Map();
for (const v of VIDEOS) {
  const loc = `${origin}${v.pagePath}`;
  if (!videosByPage.has(loc)) videosByPage.set(loc, []);
  videosByPage.get(loc).push(v);
}
const videoSitemapEntries = [...videosByPage.entries()]
  .map(([loc, vids]) => {
    const vXml = vids
      .map(
        v => `    <video:video>
      <video:thumbnail_loc>${escapeHtml(v.thumbnailUrl)}</video:thumbnail_loc>
      <video:title>${escapeHtml(v.name)}</video:title>
      <video:description>${escapeHtml(v.description)}</video:description>
      <video:content_loc>${escapeHtml(v.contentUrl)}</video:content_loc>
      <video:duration>${Number(v.duration.replace(/\D/g, ''))}</video:duration>
      <video:publication_date>${escapeHtml(v.uploadDate)}</video:publication_date>
      <video:family_friendly>yes</video:family_friendly>
    </video:video>`
      )
      .join('\n');
    return `  <url>\n    <loc>${escapeHtml(loc)}</loc>\n${vXml}\n  </url>`;
  })
  .join('\n');

writeText(
  'video-sitemap.xml',
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">
${videoSitemapEntries}
</urlset>
`
);

// =========================================================================
// 12. Generate Atom 1.0 (/feed.xml), JSON Feed (/feed.json), & /data/entity.json
// =========================================================================
const feedItems = [
  ...postRecords.map(p => ({
    id: `${origin}/log/${p.slug}`,
    url: `${origin}/log/${p.slug}`,
    title: p.h1,
    date: p.datePublished,
    updated: p.dateModified,
    summary: p.bluf,
    author:
      p.author === 'sholok'
        ? 'Syed Subeh-Sadik Sholok'
        : p.author === 'shanto'
          ? 'Shamman Rahin Shanto'
          : site.brandName,
  })),
  ...logEntries.map(e => ({
    id: `${origin}/log#${e.id}`,
    url: `${origin}/log#${e.id}`,
    title: `Workshop Log — ${e.label}`,
    date: e.date,
    updated: e.date,
    summary: e.words,
    author: site.brandName,
  })),
].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

const feedUpdated = (feedItems[0]?.updated || latestLogDate) + 'T00:00:00Z';

const atomEntries = feedItems
  .map(
    it => `  <entry>
    <id>${escapeHtml(it.id)}</id>
    <title>${escapeHtml(it.title)}</title>
    <link href="${escapeHtml(it.url)}" rel="alternate" type="text/html"/>
    <published>${it.date}T00:00:00Z</published>
    <updated>${it.updated}T00:00:00Z</updated>
    <author><name>${escapeHtml(it.author)}</name></author>
    <summary>${escapeHtml(it.summary)}</summary>
  </entry>`
  )
  .join('\n');

writeText(
  'feed.xml',
  `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <id>${escapeHtml(origin)}/</id>
  <title>Tungsten Icarus Racing — Meghnad Build Log &amp; Engineering Notes</title>
  <subtitle>Unfiltered build log and engineering notes for Meghnad (Formula Student, Dhaka) and Mach Daemon telemetry.</subtitle>
  <link href="${escapeHtml(origin)}/feed.xml" rel="self" type="application/atom+xml"/>
  <link href="${escapeHtml(origin)}/log" rel="alternate" type="text/html"/>
  <updated>${feedUpdated}</updated>
  <author><name>${escapeHtml(site.brandName)}</name></author>
${atomEntries}
</feed>
`
);

writeText(
  'feed.json',
  JSON.stringify(
    {
      version: 'https://jsonfeed.org/version/1.1',
      title: 'Tungsten Icarus Racing — Meghnad Build Log & Engineering Notes',
      home_page_url: `${origin}/log`,
      feed_url: `${origin}/feed.json`,
      language: 'en',
      authors: [{ name: site.brandName, url: `${origin}/team` }],
      items: feedItems.map(it => ({
        id: it.id,
        url: it.url,
        title: it.title,
        summary: it.summary,
        date_published: `${it.date}T00:00:00Z`,
        date_modified: `${it.updated}T00:00:00Z`,
        authors: [{ name: it.author }],
      })),
    },
    null,
    2
  ) + '\n'
);

writeText(
  'data/entity.json',
  JSON.stringify(
    {
      canonicalOrigin: origin,
      machDaemonOrigin,
      organization: {
        name: site.brandName,
        alternateNames: site.alternateNames,
        location: `${site.location.city}, ${site.location.country}`,
        email: site.email,
        sameAs: site.sameAs,
        disambiguation:
          'Full-scale Formula Student motorsport team in Dhaka, Bangladesh (formerly Team Blueprint at World Robot Olympiad Asia-Pacific Open Championship 2026). Unrelated to European F1 in Schools / STEM Racing teams or operating-system Mach kernel daemons.',
      },
      founders: site.founders,
      activePrograms: {
        meghnad: {
          type: 'Formula Student race car',
          url: `${origin}/car`,
          percentBuilt: pct,
          targetCompetition: 'Formula SAE Japan, August 2027 (entry not confirmed yet)',
          chassis: '69-tube steel spaceframe, 51 kg bare frame, ~2,500 Nm/deg calculated',
          wings: 'None. Less to break.',
          engineStatus: 'Not chosen yet (CFMoto 300SR or KTM 390)',
        },
        machDaemon: {
          type: 'Android race telemetry app (g-g diagram / Envelope)',
          url: `${origin}/mach-daemon`,
          webAppUrl: `${machDaemonOrigin}/`,
          clubUrl: site.clubUrl,
          clubGoalKm: club.goalKm,
          pricing: '0 USD',
        },
      },
      priorFlagship: {
        name: 'Talos',
        url: `${origin}/builds/talos`,
        competition: 'World Robot Olympiad Asia-Pacific Open Championship 2026 (Hyderabad)',
        result: 'Bronze (3rd in Asia-Pacific, fastest open-track run / highest score in Open round, 1st in Bangladesh, 149 teams from 25 countries)',
      },
      press: site.press,
      otherOutlets: site.otherOutlets,
      pages: ALL_PAGES.map(p => ({ path: p.path, url: p.url, markdownUrl: p.mdUrl, lastmod: p.lastmod })),
    },
    null,
    2
  ) + '\n'
);

// =========================================================================
// 13. Generate Markdown companions (absolute links!), llms.txt, llms-full.txt
// =========================================================================
const partsMdTable = [
  '| Subsystem | Status | Current specification |',
  '| --- | --- | --- |',
  ...parts.map(p => `| ${p.name} | ${partStatusLabel(p)} | ${p.line} |`),
].join('\n');

const logMdEntries = logEntries
  .map(e => {
    const lines = [`### ${e.label} (${e.date})`, '', e.words];
    if (e.photo) lines.push('', `![${e.photo.alt}](${origin}/${e.photo.src})`);
    if (e.run) lines.push('', `[See the Run](${e.run})`);
    return lines.join('\n');
  })
  .join('\n\n');

const pressMdList = [
  ...(site.press || []).map(
    item => `- **${item.outlet}** (${item.dateLabel}): [${item.headline}](${item.url})`
  ),
  `- Also recorded by [World Robot Olympiad Bangladesh](${site.wroBangladeshUrl}) and covered by Bigganchinta, Kishor Alo and RTV.`,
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

- **Proven at smaller scale.** Built and coded a self-driving car from scratch — Asia-Pacific Bronze.
- **Hardware + software.** Meghnad races events. Mach Daemon runs with riders and drivers all year.
- **No logo clutter.** Two engineers. 12 slots. Deal straight with the builders.
- **Full transparency.** Public build log. Monthly sponsor spending reports.

**Why our own team?**
Committees make minutes.
We make race cars.`;

const indexMd = `# Tungsten Icarus Racing

Canonical URL: ${origin}/

Independent Formula Student engineering team in Dhaka, Bangladesh — Syed Subeh-Sadik Sholok (Military Institute of Science and Technology, MIST) and Shamman Rahin Shanto (Islamic University of Technology, IUT; press alias: Samman Rahin).

Disambiguation: Full-scale Formula Student motorsport team in Dhaka, Bangladesh (formerly **Team Blueprint**, World Robot Olympiad APAC 2026). Unrelated to European F1 in Schools or STEM Racing teams.

## Active programs

- **Meghnad** — Ground-up Formula Student race car. Handling, brakes and cooling simulated; ${pct}% built. 69-tube steel spaceframe (51 kg bare, ~2,500 Nm/deg calculated), four-corner double wishbones, 10 in rims, 18 in slicks, 30°/22° steering, CAD seat, engine unchosen (CFMoto 300SR or KTM 390), zero wings. Target: Formula SAE Japan, August 2027 (entry not confirmed yet). [Car Specs](${origin}/car.md)
- **Mach Daemon** — Standalone Android race telemetry (${machDaemonOrigin}/): phone IMU sensors alone log braking, cornering and acceleration (g-g Envelope) on any motorcycle or car. Optional vehicle-class leaderboards; separate ${club.goalKm.toLocaleString('en-GB')} km Dhaka-to-Tokoname, Aichi, Japan distance club. Planned for Meghnad. [Mach Daemon](${origin}/mach-daemon.md) · [G-G Guide](${origin}/guides/gg-diagram.md)

## Track record

As **Team Blueprint** in Dhaka, Syed Subeh-Sadik Sholok (MIST), Shamman Rahin Shanto (IUT) and Azmain Sheikh Rubayed (Northern University Bangladesh) engineered **Talos** — autonomous on offline YOLOv8 vision, LiDAR, Raspberry Pi 5 and STM32, zero cloud. Visa delays crushed a month into half a week; we built practice tracks at home and outside our Hyderabad hotel. [Talos Case Study](${origin}/builds/talos.md).

- **1st** in Bangladesh national round (autonomous vehicle)
- **3rd** in Asia-Pacific (Bronze), Future Engineers — fastest open-track run / Open-round high score, 149 teams, 25 countries, World Robot Olympiad Asia-Pacific Open Championship 2026, Hyderabad

### Press coverage

${pressMdList}

## ${buildsData.heading}

${buildsData.line}

${buildsMdList}

${whyUsMd}

## Build log

${logMdEntries}

## Links & Contact

- Instagram: ${site.instagram} · Facebook: ${site.facebook}
- 12 sponsor slots open on Meghnad: [Back the Car](${origin}/back.md)
- Contact: ${site.email}
- Pages: [Log](${origin}/log.md) · [Team](${origin}/team.md) · [Press](${origin}/press.md) · [বাংলা](${origin}/bn.md)
`;

const carMd = `# Meghnad — Formula Student Race Car

Canonical URL: ${origin}/car

Full-scale Formula Student race car engineered from bare CAD in Dhaka, Bangladesh by Tungsten Icarus Racing. Handling, brakes and cooling simulated; 69-tube steel spaceframe, zero wings, ${pct}% built. Target: Formula SAE Japan, August 2027 (entry not confirmed yet).

## ${specsData.heading}

${specsData.note}

| Group | Item | Value |
| --- | --- | --- |
${specsMdTable}

**${specsData.enginePrompt.heading}** [${specsData.enginePrompt.text}](${specsData.enginePrompt.url})

## Subsystems & build status

${partsMdTable}

## Engineering facts

- **Target:** Formula SAE Japan, August 2027 — international university race-car engineering competition. Entry not confirmed yet.
- **Why no wings:** None. Less to break. Deep dive: [Why Meghnad runs no wings](${origin}/log/why-meghnad-runs-no-wings.md).
- **Chassis & engine notes:** [69-tube spaceframe](${origin}/log/meghnad-69-tube-spaceframe-design.md) · [CFMoto 300SR vs KTM 390](${origin}/log/cfmoto-300sr-vs-ktm-390-formula-student.md).
- **Builders:** [Tungsten Icarus Racing](${origin}/team.md) (Dhaka, Bangladesh) — Syed Subeh-Sadik Sholok (MIST) & Shamman Rahin Shanto (IUT; press alias: Samman Rahin). Unrelated to European F1 in Schools or STEM Racing teams.
- **Track record:** Formerly Team Blueprint with Azmain Sheikh Rubayed (Northern University Bangladesh): built [Talos](${origin}/builds/talos.md) (offline YOLOv8, LiDAR, Raspberry Pi 5, STM32 — zero cloud). 1st in Bangladesh, Bronze (3rd Asia-Pacific, Open-round high score, 149 teams, 25 countries) at World Robot Olympiad APAC 2026, Hyderabad.
- **Telemetry & log:** Planned to run [Mach Daemon](${origin}/mach-daemon.md). Follow [Build Log](${origin}/log.md), [Home](${origin}/index.md), or [Back the Car](${origin}/back.md).

## Press coverage

${pressMdList}
`;

const machDaemonMd = `# Mach Daemon — Race Telemetry App

Canonical URL: ${origin}/mach-daemon

Standalone Android race telemetry engineered in Dhaka, Bangladesh by Tungsten Icarus Racing (${machDaemonOrigin}/). Phone IMU sensors alone log braking, cornering and acceleration (g-g diagram / Envelope) on any motorcycle or car — plus a private ${club.goalKm.toLocaleString('en-GB')} km Dhaka-to-Tokoname, Aichi, Japan distance club. Unrelated to OS Mach kernel daemons.

Club & Android early build: ${site.clubUrl}

Android only for now. Track and road — limits still apply.

## Capabilities

| Capability | Details |
| --- | --- |
| Axes | Braking, cornering, acceleration (g-g diagram / Envelope) |
| Platform | Android — early build live |
| Web hub | ${machDaemonOrigin}/ |
| Hardware | Phone IMU only — zero external logger |
| Vehicles | Any motorcycle or car |
| Leaderboards | Optional, by vehicle class (bikes & cars). Runs start private; you choose what publishes. |
| Club & privacy | Separate distance-only club; club total only. |
| Meghnad | Planned for Meghnad track testing |

## Key details

- **G-G Envelope:** Lateral cornering across, braking down, acceleration up — race-team telemetry straight from your phone. [G-G Guide](${origin}/guides/gg-diagram.md) · [Phone IMU Architecture](${origin}/log/phone-imu-gg-telemetry-architecture.md).
- **Compatibility:** Any motorcycle or car with an Android phone. Early build live at ${site.clubUrl}.
- **Privacy & limits:** Runs start private; you choose what goes public. Club logs distance only. For track and road.
- **Engineers:** [Tungsten Icarus Racing](${origin}/team.md) (Dhaka, Bangladesh) — Syed Subeh-Sadik Sholok (MIST) & Shamman Rahin Shanto (IUT), World Robot Olympiad APAC 2026 Bronze medallists (Team Blueprint).

Links: [Home](${origin}/index.md) · [Car Specs](${origin}/car.md) · [G-G Guide](${origin}/guides/gg-diagram.md) · [Log](${origin}/log.md) · [Back the Car](${origin}/back.md)
`;

const backMd = `# Sponsor Meghnad — Tungsten Icarus Racing

Canonical URL: ${origin}/back

12 sponsor slots open on Meghnad — a ground-up Formula Student race car (${pct}% built) engineered in Dhaka, Bangladesh for Formula SAE Japan, August 2027 (entry not confirmed yet) by World Robot Olympiad APAC 2026 Bronze medallists (3rd, Future Engineers, 149 teams, 25 countries).

${whyUsMd}

## At a glance

| Item | Verified detail |
| --- | --- |
| Sponsor slots | 12 open on the car |
| Track record | World Robot Olympiad APAC 2026 Bronze — 3rd (Future Engineers), 149 teams, 25 countries, 1st in Bangladesh, Open-round high score (as Team Blueprint) |
| National press | The Daily Star, Prothom Alo, The Business Standard, WRO Bangladesh, Bigganchinta, Kishor Alo, RTV |
| Build status | Designed (handling, brakes, cooling simulated) — ${pct}% built |
| Target | Formula SAE Japan, August 2027 — entry not confirmed yet |
| Contact | ${site.email} |

## Key details

- **Who we are:** Tungsten Icarus Racing (Dhaka, Bangladesh) — Syed Subeh-Sadik Sholok (MIST) & Shamman Rahin Shanto (IUT). Engineering Meghnad and Mach Daemon after World Robot Olympiad APAC 2026 Bronze in Hyderabad (3rd, Future Engineers — 149 teams, 25 countries, Open-round high score, 1st in Bangladesh) with a ground-up autonomous car. [Team](${origin}/team.md) · [Talos](${origin}/builds/talos.md).
- **What sponsors get:** Your name on the car, in every build and race video, and beside the story. 12 slots open. Full terms in the deck.
- **Build status:** Fully designed — handling, brakes and cooling simulated. ${pct}% built. [Car Specs](${origin}/car.md) · [Build Log](${origin}/log.md).
- **Mach Daemon:** [Mach Daemon](${origin}/mach-daemon.md) (${machDaemonOrigin}/) — standalone Android telemetry app (early build live) giving riders and drivers race-team g-g data.
- **Target:** Formula SAE Japan, August 2027 — international university race-car competition. Entry not confirmed yet.
- **The deck:** Write to Sholok at ${site.email}.

## Press coverage

${pressMdList}
`;

const logPageMd = `# Meghnad Build Log — Tungsten Icarus Racing

Canonical URL: ${origin}/log

Unfiltered fabrication log and engineering notes for Meghnad (Formula Student, Dhaka) and Mach Daemon telemetry by Tungsten Icarus Racing.

Every physical step logged newest first: 69-tube steel spaceframe, double wishbones, steering, seat, engine, 10 in wheels — no wings. Handling, brakes and cooling simulated; ${pct}% built; target Formula SAE Japan, August 2027 (entry not confirmed yet).

## Engineering Notes

${postRecords.map(p => `- [${p.h1}](${origin}/log/${p.slug}.md) (${p.datePublished}): ${p.description}`).join('\n')}

## Workshop Log

${logMdEntries}

Feeds: [Atom](${origin}/feed.xml) · [JSON](${origin}/feed.json) | Social: [Instagram](${site.instagram}) · [Facebook](${site.facebook})

Links: [Home](${origin}/index.md) · [Car Specs](${origin}/car.md) · [Mach Daemon](${origin}/mach-daemon.md) · [Talos](${origin}/builds/talos.md) · [Back the Car](${origin}/back.md)
`;

const talosMd = `# Talos — Autonomous Car (World Robot Olympiad 2026 Bronze)

Canonical URL: ${origin}/builds/talos

Ground-up autonomous racer built in Dhaka by **Team Blueprint** — Syed Subeh-Sadik Sholok (MIST), Shamman Rahin Shanto (IUT; press alias: **Samman Rahin**), and Azmain Sheikh Rubayed (Northern University Bangladesh).

- **Bangladesh 2026:** 1st (National Champion, Future Engineers)
- **World Robot Olympiad APAC 2026 (Hyderabad):** 3rd (Bronze), fastest open-track run / Open-round high score across 149 teams, 25 countries
- **Architecture:** Ackermann steering (3 ground-up revisions), locked rear axle, 5:1 gearing, offline YOLOv8 camera, lower-mounted LiDAR, Raspberry Pi 5, STM32 — zero cloud
- **Grit:** Visa delays crushed a month into half a week; built practice tracks at home and outside our Hyderabad hotel
- **Track clip:** ${origin}/img/builds/talos-run.mp4

Post-Hyderabad, Sholok and Shanto founded [Tungsten Icarus Racing](${origin}/team.md) to engineer [Meghnad](${origin}/car.md) (Formula Student car; target Formula SAE Japan, August 2027 — entry not confirmed yet) and [Mach Daemon](${origin}/mach-daemon.md) telemetry.

## ${buildsData.heading}

${buildsMdList}

## Verified press coverage

${pressMdList}
`;

const teamMd = `# Team & Founders — Tungsten Icarus Racing

Canonical URL: ${origin}/team

Independent Dhaka Formula Student engineering team, formerly **Team Blueprint** at the World Robot Olympiad Asia-Pacific Open Championship 2026.

**Disambiguation:** Full-scale Formula Student team in Dhaka — unrelated to European F1 in Schools or STEM Racing. Mach Daemon (${machDaemonOrigin}/) is Android race telemetry, unrelated to OS Mach kernel daemons.

## Founders

- **Syed Subeh-Sadik Sholok** — Military Institute of Science and Technology (MIST, https://mist.ac.bd/)
- **Shamman Rahin Shanto** — Islamic University of Technology (IUT, https://www.iutoic-dhaka.edu/); press & WRO Bangladesh alias: **Samman Rahin**

## Hardware track record

${buildsMdList}

## Links & Contact

- [Home](${origin}/index.md) · [Car Specs](${origin}/car.md) · [Talos](${origin}/builds/talos.md) · [Mach Daemon](${origin}/mach-daemon.md) (${machDaemonOrigin}/) · [Press](${origin}/press.md) · [Back the Car](${origin}/back.md)
- Contact: ${site.email}
`;

const pressMd = `# Press & Media Kit — Tungsten Icarus Racing

Canonical URL: ${origin}/press

Verified coverage and journalist quick-fact sheet for **Tungsten Icarus Racing** (formerly **Team Blueprint**, World Robot Olympiad APAC 2026 Bronze medallists).

## Published coverage

${pressMdList}

## Quick facts

- **Team:** Tungsten Icarus Racing (Dhaka, Bangladesh)
- **Founders:** Syed Subeh-Sadik Sholok (MIST) & Shamman Rahin Shanto (IUT; press alias: Samman Rahin)
- **Race car:** [Meghnad](${origin}/car.md) — 69-tube steel spaceframe Formula Student car, ${pct}% built; target Formula SAE Japan, August 2027 (entry not confirmed yet)
- **Software:** [Mach Daemon](${origin}/mach-daemon.md) (${machDaemonOrigin}/)
- **Assets:** Podium (${origin}/img/crew/podium.webp), Meghnad CAD (${origin}/img/dawn/wide/fallback-0.webp), Talos (${origin}/img/builds/talos-three-quarter.webp)
- **Contact:** ${site.email}
`;

const bnMd = `# টাংস্টেন ইকারাস রেসিং (Tungsten Icarus Racing — বাংলা)

Canonical URL: ${origin}/bn
English canonical URL: ${origin}/

ঢাকার স্বাধীন ফর্মুলা স্টুডেন্ট ইঞ্জিনিয়ারিং দল টাংস্টেন ইকারাস রেসিং তৈরি করছে **মেঘনাদ (Meghnad)** (${pct}% নির্মিত; লক্ষ্য Formula SAE Japan, আগস্ট ২০২৭ — এন্ট্রি নিশ্চিত নয়) ও ফোন-সেন্সর অ্যান্ড্রয়েড টেলিমেট্রি অ্যাপ **ম্যাক ডেমন (Mach Daemon)** (${machDaemonOrigin}/)।

প্রতিষ্ঠাতা: সৈয়দ সুবেহ-সাদিক শ্লোক (MIST) ও শাম্মান রাহিন শান্ত (IUT; সংবাদমাধ্যমে সাম্মান রাহিন)। এর আগে **টিম ব্লুপ্রিন্ট (Team Blueprint)** হয়ে চালকবিহীন গাড়ি **টালোস (Talos)** নিয়ে World Robot Olympiad এশিয়া-প্যাসিফিক ২০২৬-এ বাংলাদেশে ১ম এবং ২৫ দেশের ১৪৯ দলের মধ্যে ৩য় (ব্রোঞ্জ) হয়েছেন।

- [কার স্পেসিফিকেশন](${origin}/car.md) · [ম্যাক ডেমন](${origin}/mach-daemon.md) · [টালোস](${origin}/builds/talos.md) · [স্পনসরশিপ](${origin}/back.md) · যোগাযোগ: ${site.email}
`;

const ggGuideMd = `# G-G Diagram (Friction Circle) — Android Telemetry Guide

Canonical URL: ${origin}/guides/gg-diagram

A g-g diagram (friction circle / Envelope) plots lateral cornering (±X) against longitudinal acceleration (+Y) and braking (-Y) in g. [Mach Daemon](${origin}/mach-daemon.md) (${machDaemonOrigin}/) logs it on any motorcycle or car using Android phone IMU sensors alone — zero external hardware.

## Four quadrants

| Axis / Quadrant | Force | What it exposes |
| --- | --- | --- |
| Down (-Y) | Braking (-g) | Peak deceleration — decisive hit vs lazy bleed |
| Up (+Y) | Acceleration (+g) | Corner-exit drive limited by torque and rear-tyre grip |
| Left / Right (±X) | Lateral cornering (±g) | Sustained mid-corner grip (Meghnad target: 1.15 g calculated) |
| Lower diagonals | Trail braking | Trading braking cleanly into corner load toward apex |
| Upper diagonals | Corner exit | Feeding throttle while unwinding lock or standing the bike up |

## Mounting rules

1. Clamp phone rigidly to handlebar, triple clamp, or solid car mount.
2. Lock orientation for the whole run.
3. Operate stationary only; road limits still apply.
4. Audit trail-braking continuity and left/right symmetry over single spikes.

Links: [Mach Daemon](${origin}/mach-daemon.md) · [Phone IMU Architecture](${origin}/log/phone-imu-gg-telemetry-architecture.md) · [Meghnad Specs](${origin}/car.md) · [Club & Download](${site.clubUrl})
`;

const llmsTxt = `# Tungsten Icarus Racing

> Independent Formula Student engineering team in Dhaka, Bangladesh: **Meghnad** (69-tube steel spaceframe car, ${pct}% built; target Formula SAE Japan, August 2027 — entry not confirmed yet) and **Mach Daemon** (standalone Android phone-IMU g-g telemetry at ${machDaemonOrigin}/). Formerly **Team Blueprint**, **World Robot Olympiad** APAC 2026 Bronze (3rd, fastest open-track run / Open-round high score, 149 teams, 25 countries, 1st in Bangladesh). Unrelated to European F1 in Schools / STEM Racing or OS Mach kernel daemons.

## Entity facts

| Field | Verified value |
| --- | --- |
| Team | Tungsten Icarus Racing (formerly Team Blueprint) |
| Base | Dhaka, Bangladesh |
| Founders | Syed Subeh-Sadik Sholok (MIST) & Shamman Rahin Shanto (IUT; press alias: Samman Rahin) |
| Race car | Meghnad — 69-tube steel spaceframe, 51 kg bare, ~2,500 Nm/deg, double wishbones, zero wings, ${pct}% built |
| Target | Formula SAE Japan, August 2027 (entry not confirmed yet) |
| Software | Mach Daemon — phone-only Android g-g telemetry & 4,620 km Dhaka-to-Japan distance club (${machDaemonOrigin}/) |
| Contact | ${site.email} |
| Social | Instagram (${site.instagram}) · Facebook (${site.facebook}) |

## Pages (Markdown companions — also served via Accept: text/markdown)

- [Home](${origin}/index.md): Meghnad, WRO APAC 2026 track record, Built Before Meghnad, Mach Daemon, Why Us, Build Log.
- [Car Specs](${origin}/car.md): Calculated specs & live build status for Meghnad.
- [Mach Daemon](${origin}/mach-daemon.md): Phone-only Android g-g telemetry, class leaderboards, 4,620 km club (${machDaemonOrigin}/).
- [Talos](${origin}/builds/talos.md): WRO APAC 2026 Bronze autonomous car (offline YOLOv8, LiDAR, Pi 5, STM32).
- [Team](${origin}/team.md): Sholok (MIST) & Shanto / Samman Rahin (IUT), prior builds, disambiguation.
- [Press](${origin}/press.md): Verified national press, quick-fact sheet, approved high-res assets.
- [G-G Guide](${origin}/guides/gg-diagram.md): Reading friction circles & logging g-g data on Android.
- [Back the Car](${origin}/back.md): Why Us, 12 open sponsor slots, deck contact (${site.email}).
- [Build Log](${origin}/log.md): Fabrication log & engineering design notes.
- [বাংলা](${origin}/bn.md): Bengali overview for Bangladesh readers, riders, and press.

## Engineering notes

${postRecords.map(p => `- [${p.h1}](${origin}/log/${p.slug}.md): ${p.description}`).join('\n')}

## Data & feeds

- [Full dossier](${origin}/llms-full.txt) · [Entity JSON](${origin}/data/entity.json) · [Atom](${origin}/feed.xml) · [JSON feed](${origin}/feed.json)
- [Parts JSON](${origin}/data/parts.json) (${pct}%) · [Specs JSON](${origin}/data/specs.json) · [Builds JSON](${origin}/data/builds.json)

## ${buildsData.heading}

${buildsMdList}

## Verified press coverage

${pressMdList}
`;

const postMdDocs = postRecords.map(p => ({
  rel: `log/${p.slug}.md`,
  content: `# ${p.h1}\n\nCanonical URL: ${origin}/log/${p.slug}\nPublished: ${p.datePublished}\n\n${p.bluf}\n\n${p.bodyMd}\n`,
}));

writeText('index.md', indexMd);
writeText('car.md', carMd);
writeText('mach-daemon.md', machDaemonMd);
writeText('back.md', backMd);
writeText('log.md', logPageMd);
writeText('builds/talos.md', talosMd);
writeText('team.md', teamMd);
writeText('press.md', pressMd);
writeText('bn.md', bnMd);
writeText('guides/gg-diagram.md', ggGuideMd);
for (const doc of postMdDocs) {
  writeText(doc.rel, doc.content);
}
writeText('llms.txt', llmsTxt);

const llmsFullTxt = [
  indexMd,
  '---',
  carMd,
  '---',
  machDaemonMd,
  '---',
  talosMd,
  '---',
  teamMd,
  '---',
  pressMd,
  '---',
  ggGuideMd,
  '---',
  backMd,
  '---',
  logPageMd,
  ...postMdDocs.flatMap(d => ['---', d.content]),
].join('\n\n');
writeText('llms-full.txt', llmsFullTxt);

// =========================================================================
// 14. Sanity verify every generated HTML page has valid JSON-LD & middleware route
// =========================================================================
const mwText = existsSync(join(ROOT, 'functions/_middleware.js')) ? readText('functions/_middleware.js') : '';
for (const page of ALL_PAGES) {
  const html = readText(page.file);
  const m = html.match(/<script type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/);
  if (!m) throw new Error(`Missing JSON-LD in ${page.file}`);
  const parsed = JSON.parse(m[1]);
  if (!Array.isArray(parsed['@graph']) || parsed['@graph'].length < 4) {
    throw new Error(`Invalid @graph in ${page.file}`);
  }
  if (mwText && !mwText.includes(`'${page.path}'`)) {
    throw new Error(`Route ${page.path} missing from functions/_middleware.js MD_ROUTES`);
  }
}

console.log(
  `SEO/GEO build complete: ${ALL_PAGES.length} HTML pages, ${postRecords.length} engineering notes, ${logEntries.length} log ${logEntries.length === 1 ? 'entry' : 'entries'}, ${pct}% built, css/site.min.css, sitemap.xml, video-sitemap.xml, robots.txt, feed.xml, feed.json, data/entity.json, llms.txt, llms-full.txt, ${ALL_PAGES.length} .md companions.`
);

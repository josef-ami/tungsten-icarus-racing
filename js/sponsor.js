(() => {
  'use strict';

  // Interactive sponsor panel renderer for Scene 5 & back.html
  // Uses img/pages/garage.webp (1952x1098). Text is strictly local plain text, never sent or stored.
  const widgets = [...document.querySelectorAll('[data-sponsor]')];
  if (!widgets.length) return;

  const CORNERS = {
    tl: [0.313, 0.400],
    tr: [0.687, 0.480],
    br: [0.657, 0.820],
    bl: [0.313, 0.780],
  };

  const MAX_LEN = 24;
  const cleanName = s => String(s || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, MAX_LEN);

  // Persistent reusable offscreen decal canvas (zero per-keystroke canvas allocations)
  const ow = 920;
  const oh = 440;
  const off = document.createElement('canvas');
  off.width = ow;
  off.height = oh;
  const octx = off.getContext('2d');

  // Decode garage photo off the main thread via createImageBitmap so scrolling never stalls
  let photo = null;
  let photoW = 1952;
  let photoH = 1098;
  let photoReady = false;
  let lumCanvas = null;
  let lumData = null;

  const photoSrc = window.matchMedia('(max-width: 760px), (max-aspect-ratio: 4/5)').matches
    ? '/img/pages/garage-phone.webp'
    : '/img/pages/garage.webp';

  const setupLum = (img, w, h) => {
    photo = img;
    photoW = w;
    photoH = h;
    photoReady = true;
  };

  const ensureLumData = () => {
    if (lumData || !photoReady || !photo) return;
    lumCanvas = document.createElement('canvas');
    lumCanvas.width = 244;
    lumCanvas.height = 137;
    const lctx = lumCanvas.getContext('2d', { willReadFrequently: true });
    lctx.drawImage(photo, 0, 0, lumCanvas.width, lumCanvas.height);
    lumData = lctx.getImageData(0, 0, lumCanvas.width, lumCanvas.height).data;
  };

  const readyPromise =
    typeof createImageBitmap === 'function'
      ? fetch(photoSrc)
          .then(r => (r.ok ? r.blob() : Promise.reject(r.status)))
          .then(b => createImageBitmap(b))
          .then(bmp => {
            setupLum(bmp, bmp.width, bmp.height);
            return true;
          })
          .catch(() => false)
      : new Promise(resolve => {
          const im = new Image();
          im.onload = () => {
            setupLum(im, im.naturalWidth, im.naturalHeight);
            resolve(true);
          };
          im.onerror = () => resolve(false);
          im.src = photoSrc;
        });

  const sampleBrightness = (nx, ny) => {
    if (!lumData) return 0.75;
    const x = Math.max(0, Math.min(lumCanvas.width - 1, Math.round(nx * (lumCanvas.width - 1))));
    const y = Math.max(0, Math.min(lumCanvas.height - 1, Math.round(ny * (lumCanvas.height - 1))));
    const idx = (y * lumCanvas.width + x) * 4;
    const l = (0.2126 * lumData[idx] + 0.7152 * lumData[idx + 1] + 0.0722 * lumData[idx + 2]) / 255;
    return Math.max(0.18, Math.min(1.0, (l - 0.05) / 0.34));
  };

  const bilerp = (u, v) => {
    const topX = CORNERS.tl[0] + (CORNERS.tr[0] - CORNERS.tl[0]) * u;
    const topY = CORNERS.tl[1] + (CORNERS.tr[1] - CORNERS.tl[1]) * u;
    const botX = CORNERS.bl[0] + (CORNERS.br[0] - CORNERS.bl[0]) * u;
    const botY = CORNERS.bl[1] + (CORNERS.br[1] - CORNERS.bl[1]) * u;
    return [topX + (botX - topX) * v, topY + (botY - topY) * v];
  };

  const renderCanvas = (canvas, nameText) => {
    if (!photoReady) return;
    ensureLumData();
    const W = photoW;
    const H = photoH;
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
    const ctx = canvas.getContext('2d');
    ctx.drawImage(photo, 0, 0, W, H);

    const displayText = cleanName(nameText);
    const labelText = (displayText || 'YOUR NAME').toUpperCase();

    octx.clearRect(0, 0, ow, oh);
    let fontSize = 132;
    octx.font = `800 ${fontSize}px "Big Shoulders Display", "IBM Plex Sans Condensed", system-ui, sans-serif`;
    const maxW = ow * 0.84;
    const measured = octx.measureText(labelText).width;
    if (measured > maxW) {
      fontSize = Math.max(54, Math.floor(fontSize * (maxW / measured)));
      octx.font = `800 ${fontSize}px "Big Shoulders Display", "IBM Plex Sans Condensed", system-ui, sans-serif`;
    }

    octx.textAlign = 'center';
    octx.textBaseline = 'middle';
    octx.fillStyle = displayText ? '#F2F0EA' : 'rgba(232, 234, 237, 0.48)';
    octx.fillText(labelText, ow * 0.5, oh * 0.46);

    // ALWAYS draw "Preview. Not a sponsor." tightly anchored directly next to the name
    octx.font = '600 26px "IBM Plex Sans Condensed", "IBM Plex Sans", system-ui, sans-serif';
    octx.fillStyle = 'rgba(240, 238, 232, 0.88)';
    octx.fillText('PREVIEW. NOT A SPONSOR.', ow * 0.5, oh * 0.46 + fontSize * 0.62 + 12);

    // 36x5 perspective strip warp modulated by garage light beam (4x faster than 72x10, visually identical)
    const STRIPS = 36;
    const V_BANDS = 5;
    const sw = ow / STRIPS;
    const sh = oh / V_BANDS;
    for (let i = 0; i < STRIPS; i++) {
      const u0 = i / STRIPS;
      const u1 = (i + 1) / STRIPS;
      for (let j = 0; j < V_BANDS; j++) {
        const v0 = j / V_BANDS;
        const v1 = (j + 1) / V_BANDS;
        const [p0x, p0y] = bilerp(u0, v0);
        const [p1x, p1y] = bilerp(u1, v0);
        const [p2x, p2y] = bilerp(u0, v1);

        const x0 = p0x * W, y0 = p0y * H;
        const dxU = (p1x - p0x) * W, dyU = (p1y - p0y) * H;
        const dxV = (p2x - p0x) * W, dyV = (p2y - p0y) * H;

        const bright = sampleBrightness((p0x + p1x) * 0.5, (p0y + p2y) * 0.5);
        ctx.save();
        ctx.globalAlpha = 0.24 + 0.72 * bright;
        ctx.setTransform(dxU / sw, dyU / sw, dxV / sh, dyV / sh, x0, y0);
        ctx.drawImage(off, i * sw, j * sh, sw + 0.8, sh + 0.8, 0, 0, sw + 0.8, sh + 0.8);
        ctx.restore();
      }
    }
  };

  const params = new URLSearchParams(window.location.search);
  const urlName = cleanName(params.get('name') || '');

  widgets.forEach(widget => {
    const canvas = widget.querySelector('.sponsor-canvas');
    const input = widget.querySelector('.sponsor-input');
    const backLink = widget.querySelector('[data-sponsor-link]');
    const saveBtn = widget.querySelector('[data-sponsor-save]');
    const mailLinks = document.querySelectorAll('[data-deck-mail]');
    const liveName = widget.querySelector('[data-sponsor-live]');
    if (!canvas) return;

    if (input && urlName) input.value = urlName;

    let renderRaf = 0;
    const syncLinks = () => {
      const name = cleanName(input ? input.value : urlName);
      if (liveName) liveName.textContent = name || '';
      if (backLink) {
        backLink.href = name ? `/back?name=${encodeURIComponent(name)}` : '/back';
      }
      mailLinks.forEach(a => {
        const base = 'mailto:syedsubehsadiksholok@gmail.com?subject=';
        const subj = name ? `Meghnad deck - ${name}` : 'Meghnad deck';
        a.href = base + encodeURIComponent(subj);
      });
      return name;
    };

    const syncImmediate = () => {
      const name = syncLinks();
      renderCanvas(canvas, name);
    };

    const syncCoalesced = () => {
      const name = syncLinks();
      if (renderRaf) return;
      renderRaf = requestAnimationFrame(() => {
        renderRaf = 0;
        renderCanvas(canvas, cleanName(input ? input.value : name));
      });
    };

    if (input) {
      input.addEventListener('input', syncCoalesced);
    }

    if (saveBtn) {
      saveBtn.addEventListener('click', () => {
        if (!photoReady) return;
        syncImmediate();
        try {
          const url = canvas.toDataURL('image/png');
          const a = document.createElement('a');
          a.href = url;
          a.download = 'meghnad-sponsor-preview.png';
          document.body.appendChild(a);
          a.click();
          a.remove();
        } catch {}
      });
    }

    const mount = () => {
      const paint = () => {
        const run = () => {
          if (document.fonts?.load) {
            Promise.all([
              document.fonts.load('800 64px "Big Shoulders Display"'),
              document.fonts.load('600 26px "IBM Plex Sans Condensed"'),
            ]).catch(() => {}).finally(syncImmediate);
          } else {
            syncImmediate();
          }
        };
        if (window.__SCROLL_HUB__?.whenScrollIdle) {
          window.__SCROLL_HUB__.whenScrollIdle(run, 480);
        } else {
          run();
        }
      };
      readyPromise.then(paint);
    };

    mount();
  });
})();

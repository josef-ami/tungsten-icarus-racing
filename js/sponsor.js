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

  // Pre-load garage photo once and share across widgets
  const photo = new Image();
  let photoReady = false;
  let lumCanvas = null;
  let lumData = null;

  const readyPromise = new Promise(resolve => {
    photo.onload = () => {
      photoReady = true;
      // Prepare luminance lookup canvas so text brightness tracks the diagonal light beam
      lumCanvas = document.createElement('canvas');
      lumCanvas.width = 244; // 1/8 scale for fast sampling
      lumCanvas.height = 137;
      const lctx = lumCanvas.getContext('2d', { willReadFrequently: true });
      lctx.drawImage(photo, 0, 0, lumCanvas.width, lumCanvas.height);
      lumData = lctx.getImageData(0, 0, lumCanvas.width, lumCanvas.height).data;
      resolve(true);
    };
    photo.onerror = () => resolve(false);
    photo.src = window.matchMedia('(max-width: 760px), (max-aspect-ratio: 4/5)').matches
      ? 'img/pages/garage-phone.webp'
      : 'img/pages/garage.webp';
  });

  const sampleBrightness = (nx, ny) => {
    if (!lumData) return 0.75;
    const x = Math.max(0, Math.min(lumCanvas.width - 1, Math.round(nx * (lumCanvas.width - 1))));
    const y = Math.max(0, Math.min(lumCanvas.height - 1, Math.round(ny * (lumCanvas.height - 1))));
    const idx = (y * lumCanvas.width + x) * 4;
    const l = (0.2126 * lumData[idx] + 0.7152 * lumData[idx + 1] + 0.0722 * lumData[idx + 2]) / 255;
    // Map garage dark side panel (~0.07..0.48) to readable yet believable painted light modulation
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
    const W = photo.naturalWidth;
    const H = photo.naturalHeight;
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
    const ctx = canvas.getContext('2d');
    ctx.drawImage(photo, 0, 0, W, H);

    const displayText = cleanName(nameText);
    const labelText = displayText || 'YOUR NAME';

    // Render panel decal onto flat offscreen texture so perspective warp is razor sharp
    const ow = 920;
    const oh = 440;
    const off = document.createElement('canvas');
    off.width = ow;
    off.height = oh;
    const octx = off.getContext('2d');

    // Scale font cleanly to fit long 24-char names inside the panel with margin
    let fontSize = 112;
    octx.font = `600 ${fontSize}px "Chakra Petch", system-ui, sans-serif`;
    const maxW = ow * 0.84;
    let measured = octx.measureText(labelText).width;
    if (measured > maxW) {
      fontSize = Math.max(46, Math.floor(fontSize * (maxW / measured)));
      octx.font = `600 ${fontSize}px "Chakra Petch", system-ui, sans-serif`;
    }

    octx.textAlign = 'center';
    octx.textBaseline = 'middle';
    octx.fillStyle = displayText ? '#F2F0EA' : 'rgba(232, 234, 237, 0.48)';
    octx.fillText(labelText, ow * 0.5, oh * 0.46);

    // ALWAYS draw "Preview. Not a sponsor." tightly anchored directly next to the name
    // so it cannot be cropped out without cutting into the name itself.
    octx.font = '500 28px "Inter", system-ui, sans-serif';
    octx.fillStyle = 'rgba(240, 238, 232, 0.88)';
    octx.fillText('Preview. Not a sponsor.', ow * 0.5, oh * 0.46 + fontSize * 0.72 + 12);

    // Perspective strip warp across the side panel modulated by the garage light band
    const STRIPS = 72;
    const sw = ow / STRIPS;
    for (let i = 0; i < STRIPS; i++) {
      const u0 = i / STRIPS;
      const u1 = (i + 1) / STRIPS;
      const uMid = (u0 + u1) * 0.5;
      const [tlx, tly] = bilerp(u0, 0.0);
      const [trx, try_] = bilerp(u1, 0.0);
      const [blx, bly] = bilerp(u0, 1.0);

      // Modulate opacity along 3 vertical sub-bands per strip so the diagonal light beam cuts right through letters!
      const V_BANDS = 10;
      const sh = oh / V_BANDS;
      for (let j = 0; j < V_BANDS; j++) {
        const v0 = j / V_BANDS;
        const v1 = (j + 1) / V_BANDS;
        const vMid = (v0 + v1) * 0.5;
        const [p0x, p0y] = bilerp(u0, v0);
        const [p1x, p1y] = bilerp(u1, v0);
        const [p2x, p2y] = bilerp(u0, v1);

        const x0 = p0x * W, y0 = p0y * H;
        const dxU = (p1x - p0x) * W, dyU = (p1y - p0y) * H;
        const dxV = (p2x - p0x) * W, dyV = (p2y - p0y) * H;

        const bright = sampleBrightness(u0 * 0 + (p0x + p1x) * 0.5, (p0y + p2y) * 0.5);
        // Subtle warm tint inside the light band, muted cool-dim in shadow
        const alpha = 0.24 + 0.72 * bright;

        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.setTransform(dxU / sw, dyU / sw, dxV / sh, dyV / sh, x0, y0);
        ctx.drawImage(off, i * sw, j * sh, sw + 0.6, sh + 0.6, 0, 0, sw + 0.6, sh + 0.6);
        ctx.restore();
      }
      void tlx; void tly; void trx; void try_; void blx; void bly; void uMid;
    }
  };

  // URL ?name= support (primarily for back.html?name=Company)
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

    const sync = () => {
      const name = cleanName(input ? input.value : urlName);
      if (liveName) liveName.textContent = name || '';
      if (backLink) {
        backLink.href = name ? `back.html?name=${encodeURIComponent(name)}` : 'back.html';
      }
      mailLinks.forEach(a => {
        const base = 'mailto:syedsubehsadiksholok@gmail.com?subject=';
        const subj = name ? `Meghnad deck - ${name}` : 'Meghnad deck';
        a.href = base + encodeURIComponent(subj);
      });
      renderCanvas(canvas, name);
    };

    if (input) {
      input.addEventListener('input', sync);
    }

    if (saveBtn) {
      saveBtn.addEventListener('click', () => {
        if (!photoReady) return;
        sync();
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
      const go = () => {
        if (document.fonts?.load) {
          document.fonts.load('600 64px "Chakra Petch"').catch(() => {}).finally(sync);
        } else {
          sync();
        }
      };
      readyPromise.then(go);
    };

    mount();
  });
})();

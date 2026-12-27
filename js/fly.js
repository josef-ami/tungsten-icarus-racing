(() => {
  'use strict';

  // Scene 6 ("Fly with us"): real NASA Black Marble night lights (80E..146E, 14N..44N)
  // Winged man shadow from window.SHAPES.man flies along great circle Dhaka -> Tokoname.
  // City lights go out beneath him as he passes.
  const canvas = document.querySelector('.fly-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const LON_MIN = 80.0, LON_MAX = 146.0;
  const LAT_MIN = 14.0, LAT_MAX = 44.0;
  const DHAKA = [23.81, 90.41];
  const TOKONAME = [34.88, 136.83];
  const RAD = Math.PI / 180;

  const toVec = ([lat, lon]) => {
    const la = lat * RAD, lo = lon * RAD;
    return [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)];
  };
  const vA = toVec(DHAKA);
  const vB = toVec(TOKONAME);
  const dotAB = Math.max(-1, Math.min(1, vA[0] * vB[0] + vA[1] * vB[1] + vA[2] * vB[2]));
  const omega = Math.acos(dotAB);
  const sinOmega = Math.sin(omega);

  const greatCircle = t => {
    if (sinOmega < 1e-6) return DHAKA;
    const s0 = Math.sin((1 - t) * omega) / sinOmega;
    const s1 = Math.sin(t * omega) / sinOmega;
    const x = s0 * vA[0] + s1 * vB[0];
    const y = s0 * vA[1] + s1 * vB[1];
    const z = s0 * vA[2] + s1 * vB[2];
    const lat = Math.atan2(z, Math.hypot(x, y)) / RAD;
    const lon = Math.atan2(y, x) / RAD;
    return [lat, lon];
  };

  const project = ([lat, lon], w, h) => [
    ((lon - LON_MIN) / (LON_MAX - LON_MIN)) * w,
    ((LAT_MAX - lat) / (LAT_MAX - LAT_MIN)) * h,
  ];

  // Build winged man Path2D from js/shapes.js (no external drawing)
  let manPath = null;
  const buildManPath = () => {
    if (manPath || !window.SHAPES?.man) return;
    const m = window.SHAPES.man;
    const p = new Path2D();
    let left = [];
    for (let i = 0; i < m.length; i += 2) {
      const x = m[i], y = m[i + 1] - 680;
      if (i === 0) p.moveTo(x, y);
      else p.lineTo(x, y);
      left.push([-x, y]);
    }
    for (let i = left.length - 1; i >= 0; i--) p.lineTo(left[i][0], left[i][1]);
    p.closePath();
    manPath = p;
  };

  const earth = new Image();
  let earthReady = false;
  let targetAt = 0; // 0..1 along route
  let buildPct = 0; // 0..1 matching Scene 4
  let animAt = 0;
  let animStart = 0;
  let inView = false;
  let hasFlown = false;
  let rafId = 0;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const drawEasternDawn = (w, h, pct) => {
    // Same subtle first light palette as Scene 4 along the eastern edge (Japan)
    const grad = ctx.createLinearGradient(w, 0, w * 0.72, 0);
    const cold = 0.22 + (1 - pct) * 0.14;
    const warm = Math.min(1, pct * 1.4);
    const r = Math.round(28 + warm * 227);
    const g = Math.round(48 + warm * 126);
    const b = Math.round(84 + warm * 22 - pct * 25);
    grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${Math.min(0.62, cold * 0.45 + warm * 0.50)})`);
    grad.addColorStop(0.35, `rgba(${r}, ${g}, ${b}, ${warm * 0.18 + cold * 0.08})`);
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(w * 0.70, 0, w * 0.30, h);
  };

  const draw = (at, flapPhase) => {
    if (!earthReady) return;
    buildManPath();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.max(1, Math.round((canvas.clientWidth || 1200) * dpr));
    const ch = Math.max(1, Math.round((canvas.clientHeight || 545) * dpr));
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }

    // Fit entire Dhaka -> Tokoname route cleanly on phones (contain width) and cover on wide screens
    const ew = earth.naturalWidth, eh = earth.naturalHeight;
    const isNarrow = cw / ch < 1.75;
    const scale = isNarrow ? Math.min(cw / ew, ch / eh) : Math.max(cw / ew, ch / eh);
    const dw = ew * scale, dh = eh * scale;
    const ox = (cw - dw) * 0.5, oy = (ch - dh) * 0.5;
    ctx.fillStyle = '#05070c';
    ctx.fillRect(0, 0, cw, ch);
    ctx.drawImage(earth, ox, oy, dw, dh);

    const toScreen = ll => {
      const [px, py] = project(ll, dw, dh);
      return [ox + px, oy + py];
    };

    // Eastern-edge first light synced with Scene 4 build percentage
    drawEasternDawn(cw, ch, buildPct);

    // Subtle great-circle flight line from Dhaka to Tokoname
    ctx.save();
    ctx.beginPath();
    for (let i = 0; i <= 64; i++) {
      const [sx, sy] = toScreen(greatCircle(i / 64));
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.strokeStyle = 'rgba(232, 234, 237, 0.24)';
    ctx.lineWidth = Math.max(1.2, 1.4 * dpr);
    ctx.setLineDash([4 * dpr, 6 * dpr]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Active travelled portion
    if (at > 0.002) {
      ctx.beginPath();
      for (let i = 0; i <= 48; i++) {
        const [sx, sy] = toScreen(greatCircle((i / 48) * at));
        if (i === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      }
      ctx.strokeStyle = 'rgba(232, 234, 237, 0.65)';
      ctx.lineWidth = Math.max(1.5, 1.8 * dpr);
      ctx.stroke();
    }
    ctx.restore();

    // City markers: Dhaka & Tokoname
    const [dx, dy] = toScreen(DHAKA);
    const [tx, ty] = toScreen(TOKONAME);
    ctx.fillStyle = '#E8EAED';
    ctx.beginPath(); ctx.arc(dx, dy, 3.2 * dpr, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(tx, ty, 3.2 * dpr, 0, Math.PI * 2); ctx.fill();

    // Shadow of the winged man — extinguishes city lights beneath him!
    if (manPath) {
      const curLL = greatCircle(at);
      const nextLL = greatCircle(Math.min(1, at + 0.01));
      const [mx, my] = toScreen(curLL);
      const [nx, ny] = toScreen(nextLL);
      // Orient shadow flying eastward along heading
      const heading = Math.atan2(ny - my, nx - mx) + Math.PI * 0.5;
      const manScale = (Math.min(cw, ch) / 560) * 0.072;
      const wingSpread = 1.0 + Math.sin(flapPhase) * 0.14;

      ctx.save();
      ctx.translate(mx, my);
      ctx.rotate(heading);
      ctx.scale(manScale * wingSpread, manScale);

      // Soft dark umbra extinguishing the lights beneath the shadow
      ctx.save();
      ctx.fillStyle = 'rgba(4, 6, 10, 0.90)';
      ctx.shadowColor = 'rgba(4, 6, 10, 0.85)';
      ctx.shadowBlur = 22 * dpr;
      ctx.fill(manPath);
      ctx.restore();

      // Subtle silver rim only on wings edge so he reads even over ocean darkness
      ctx.strokeStyle = 'rgba(205, 215, 232, 0.36)';
      ctx.lineWidth = 22;
      ctx.stroke(manPath);
      ctx.restore();
    }

    // Crisp city labels with dark outline stroke so text reads cleanly over bright lights
    ctx.font = `500 ${Math.round(Math.max(11, 13 * (cw / 1200)) * dpr / dpr)}px "Inter", system-ui, sans-serif`;
    const fs = Math.round(Math.max(12, Math.min(18, cw * 0.013)));
    ctx.font = `600 ${fs}px "Inter", system-ui, sans-serif`;
    ctx.lineWidth = Math.max(3, fs * 0.28);
    ctx.strokeStyle = 'rgba(5, 7, 12, 0.92)';
    ctx.fillStyle = '#E8EAED';
    ctx.lineJoin = 'round';
    ctx.textAlign = 'right';
    ctx.strokeText('Dhaka', dx - 10 * dpr, dy + fs * 0.36);
    ctx.fillText('Dhaka', dx - 10 * dpr, dy + fs * 0.36);
    ctx.textAlign = 'left';
    const txOff = tx + 10 * dpr > cw - 82 * dpr ? -10 * dpr : 10 * dpr;
    ctx.textAlign = txOff < 0 ? 'right' : 'left';
    ctx.strokeText('Tokoname', tx + txOff, ty + fs * 1.15);
    ctx.fillText('Tokoname', tx + txOff, ty + fs * 1.15);
  };

  const tick = now => {
    rafId = 0;
    if (!inView || !earthReady) return;
    if (!animStart) animStart = now;
    const elapsed = (now - animStart) / 1000;
    if (!reducedMotion && targetAt > 0.001 && !hasFlown) {
      const p = Math.min(1, elapsed / 2.6);
      const ease = 1 - Math.pow(1 - p, 3);
      animAt = targetAt * ease;
      if (p >= 1) hasFlown = true;
    } else {
      animAt = targetAt;
    }
    draw(animAt, elapsed * 1.15);
    if (!reducedMotion) rafId = requestAnimationFrame(tick);
  };

  const wake = () => {
    if (!earthReady) return;
    if (reducedMotion) draw(targetAt, 0);
    else if (!rafId && inView) rafId = requestAnimationFrame(tick);
  };

  window.addEventListener('resize', () => draw(animAt, 0));

  earth.onload = () => {
    earthReady = true;
    draw(targetAt, 0);
    wake();
  };
  earth.src = 'img/earth-night.webp';

  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(entries => {
      inView = entries.some(e => e.isIntersecting);
      if (inView) wake();
    }, { threshold: 0.08 });
    io.observe(canvas);
  } else {
    inView = true;
  }

  window.__FLY_MAP__ = {
    setProgress(at) {
      targetAt = Math.max(0, Math.min(1, at));
      if (reducedMotion || !hasFlown) animAt = hasFlown ? targetAt : 0;
      else animAt = targetAt;
      draw(reducedMotion ? targetAt : animAt, 0);
      wake();
    },
    setBuildPct(pct) {
      buildPct = Math.max(0, Math.min(1, pct));
      draw(animAt, 0);
    },
  };
})();

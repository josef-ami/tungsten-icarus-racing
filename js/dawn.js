(() => {
  'use strict';

  /**
   * Scene 4 ("First light") live WebGL compositor.
   * Composites Blender layers (night, matte, dawn, metal, parts-mask, 2x tubes ID map)
   * with a linear-light procedural sunrise sky driven by the real build percentage.
   *
   * Public API: window.createDawnScene(canvas, opts)
   *   opts: { basePath, state: { pct, frameDone, susp, steer, seat, wheels }, onReady, onError }
   */
  window.createDawnScene = function createDawnScene(canvas, opts = {}) {
    const basePath = (opts.basePath || 'img/dawn/wide').replace(/\/$/, '');
    const initState = Object.assign(
      { pct: 0, frameDone: 0, susp: 0, steer: 0, seat: 0, wheels: 0 },
      opts.state || {}
    );

    const drawCounts = (window.__DRAW_COUNTS__ = window.__DRAW_COUNTS__ || {});
    const counterKey = opts.counterKey || (opts.skyOnly ? 'horizon' : 'dawn');
    drawCounts[counterKey] = drawCounts[counterKey] || 0;

    let gl = null;
    try {
      gl =
        canvas.getContext('webgl', { alpha: false, antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: false }) ||
        canvas.getContext('experimental-webgl', { alpha: false, antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: false });
    } catch {
      gl = null;
    }
    if (!gl) {
      opts.onError?.('no-webgl');
      return null;
    }

    const VS = `
      attribute vec2 aPos;
      varying vec2 vUv;
      uniform float uCanvasAspect;
      uniform float uTexAspect;
      void main() {
        vec2 uv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
        // Wide screens: cover cleanly. Tall phones: fit width so outer tyres never clip,
        // letting the procedural sky extend seamlessly upward and asphalt downward!
        if (uCanvasAspect > uTexAspect) {
          float scale = uTexAspect / uCanvasAspect;
          uv.y = (uv.y - 0.5) * scale + 0.5;
        } else if (uTexAspect < 1.1) {
          // Tall portrait asset: fit 100% width with clean sky headroom above
          float scale = uTexAspect / uCanvasAspect;
          uv.y = (uv.y - 0.56) * scale + 0.56;
        } else {
          float scale = uCanvasAspect / uTexAspect;
          uv.x = (uv.x - 0.5) * scale + 0.5;
        }
        vUv = uv;
        gl_Position = vec4(aPos, 0.0, 1.0);
      }
    `;

    const FS = `
      precision highp float;
      varying vec2 vUv;

      uniform sampler2D uNight;
      uniform sampler2D uMatte;
      uniform sampler2D uDawn;
      uniform sampler2D uMetal;
      uniform sampler2D uParts;
      uniform sampler2D uTubes;

      uniform float uPct;
      uniform float uFrameDone;
      uniform float uSusp;
      uniform float uSteer;
      uniform float uSeat;
      uniform float uWheels;

      uniform float uHorizonY;
      uniform float uDawnScale;
      uniform float uSunX;
      uniform float uTexAspect;
      uniform float uCanvasAspect;
      uniform vec2 uTexRes;
      uniform int uSkyOnly;
      uniform float uClubAt;

      vec3 srgbToLin(vec3 c) {
        vec3 lo = c / 12.92;
        vec3 hi = pow(max((c + 0.055) / 1.055, vec3(0.0)), vec3(2.4));
        return mix(lo, hi, step(vec3(0.04045), c));
      }

      vec3 linToSrgb(vec3 c) {
        c = max(c, vec3(0.0));
        vec3 lo = c * 12.92;
        vec3 hi = 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055;
        return clamp(mix(lo, hi, step(vec3(0.0031308), c)), 0.0, 1.0);
      }

      float hash(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }

      float tubeLit(vec2 uv) {
        float id = floor(texture2D(uTubes, clamp(uv, 0.0, 1.0)).r * 255.0 + 0.5);
        float isTube = step(0.5, id) * step(id, uFrameDone + 0.5);
        float isRest = step(69.5, id) * step(id, 70.5) * step(68.5, uFrameDone);
        return max(isTube, isRest);
      }

      vec3 computeSky(vec2 uv, float p) {
        // Vertical distance above horizon: 0 at horizon, 1 at top edge
        float h = clamp((uHorizonY - uv.y) / max(0.08, uHorizonY), 0.0, 1.6);
        // Subtle falloff below horizon if skyOnly extends downward
        float below = clamp((uv.y - uHorizonY) / max(0.08, 1.0 - uHorizonY), 0.0, 1.0);
        float dSun = length(vec2((uv.x - uSunX) * uTexAspect, (uv.y - uHorizonY)));

        // Base night sky (0%): deep blue-black overhead, crisp cold silver-blue horizon line
        vec3 zenith0 = vec3(0.0020, 0.0034, 0.0072);
        vec3 mid0    = vec3(0.0068, 0.0110, 0.0220);
        vec3 sky0 = mix(mid0, zenith0, smoothstep(0.0, 0.85, h));
        float coldLine = exp(-h * 20.0);
        float coldCore = exp(-h * 92.0);
        sky0 += coldLine * vec3(0.068, 0.114, 0.188);
        sky0 += coldCore * vec3(0.145, 0.220, 0.330);
        // Atmospheric cold scattering right behind the car so silhouette pops at 50% phone brightness
        sky0 += exp(-dSun * 1.95) * exp(-h * 11.0) * vec3(0.038, 0.062, 0.105);

        // 17%: first band of cold-to-copper dawn colour
        float w17 = smoothstep(0.0, 0.22, p);
        vec3 zenith17 = vec3(0.0032, 0.0058, 0.014);
        vec3 band17   = vec3(0.26, 0.108, 0.048);
        vec3 sky17 = mix(vec3(0.018, 0.028, 0.052), zenith17, smoothstep(0.04, 0.85, h));
        sky17 += exp(-h * 12.0) * band17 * (0.65 + 0.55 * exp(-dSun * 1.8));
        sky17 += exp(-h * 52.0) * vec3(0.36, 0.18, 0.08) * (0.5 + 0.6 * exp(-dSun * 2.4));

        // 50%: clear twilight amber rising, cobalt upper sky
        float w50 = smoothstep(0.18, 0.55, p);
        vec3 zenith50 = vec3(0.010, 0.023, 0.056);
        vec3 mid50    = vec3(0.066, 0.055, 0.088);
        vec3 sky50 = mix(mid50, zenith50, smoothstep(0.05, 0.88, h));
        sky50 += exp(-h * 6.8) * vec3(0.68, 0.25, 0.068) * (0.72 + 0.48 * exp(-dSun * 1.55));
        sky50 += exp(-h * 26.0) * vec3(1.05, 0.46, 0.13) * (0.55 + 0.65 * exp(-dSun * 2.2));

        // 83%: almost morning — tall apricot-gold sky, rich steel blue zenith
        float w83 = smoothstep(0.50, 0.86, p);
        vec3 zenith83 = vec3(0.026, 0.062, 0.145);
        vec3 mid83    = vec3(0.19, 0.15, 0.17);
        vec3 sky83 = mix(mid83, zenith83, smoothstep(0.08, 0.88, h));
        sky83 += exp(-h * 4.4) * vec3(0.98, 0.46, 0.16) * (0.78 + 0.42 * exp(-dSun * 1.4));
        sky83 += exp(-h * 18.0) * vec3(1.30, 0.70, 0.28) * (0.60 + 0.55 * exp(-dSun * 2.2));
        sky83 += exp(-dSun * dSun * 26.0) * vec3(0.82, 0.45, 0.16);

        // 100%: the sun is up! Rich morning gold horizon, deep cerulean zenith for crisp text contrast
        float w100 = smoothstep(0.82, 1.0, p);
        vec3 zenith100 = vec3(0.055, 0.135, 0.305);
        vec3 mid100    = vec3(0.32, 0.30, 0.31);
        vec3 sky100 = mix(mid100, zenith100, smoothstep(0.10, 0.88, h));
        sky100 += exp(-h * 3.8) * vec3(1.22, 0.68, 0.29) * (0.75 + 0.40 * exp(-dSun * 1.3));
        sky100 += exp(-dSun * dSun * 15.0) * vec3(1.60, 1.00, 0.45);
        float disc = smoothstep(0.072, 0.042, length(vec2((uv.x - uSunX) * uTexAspect, (uv.y - (uHorizonY - 0.036)))));
        sky100 += disc * vec3(5.0, 3.6, 2.0);

        vec3 sky = mix(sky0, sky17, w17);
        sky = mix(sky, sky50, w50);
        sky = mix(sky, sky83, w83);
        sky = mix(sky, sky100, w100);

        if (uSkyOnly == 1 && uv.y > uHorizonY) {
          sky *= exp(-below * 18.0);
          // Subtle echo of distant ember lights on the dark ground, synced to club distance
          int count = 1 + int(floor(clamp(uClubAt, 0.0, 1.0) * 11.0 + 0.001));
          for (int i = 0; i < 12; i++) {
            if (i >= count) break;
            float fi = float(i);
            float lx = (i == 0) ? 0.50 : fract(sin(fi * 91.3 + 4.2) * 43758.5453) * 0.78 + 0.11;
            float ly = uHorizonY + ((i == 0) ? 0.055 : (0.032 + fract(sin(fi * 47.7 + 1.9) * 12345.6789) * 0.105));
            vec2 dp = vec2((uv.x - lx) * uTexAspect, uv.y - ly);
            float d2 = dot(dp, dp);
            float core = exp(-d2 * 52000.0);
            float halo = exp(-d2 * 2600.0);
            sky += vec3(1.00, 0.78, 0.50) * core * 0.72 + vec3(0.95, 0.52, 0.22) * halo * 0.085;
          }
        }
        return sky;
      }

      // Soft Filmic shoulder keeping shadows clean and sunlight creamy
      vec3 toneMap(vec3 c) {
        c = max(c, vec3(0.0));
        // Gentle roll-off above 0.72 linear so 0% stays rich and 100% sun doesn't clip harsh
        vec3 knee = (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14);
        return mix(c * 1.02, knee, smoothstep(0.45, 1.35, max(c.r, max(c.g, c.b))));
      }

      void main() {
        vec3 skyCol = computeSky(vUv, uPct);
        vec3 outLin = skyCol;

        if (uSkyOnly == 0) {
          vec2 cuv = clamp(vUv, 0.0, 1.0);
          vec3 matte = texture2D(uMatte, cuv).rgb;
          float carMask = matte.r;
          float fgMask = matte.g;
          float wheelsMask = matte.b;
          // Above top edge of layer is pure sky; below bottom edge is dark foreground asphalt
          if (vUv.y < 0.0) {
            carMask = 0.0;
            fgMask = 0.0;
            wheelsMask = 0.0;
          } else if (vUv.y > 1.0) {
            carMask = 0.0;
            fgMask = 1.0;
          }

          vec3 parts = texture2D(uParts, cuv).rgb;
          float suspMask = parts.r;
          float steerMask = parts.g;
          float seatMask = parts.b;

          // 4x SSAA nearest-neighbor lookup on 2x resolution tubes ID map (zero ID bleed)
          vec2 off = 0.25 / uTexRes;
          float frameLit = 0.25 * (
            tubeLit(cuv + vec2(-off.x, -off.y)) +
            tubeLit(cuv + vec2( off.x, -off.y)) +
            tubeLit(cuv + vec2(-off.x,  off.y)) +
            tubeLit(cuv + vec2( off.x,  off.y))
          );

          float built = clamp(
            frameLit +
            suspMask * uSusp +
            steerMask * uSteer +
            seatMask * uSeat +
            wheelsMask * uWheels,
            0.0, 1.0
          );

          vec3 nightLin = srgbToLin(texture2D(uNight, cuv).rgb);
          vec3 dawnLin  = srgbToLin(texture2D(uDawn, cuv).rgb) * uDawnScale;
          vec3 metalLin = srgbToLin(texture2D(uMetal, cuv).rgb);

          // Horizon dawn illumination grows cleanly from 0 -> 100%
          float dawnAmt = mix(0.0, 0.26, smoothstep(0.05, 0.45, uPct))
                        + mix(0.0, 0.52, smoothstep(0.40, 0.90, uPct))
                        + mix(0.0, 0.38, smoothstep(0.85, 1.00, uPct));
          // Ground catches dawn light slightly earlier so tarmac connects smoothly to horizon
          vec3 groundCol = nightLin * (0.98 + 1.25 * uPct) + dawnLin * (dawnAmt * 0.56);

          // Atmospheric distance haze blending far tarmac seamlessly into the horizon sky (kills black band!)
          float distBelow = max(0.0, vUv.y - uHorizonY);
          float horizMist = exp(-distBelow * 24.0) * smoothstep(0.0, 0.008, distBelow + 0.004);
          vec3 horizSky = computeSky(vec2(vUv.x, uHorizonY - 0.002), uPct);
          groundCol = mix(groundCol, horizSky * (0.42 + 0.24 * uPct), clamp(horizMist * 0.88, 0.0, 0.90));

          // Seamless bottom blend on portrait phones: avoid clamped vertical stripes below layer bottom
          if (uTexAspect < 1.1) {
            vec3 fadeTarget = mix(vec3(0.006, 0.008, 0.011), vec3(0.045, 0.036, 0.028), uPct);
            float seamFade = smoothstep(0.84, 0.995, vUv.y);
            groundCol = mix(groundCol, fadeTarget, seamFade);
          }

          // Unbuilt car: dark honest silhouette at 0%, subtle edge clarity for dim phones
          vec3 unbuiltCol = nightLin * (1.18 + 0.34 * uPct) + dawnLin * (dawnAmt * 0.36);

          // Built parts: real lit steel & gold dampers under workshop/morning light
          vec3 builtCol = metalLin * (1.12 + 0.36 * uPct) + dawnLin * (dawnAmt * 0.24);

          vec3 carCol = mix(unbuiltCol, builtCol, built);
          vec3 fgCol = mix(groundCol, carCol, carMask);

          outLin = mix(skyCol, fgCol, fgMask);
        }

        vec3 mapped = toneMap(outLin);
        vec3 srgb = linToSrgb(mapped);

        // Triangular-PDF fine noise dithering to eliminate dark-sky 8-bit banding
        float n = (hash(gl_FragCoord.xy) + hash(gl_FragCoord.xy + vec2(17.13, 43.71)) - 1.0) / 255.0;
        srgb = clamp(srgb + n * 1.15, 0.0, 1.0);

        gl_FragColor = vec4(srgb, 1.0);
      }
    `;

    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        console.error('Dawn shader error:', gl.getShaderInfoLog(sh));
        return null;
      }
      return sh;
    };
    const vs = compile(gl.VERTEX_SHADER, VS);
    const fs = compile(gl.FRAGMENT_SHADER, FS);
    if (!vs || !fs) {
      opts.onError?.('shader-failed');
      return null;
    }
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      opts.onError?.('link-failed');
      return null;
    }
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    const U = name => gl.getUniformLocation(prog, name);
    const loc = {
      night: U('uNight'), matte: U('uMatte'), dawn: U('uDawn'),
      metal: U('uMetal'), parts: U('uParts'), tubes: U('uTubes'),
      pct: U('uPct'), frameDone: U('uFrameDone'),
      susp: U('uSusp'), steer: U('uSteer'), seat: U('uSeat'), wheels: U('uWheels'),
      horizonY: U('uHorizonY'), dawnScale: U('uDawnScale'),
      sunX: U('uSunX'), texAspect: U('uTexAspect'), canvasAspect: U('uCanvasAspect'),
      texRes: U('uTexRes'), skyOnly: U('uSkyOnly'), clubAt: U('uClubAt'),
    };

    const makeTex = (unit, img, nearest) => {
      const t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const filt = nearest ? gl.NEAREST : gl.LINEAR;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filt);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filt);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      return t;
    };

    // Decode off the main thread via createImageBitmap when available (falls back cleanly to Image)
    const loadImg = src =>
      typeof createImageBitmap === 'function'
        ? fetch(src)
            .then(r => (r.ok ? r.blob() : Promise.reject(r.status)))
            .then(b => createImageBitmap(b))
        : new Promise((res, rej) => {
            const im = new Image();
            im.onload = () => res(im);
            im.onerror = () => rej(new Error('Failed: ' + src));
            im.src = src;
          });

    let curState = { clubAt: 0, ...initState };
    let meta = { width: 1440, height: 900, horizonY: 0.56, dawnScale: 1.0 };
    let ready = false;
    let onScreen = true;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const cw = Math.max(1, Math.round((canvas.clientWidth || meta.width) * dpr));
      const ch = Math.max(1, Math.round((canvas.clientHeight || meta.height) * dpr));
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
    };

    const render = force => {
      if (!ready || document.hidden || (!onScreen && !force)) return;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform1f(loc.pct, curState.pct);
      gl.uniform1f(loc.frameDone, curState.frameDone);
      gl.uniform1f(loc.susp, curState.susp ? 1 : 0);
      gl.uniform1f(loc.steer, curState.steer ? 1 : 0);
      gl.uniform1f(loc.seat, curState.seat ? 1 : 0);
      gl.uniform1f(loc.wheels, curState.wheels ? 1 : 0);
      gl.uniform1f(loc.horizonY, meta.horizonY);
      gl.uniform1f(loc.dawnScale, meta.dawnScale);
      gl.uniform1f(loc.sunX, opts.sunX ?? (meta.width > meta.height ? 0.61 : 0.53));
      gl.uniform1f(loc.texAspect, meta.width / meta.height);
      gl.uniform1f(loc.canvasAspect, canvas.width / canvas.height);
      gl.uniform2f(loc.texRes, meta.width, meta.height);
      gl.uniform1i(loc.skyOnly, opts.skyOnly ? 1 : 0);
      gl.uniform1f(loc.clubAt, curState.clubAt || 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      drawCounts[counterKey]++;
    };

    const files = opts.skyOnly
      ? [fetch(`${basePath}/meta.json`).then(r => r.json())]
      : [
          fetch(`${basePath}/meta.json`).then(r => r.json()),
          loadImg(`${basePath}/night.webp`),
          loadImg(`${basePath}/matte.webp`),
          loadImg(`${basePath}/dawn.webp`),
          loadImg(`${basePath}/metal.webp`),
          loadImg(`${basePath}/parts-mask.webp`),
          loadImg(`${basePath}/tubes.png`),
        ];

    // Upload ONE decoded texture per requestAnimationFrame to eliminate main-thread stalls
    const uploadSequential = async res => {
      meta = res[0];
      if (!opts.skyOnly) {
        const specs = [
          [0, res[1], false, loc.night],
          [1, res[2], false, loc.matte],
          [2, res[3], false, loc.dawn],
          [3, res[4], false, loc.metal],
          [4, res[5], false, loc.parts],
          [5, res[6], true, loc.tubes],
        ];
        for (const [unit, img, nearest, uLoc] of specs) {
          await new Promise(r => requestAnimationFrame(r));
          makeTex(unit, img, nearest);
          gl.uniform1i(uLoc, unit);
          if (typeof img.close === 'function') {
            try { img.close(); } catch {}
          }
        }
      }
      resize();
      ready = true;
      render(true);
      opts.onReady?.(meta);
    };

    Promise.all(files)
      .then(uploadSequential)
      .catch(err => {
        console.error(err);
        opts.onError?.(err.message);
      });

    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver(
        entries => {
          onScreen = entries.some(e => e.isIntersecting);
          if (onScreen && ready) render(true);
        },
        { rootMargin: '10% 0px' }
      );
      io.observe(canvas);
    }

    window.addEventListener('resize', () => {
      if (!ready) return;
      resize();
      render(true);
    });

    return {
      setState(next) {
        Object.assign(curState, next);
        render(true);
      },
      getState() {
        return { ...curState };
      },
      getMeta() {
        return meta;
      },
      render: () => render(true),
    };
  };
})();

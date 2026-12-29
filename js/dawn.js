(() => {
  'use strict';

  /**
   * Scene 4 ("First light") live WebGL compositor.
   * Composites Blender layers (night, matte, dawn, metal, parts-mask, 2x tubes ID map)
   * with a linear-light procedural sunrise sky driven by the real build percentage.
   *
   * Performance optimization:
   *   At 0% built, dawn/metal/parts/tubes all have weight 0 in the shader. We bind 1x1 black
   *   placeholders and upload ONLY night + matte (2 small WebPs) so scrolling from #car into
   *   Scene 4 never stalls on a 20MB 2880x1800 GPU upload. The instant build progress > 0,
   *   all 4 extra layers load off-thread and upload smoothly one per slice.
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
      precision mediump float;
      attribute vec2 aPos;
      varying vec2 vUv;
      uniform float uCanvasAspect;
      uniform float uTexAspect;
      void main() {
        vec2 uv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
        if (uCanvasAspect > uTexAspect) {
          float scale = uTexAspect / uCanvasAspect;
          uv.y = (uv.y - 0.5) * scale + 0.5;
        } else if (uTexAspect < 1.1) {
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
      precision mediump float;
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
        return pow(max(c, vec3(0.0)), vec3(2.2));
      }

      vec3 linToSrgb(vec3 c) {
        return clamp(pow(max(c, vec3(0.0)), vec3(1.0 / 2.2)), 0.0, 1.0);
      }

      float hash(highp vec2 p) {
        highp vec3 p3 = fract(vec3(p.xyx) * 0.1031);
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
        float h = clamp((uHorizonY - uv.y) / max(0.08, uHorizonY), 0.0, 1.6);
        float dSun = length(vec2((uv.x - uSunX) * uTexAspect, (uv.y - uHorizonY)));

        vec3 sky = mix(vec3(0.0068, 0.0110, 0.0220), vec3(0.0020, 0.0034, 0.0072), smoothstep(0.0, 0.85, h));
        sky += exp(-h * 20.0) * vec3(0.068, 0.114, 0.188);
        sky += exp(-h * 92.0) * vec3(0.145, 0.220, 0.330);
        sky += exp(-dSun * 1.95) * exp(-h * 11.0) * vec3(0.038, 0.062, 0.105);

        if (p > 0.001) {
          vec3 sky17 = mix(vec3(0.018, 0.028, 0.052), vec3(0.0032, 0.0058, 0.014), smoothstep(0.04, 0.85, h));
          sky17 += exp(-h * 12.0) * vec3(0.26, 0.108, 0.048) * (0.65 + 0.55 * exp(-dSun * 1.8));
          sky17 += exp(-h * 52.0) * vec3(0.36, 0.18, 0.08) * (0.5 + 0.6 * exp(-dSun * 2.4));
          sky = mix(sky, sky17, smoothstep(0.0, 0.22, p));
        }
        if (p > 0.18) {
          vec3 sky50 = mix(vec3(0.066, 0.055, 0.088), vec3(0.010, 0.023, 0.056), smoothstep(0.05, 0.88, h));
          sky50 += exp(-h * 6.8) * vec3(0.68, 0.25, 0.068) * (0.72 + 0.48 * exp(-dSun * 1.55));
          sky50 += exp(-h * 26.0) * vec3(1.05, 0.46, 0.13) * (0.55 + 0.65 * exp(-dSun * 2.2));
          sky = mix(sky, sky50, smoothstep(0.18, 0.55, p));
        }
        if (p > 0.50) {
          vec3 sky83 = mix(vec3(0.19, 0.15, 0.17), vec3(0.026, 0.062, 0.145), smoothstep(0.08, 0.88, h));
          sky83 += exp(-h * 4.4) * vec3(0.98, 0.46, 0.16) * (0.78 + 0.42 * exp(-dSun * 1.4));
          sky83 += exp(-h * 18.0) * vec3(1.30, 0.70, 0.28) * (0.60 + 0.55 * exp(-dSun * 2.2));
          sky83 += exp(-dSun * dSun * 26.0) * vec3(0.82, 0.45, 0.16);
          sky = mix(sky, sky83, smoothstep(0.50, 0.86, p));
        }
        if (p > 0.82) {
          vec3 sky100 = mix(vec3(0.32, 0.30, 0.31), vec3(0.055, 0.135, 0.305), smoothstep(0.10, 0.88, h));
          sky100 += exp(-h * 3.8) * vec3(1.22, 0.68, 0.29) * (0.75 + 0.40 * exp(-dSun * 1.3));
          sky100 += exp(-dSun * dSun * 15.0) * vec3(1.60, 1.00, 0.45);
          float disc = smoothstep(0.072, 0.042, length(vec2((uv.x - uSunX) * uTexAspect, (uv.y - (uHorizonY - 0.036)))));
          sky100 += disc * vec3(5.0, 3.6, 2.0);
          sky = mix(sky, sky100, smoothstep(0.82, 1.0, p));
        }
        return sky;
      }

      vec3 toneMap(vec3 c) {
        c = max(c, vec3(0.0));
        vec3 knee = (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14);
        return mix(c * 1.02, knee, smoothstep(0.45, 1.35, max(c.r, max(c.g, c.b))));
      }

      void main() {
        vec2 cuv = clamp(vUv, 0.0, 1.0);
        vec3 matte = texture2D(uMatte, cuv).rgb;
        float carMask = matte.r;
        float fgMask = matte.g;
        float wheelsMask = matte.b;
        if (vUv.y < 0.0) {
          carMask = 0.0;
          fgMask = 0.0;
          wheelsMask = 0.0;
        } else if (vUv.y > 1.0) {
          carMask = 0.0;
          fgMask = 1.0;
        }

        vec3 outLin;
        if (fgMask < 0.004) {
          outLin = computeSky(vUv, uPct);
        } else {
          vec3 nightLin = srgbToLin(texture2D(uNight, cuv).rgb);
          vec3 dawnLin = vec3(0.0);
          float dawnAmt = 0.0;
          if (uPct > 0.001) {
            dawnLin = srgbToLin(texture2D(uDawn, cuv).rgb) * uDawnScale;
            dawnAmt = mix(0.0, 0.26, smoothstep(0.05, 0.45, uPct))
                    + mix(0.0, 0.52, smoothstep(0.40, 0.90, uPct))
                    + mix(0.0, 0.38, smoothstep(0.85, 1.00, uPct));
          }

          vec3 groundCol = nightLin * (0.98 + 1.25 * uPct) + dawnLin * (dawnAmt * 0.56);
          float distBelow = max(0.0, vUv.y - uHorizonY);
          if (distBelow < 0.25) {
            float horizMist = exp(-distBelow * 24.0) * smoothstep(0.0, 0.008, distBelow + 0.004);
            vec3 horizSky = computeSky(vec2(vUv.x, uHorizonY - 0.002), uPct);
            groundCol = mix(groundCol, horizSky * (0.42 + 0.24 * uPct), clamp(horizMist * 0.88, 0.0, 0.90));
          }

          if (uTexAspect < 1.1) {
            vec3 fadeTarget = mix(vec3(0.006, 0.008, 0.011), vec3(0.045, 0.036, 0.028), uPct);
            groundCol = mix(groundCol, fadeTarget, smoothstep(0.84, 0.995, vUv.y));
          }

          vec3 unbuiltCol = nightLin * (1.18 + 0.34 * uPct) + dawnLin * (dawnAmt * 0.36);
          vec3 carCol = unbuiltCol;

          if (carMask > 0.004 && (uFrameDone > 0.5 || uSusp > 0.5 || uSteer > 0.5 || uSeat > 0.5 || uWheels > 0.5)) {
            vec3 parts = texture2D(uParts, cuv).rgb;
            float frameLit = 0.0;
            if (uFrameDone > 0.5) {
              vec2 off = 0.25 / uTexRes;
              frameLit = 0.25 * (
                tubeLit(cuv + vec2(-off.x, -off.y)) +
                tubeLit(cuv + vec2( off.x, -off.y)) +
                tubeLit(cuv + vec2(-off.x,  off.y)) +
                tubeLit(cuv + vec2( off.x,  off.y))
              );
            }
            float built = clamp(
              frameLit + parts.r * uSusp + parts.g * uSteer + parts.b * uSeat + wheelsMask * uWheels,
              0.0, 1.0
            );
            if (built > 0.004) {
              vec3 metalLin = srgbToLin(texture2D(uMetal, cuv).rgb);
              vec3 builtCol = metalLin * (1.12 + 0.36 * uPct) + dawnLin * (dawnAmt * 0.24);
              carCol = mix(unbuiltCol, builtCol, built);
            }
          }

          vec3 fgCol = mix(groundCol, carCol, carMask);
          if (fgMask > 0.996) {
            outLin = fgCol;
          } else {
            outLin = mix(computeSky(vUv, uPct), fgCol, fgMask);
          }
        }

        vec3 srgb = linToSrgb(toneMap(outLin));
        float n = (hash(gl_FragCoord.xy) + hash(gl_FragCoord.xy + vec2(17.13, 43.71)) - 1.0) / 255.0;
        gl_FragColor = vec4(clamp(srgb + n * 1.15, 0.0, 1.0), 1.0);
      }
    `;

    const FS_SKY = `
      precision mediump float;
      varying vec2 vUv;
      uniform float uPct;
      uniform float uHorizonY;
      uniform float uSunX;
      uniform float uTexAspect;
      uniform float uClubAt;

      float hash(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }

      vec3 computeSky(vec2 uv, float p) {
        float h = clamp((uHorizonY - uv.y) / max(0.08, uHorizonY), 0.0, 1.6);
        float below = clamp((uv.y - uHorizonY) / max(0.08, 1.0 - uHorizonY), 0.0, 1.0);
        float dSun = length(vec2((uv.x - uSunX) * uTexAspect, (uv.y - uHorizonY)));

        vec3 sky0 = mix(vec3(0.0068, 0.0110, 0.0220), vec3(0.0020, 0.0034, 0.0072), smoothstep(0.0, 0.85, h));
        sky0 += exp(-h * 20.0) * vec3(0.068, 0.114, 0.188) + exp(-h * 92.0) * vec3(0.145, 0.220, 0.330);
        sky0 += exp(-dSun * 1.95) * exp(-h * 11.0) * vec3(0.038, 0.062, 0.105);

        vec3 sky = sky0;
        if (p > 0.001) {
          vec3 sky17 = mix(vec3(0.018, 0.028, 0.052), vec3(0.0032, 0.0058, 0.014), smoothstep(0.04, 0.85, h));
          sky17 += exp(-h * 12.0) * vec3(0.26, 0.108, 0.048) * (0.65 + 0.55 * exp(-dSun * 1.8));
          sky17 += exp(-h * 52.0) * vec3(0.36, 0.18, 0.08) * (0.5 + 0.6 * exp(-dSun * 2.4));
          sky = mix(sky, sky17, smoothstep(0.0, 0.22, p));
        }
        if (p > 0.18) {
          vec3 sky50 = mix(vec3(0.066, 0.055, 0.088), vec3(0.010, 0.023, 0.056), smoothstep(0.05, 0.88, h));
          sky50 += exp(-h * 6.8) * vec3(0.68, 0.25, 0.068) * (0.72 + 0.48 * exp(-dSun * 1.55));
          sky50 += exp(-h * 26.0) * vec3(1.05, 0.46, 0.13) * (0.55 + 0.65 * exp(-dSun * 2.2));
          sky = mix(sky, sky50, smoothstep(0.18, 0.55, p));
        }
        if (p > 0.50) {
          vec3 sky83 = mix(vec3(0.19, 0.15, 0.17), vec3(0.026, 0.062, 0.145), smoothstep(0.08, 0.88, h));
          sky83 += exp(-h * 4.4) * vec3(0.98, 0.46, 0.16) * (0.78 + 0.42 * exp(-dSun * 1.4));
          sky83 += exp(-h * 18.0) * vec3(1.30, 0.70, 0.28) * (0.60 + 0.55 * exp(-dSun * 2.2));
          sky83 += exp(-dSun * dSun * 26.0) * vec3(0.82, 0.45, 0.16);
          sky = mix(sky, sky83, smoothstep(0.50, 0.86, p));
        }
        if (p > 0.82) {
          vec3 sky100 = mix(vec3(0.32, 0.30, 0.31), vec3(0.055, 0.135, 0.305), smoothstep(0.10, 0.88, h));
          sky100 += exp(-h * 3.8) * vec3(1.22, 0.68, 0.29) * (0.75 + 0.40 * exp(-dSun * 1.3));
          sky100 += exp(-dSun * dSun * 15.0) * vec3(1.60, 1.00, 0.45);
          float disc = smoothstep(0.072, 0.042, length(vec2((uv.x - uSunX) * uTexAspect, (uv.y - (uHorizonY - 0.036)))));
          sky100 += disc * vec3(5.0, 3.6, 2.0);
          sky = mix(sky, sky100, smoothstep(0.82, 1.0, p));
        }

        if (uv.y > uHorizonY) {
          sky *= exp(-below * 18.0);
          int count = 1 + int(floor(clamp(uClubAt, 0.0, 1.0) * 11.0 + 0.001));
          for (int i = 0; i < 12; i++) {
            if (i >= count) break;
            float fi = float(i);
            float lx = (i == 0) ? 0.50 : fract(sin(fi * 91.3 + 4.2) * 43758.5453) * 0.78 + 0.11;
            float ly = uHorizonY + ((i == 0) ? 0.055 : (0.032 + fract(sin(fi * 47.7 + 1.9) * 12345.6789) * 0.105));
            vec2 dp = vec2((uv.x - lx) * uTexAspect, uv.y - ly);
            float d2 = dot(dp, dp);
            sky += vec3(1.00, 0.78, 0.50) * exp(-d2 * 52000.0) * 0.72 + vec3(0.95, 0.52, 0.22) * exp(-d2 * 2600.0) * 0.085;
          }
        }
        return sky;
      }

      void main() {
        vec3 c = max(computeSky(vUv, uPct), vec3(0.0));
        vec3 knee = (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14);
        vec3 mapped = mix(c * 1.02, knee, smoothstep(0.45, 1.35, max(c.r, max(c.g, c.b))));
        vec3 srgb = clamp(pow(max(mapped, vec3(0.0)), vec3(1.0 / 2.2)), 0.0, 1.0);
        float n = (hash(gl_FragCoord.xy) + hash(gl_FragCoord.xy + vec2(17.13, 43.71)) - 1.0) / 255.0;
        gl_FragColor = vec4(clamp(srgb + n * 1.15, 0.0, 1.0), 1.0);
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

    let wakeWaiters = [];
    const waitIdleOrVisible = (maxMs = 1800) =>
      new Promise(r => {
        if (onScreen) { r(); return; }
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          r();
        };
        wakeWaiters.push(finish);
        if (window.__SCROLL_HUB__?.whenScrollIdle) {
          window.__SCROLL_HUB__.whenScrollIdle(finish, maxMs);
        } else {
          setTimeout(() => requestAnimationFrame(finish), 24);
        }
      });
    const waitSlice = () => new Promise(r => (onScreen ? requestAnimationFrame(r) : setTimeout(() => requestAnimationFrame(r), 16)));

    let prog = null;
    let loc = null;

    const makeBlankTex = (unit, uLoc) => {
      if (!uLoc) return null;
      const t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
      gl.uniform1i(uLoc, unit);
      return t;
    };

    const uploadTex = (unit, img, nearest, uLoc) => {
      if (!uLoc) return null;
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
      gl.uniform1i(uLoc, unit);
      return t;
    };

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
    let onScreen = false;
    let contextLost = false;
    let extraLayersState = 'idle'; // idle | loading | ready

    canvas.addEventListener('webglcontextlost', e => {
      e.preventDefault();
      contextLost = true;
      opts.onError?.('context-lost');
    });

    const needsBuildLayers = st =>
      !opts.skyOnly &&
      ((st.pct || 0) > 0.0001 || (st.frameDone || 0) > 0 || !!st.susp || !!st.steer || !!st.seat || !!st.wheels);

    const resize = () => {
      if (contextLost) return;
      const maxDpr = meta.width > meta.height ? 1.25 : 1.5;
      const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
      const cw = Math.max(1, Math.round((canvas.clientWidth || meta.width) * dpr));
      const ch = Math.max(1, Math.round((canvas.clientHeight || meta.height) * dpr));
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
    };

    const render = force => {
      if (!ready || !loc || contextLost || document.hidden || (!onScreen && !force)) return;
      gl.viewport(0, 0, canvas.width, canvas.height);
      if (loc.pct) gl.uniform1f(loc.pct, curState.pct);
      if (loc.frameDone) gl.uniform1f(loc.frameDone, curState.frameDone);
      if (loc.susp) gl.uniform1f(loc.susp, curState.susp ? 1 : 0);
      if (loc.steer) gl.uniform1f(loc.steer, curState.steer ? 1 : 0);
      if (loc.seat) gl.uniform1f(loc.seat, curState.seat ? 1 : 0);
      if (loc.wheels) gl.uniform1f(loc.wheels, curState.wheels ? 1 : 0);
      if (loc.horizonY) gl.uniform1f(loc.horizonY, meta.horizonY);
      if (loc.dawnScale) gl.uniform1f(loc.dawnScale, meta.dawnScale);
      if (loc.sunX) gl.uniform1f(loc.sunX, opts.sunX ?? (meta.width > meta.height ? 0.61 : 0.53));
      if (loc.texAspect) gl.uniform1f(loc.texAspect, meta.width / meta.height);
      if (loc.canvasAspect) gl.uniform1f(loc.canvasAspect, canvas.width / canvas.height);
      if (loc.texRes) gl.uniform2f(loc.texRes, meta.width, meta.height);
      if (loc.skyOnly) gl.uniform1i(loc.skyOnly, opts.skyOnly ? 1 : 0);
      if (loc.clubAt) gl.uniform1f(loc.clubAt, curState.clubAt || 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      drawCounts[counterKey]++;
    };

    const loadExtraBuildLayers = async () => {
      if (opts.skyOnly || extraLayersState !== 'idle' || contextLost || !loc) return;
      extraLayersState = 'loading';
      try {
        const [dawnIm, metalIm, partsIm, tubesIm] = await Promise.all([
          loadImg(`${basePath}/dawn.webp`),
          loadImg(`${basePath}/metal.webp`),
          loadImg(`${basePath}/parts-mask.webp`),
          loadImg(`${basePath}/tubes.png`),
        ]);
        const specs = [
          [2, dawnIm, false, loc.dawn],
          [3, metalIm, false, loc.metal],
          [4, partsIm, false, loc.parts],
          [5, tubesIm, true, loc.tubes],
        ];
        for (const [unit, img, nearest, uLoc] of specs) {
          if (contextLost) return;
          await waitSlice();
          uploadTex(unit, img, nearest, uLoc);
          if (typeof img.close === 'function') {
            try { img.close(); } catch {}
          }
        }
        extraLayersState = 'ready';
        if (ready) render(true);
      } catch (err) {
        extraLayersState = 'idle';
        console.error(err);
      }
    };

    const init = async () => {
      try {
        // Fetch metadata & base WebPs off-thread first while user may still be scrolling
        const metaP = fetch(`${basePath}/meta.json`).then(r => r.json());
        const baseImgsP = opts.skyOnly
          ? Promise.resolve(null)
          : Promise.all([loadImg(`${basePath}/night.webp`), loadImg(`${basePath}/matte.webp`)]);

        meta = await metaP;
        const baseImgs = await baseImgsP;
        if (contextLost) return;

        // Wait for a brief scroll pause (or section entry) before compiling shaders so scrolling #car/#app stays 60fps
        await waitIdleOrVisible(900);
        if (contextLost) return;

        const vs = compile(gl.VERTEX_SHADER, VS);
        const fs = compile(gl.FRAGMENT_SHADER, opts.skyOnly ? FS_SKY : FS);
        if (!vs || !fs) {
          opts.onError?.('shader-failed');
          return;
        }
        await waitSlice();
        if (contextLost) return;

        prog = gl.createProgram();
        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
          console.error('Dawn link error:', gl.getProgramInfoLog(prog));
          opts.onError?.('link-failed');
          return;
        }
        gl.useProgram(prog);

        const buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        const aPos = gl.getAttribLocation(prog, 'aPos');
        gl.enableVertexAttribArray(aPos);
        gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

        const U = name => gl.getUniformLocation(prog, name);
        loc = {
          night: U('uNight'), matte: U('uMatte'), dawn: U('uDawn'),
          metal: U('uMetal'), parts: U('uParts'), tubes: U('uTubes'),
          pct: U('uPct'), frameDone: U('uFrameDone'),
          susp: U('uSusp'), steer: U('uSteer'), seat: U('uSeat'), wheels: U('uWheels'),
          horizonY: U('uHorizonY'), dawnScale: U('uDawnScale'),
          sunX: U('uSunX'), texAspect: U('uTexAspect'), canvasAspect: U('uCanvasAspect'),
          texRes: U('uTexRes'), skyOnly: U('uSkyOnly'), clubAt: U('uClubAt'),
        };

        if (!opts.skyOnly && baseImgs) {
          const [nightIm, matteIm] = baseImgs;
          makeBlankTex(2, loc.dawn);
          makeBlankTex(3, loc.metal);
          makeBlankTex(4, loc.parts);
          makeBlankTex(5, loc.tubes);

          await waitSlice();
          if (contextLost) return;
          uploadTex(0, nightIm, false, loc.night);
          if (typeof nightIm.close === 'function') { try { nightIm.close(); } catch {} }
          await waitSlice();
          if (contextLost) return;
          uploadTex(1, matteIm, false, loc.matte);
          if (typeof matteIm.close === 'function') { try { matteIm.close(); } catch {} }

          if (needsBuildLayers(curState)) {
            await loadExtraBuildLayers();
          }
        }

        await waitSlice();
        if (contextLost) return;
        resize();
        ready = true;
        render(true);
        opts.onReady?.(meta);
      } catch (err) {
        console.error(err);
        opts.onError?.(err.message);
      }
    };

    init();

    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver(
        entries => {
          onScreen = entries.some(e => e.isIntersecting);
          if (onScreen) {
            const ws = wakeWaiters;
            wakeWaiters = [];
            ws.forEach(fn => fn());
            if (ready) render(true);
          }
        },
        { rootMargin: '15% 0px' }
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
        if (needsBuildLayers(curState) && extraLayersState === 'idle') {
          loadExtraBuildLayers();
        }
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

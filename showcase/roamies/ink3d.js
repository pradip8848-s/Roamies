// 3D models for drawings: a tiny WebGL renderer (boxes, spheres, cylinders, cones, tori with their own transforms,
// Lambert light plus a rim light, a slow turn), read back at a small size and dithered into the Sidekick's five LED
// levels, so a model looks like the rest of it. A part can move (spin, orbit, slide, pulse) to show how a thing works.
// ink.js draws the cells inside a card. No dependencies.
(() => {
  const R = window.Roamie;
  if (!R || typeof document === 'undefined') return;
  const B4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  const TONE_K = { white: 1.08, accent: 1, teal: 1, sky: 0.95, lime: 0.95, amber: 0.92, lilac: 0.88, coral: 0.85, red: 0.8 };
  const TONE_RGB = {
    white: [0.92, 0.98, 1.0],
    accent: [0.22, 0.94, 0.96],
    teal: [0.16, 0.85, 0.86],
    sky: [0.35, 0.78, 1.0],
    lime: [0.46, 0.95, 0.56],
    amber: [1.0, 0.68, 0.22],
    lilac: [0.76, 0.58, 1.0],
    coral: [1.0, 0.52, 0.45],
    red: [1.0, 0.36, 0.38],
  };

  // ---------------------------------------------------------------- meshes: [positions, normals] as flat triangle lists
  function mesh(fn, nu, nv) {
    const pos = [], nor = [];
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      const q = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j], [i + 1, j + 1], [i, j + 1]];
      for (const [a, b] of q) { const [p, n] = fn(a / nu, b / nv); pos.push(...p); nor.push(...n); }
    }
    return [pos, nor];
  }
  const TAU = Math.PI * 2;
  const SHAPES = {
    sphere: () => mesh((u, v) => { const t = u * TAU, f = v * Math.PI, n = [Math.sin(f) * Math.cos(t), Math.cos(f), Math.sin(f) * Math.sin(t)]; return [n.map((x) => x * 0.5), n]; }, 48, 24),
    torus: () => mesh((u, v) => { const t = u * TAU, f = v * TAU, R0 = 0.36, r = 0.14, c = [Math.cos(t), 0, Math.sin(t)], n = [Math.cos(f) * c[0], Math.sin(f), Math.cos(f) * c[2]]; return [[c[0] * R0 + n[0] * r, n[1] * r, c[2] * R0 + n[2] * r], n]; }, 48, 20),
    // Sides plus caps: cone is a cylinder whose top radius is 0.
    cylinder: (top = 0.5) => {
      const side = mesh((u, v) => { const t = u * TAU, rr = 0.5 + (top - 0.5) * v, k = 0.5 - top, n = [Math.cos(t), k, Math.sin(t)], l = Math.hypot(...n); return [[Math.cos(t) * rr, v - 0.5, Math.sin(t) * rr], n.map((x) => x / l)]; }, 40, 1);
      const pos = [...side[0]], nor = [...side[1]];
      for (const [y, r, ny] of [[-0.5, 0.5, -1], [0.5, top, 1]]) {
        if (r <= 0) continue;
        for (let i = 0; i < 40; i++) { const a = (i / 40) * TAU, b = ((i + 1) / 40) * TAU; pos.push(0, y, 0, Math.cos(a) * r, y, Math.sin(a) * r, Math.cos(b) * r, y, Math.sin(b) * r); nor.push(0, ny, 0, 0, ny, 0, 0, ny, 0); }
      }
      return [pos, nor];
    },
    cone: () => SHAPES.cylinder(0),
    box: () => {
      const pos = [], nor = [];
      for (const [ax, s] of [[0, 1], [0, -1], [1, 1], [1, -1], [2, 1], [2, -1]]) {
        const u = (ax + 1) % 3, v = (ax + 2) % 3, c = (a, b) => { const p = [0, 0, 0]; p[ax] = 0.5 * s; p[u] = a * 0.5; p[v] = b * 0.5 * s; return p; }, n = [0, 0, 0]; n[ax] = s;
        for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) { pos.push(...c(a, b)); nor.push(...n); }
      }
      return [pos, nor];
    },
  };

  // ---------------------------------------------------------------- 4×4 matrices (column-major, as GL wants)
  const mul = (a, b) => { const o = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
  const T = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
  const S = (x, y, z) => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1];
  const RX = (a) => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]; };
  const RY = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]; };
  const RZ = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; };
  const persp = (fov, asp, n, f) => { const t = 1 / Math.tan(fov / 2); return [t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, (2 * f * n) / (n - f), 0]; };
  const apply = (m, [x, y, z]) => [0, 1, 2, 3].map((r) => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r]);

  const VS = `attribute vec3 p; attribute vec3 n; uniform mat4 mvp; uniform mat4 model; varying vec3 vn; varying vec3 vp;
    void main(){ vec4 w = model * vec4(p, 1.0); vp = w.xyz; vn = (model * vec4(n, 0.0)).xyz; gl_Position = mvp * vec4(p, 1.0); }`;
  // HUD v4.1 3-point studio Fresnel + Lambert + dual-rim specular holographic shader (zero Bayer quantization).
  const FS = `precision mediump float; varying vec3 vn; varying vec3 vp; uniform float k; uniform vec3 col; uniform vec3 eye; uniform float glass;
    void main(){
      vec3 N = normalize(vn);
      vec3 L1 = normalize(vec3(-0.48, 0.82, 0.56));
      vec3 L2 = normalize(vec3(0.68, -0.25, -0.45));
      vec3 Vd = normalize(eye - vp);
      vec3 H1 = normalize(L1 + Vd);
      float lam1 = max(dot(N, L1), 0.0);
      float lam2 = max(dot(N, L2), 0.0);
      float hemi = 0.5 + 0.5 * N.y;
      float rim = pow(1.0 - max(dot(N, Vd), 0.0), 2.3);
      float spec = pow(max(dot(N, H1), 0.0), 36.0) * 0.58;
      float shade = clamp((0.18 + 0.14 * hemi + 0.68 * lam1 + 0.22 * lam2 + 0.44 * rim) * k, 0.0, 1.22);
      vec3 warmRim = vec3(1.0, 0.72, 0.34) * (lam2 * rim * 0.32);
      vec3 coolRim = vec3(0.55, 0.94, 1.0) * (rim * 0.38 + spec);
      vec3 rgb = clamp(col * shade + warmRim + coolRim, 0.0, 1.0);
      float alpha = glass > 0.5 ? clamp(0.18 + rim * 0.62, 0.18, 0.80) : 0.97;
      gl_FragColor = vec4(rgb * alpha, alpha);
    }`;

  // How a part moves, each a loop of `secs` seconds: spin turns it in place about a world axis, orbit carries it round a
  // point (turning with it, like a blade on a hub), slide takes it to `to` and back, pulse swells and shrinks it.
  const ROT = { x: RX, y: RY, z: RZ }, CYCLE = { spin: 4, orbit: 6, slide: 2, pulse: 1.6 };
  function moved(it, t) {
    const mo = it.motion;
    let at = it.at, size = it.size, turn = null;
    if (mo) {
      const ph = (t / Math.max(0.3, Math.min(60, mo.secs ?? CYCLE[mo.do]))) * TAU;
      if (mo.do === 'spin') turn = ROT[mo.axis ?? 'y'](ph);
      else if (mo.do === 'orbit') { const c = mo.around ?? [0, 0, 0]; turn = ROT[mo.axis ?? 'y'](ph); at = apply(turn, at.map((v, i) => v - c[i])).slice(0, 3).map((v, i) => v + c[i]); }
      else if (mo.do === 'slide') { const k = (1 - Math.cos(ph)) / 2, to = mo.to ?? at; at = at.map((v, i) => v + (to[i] - v) * k); }
      else if (mo.do === 'pulse') size = size.map((v) => v * (1 + 0.14 * Math.sin(ph)));
    }
    const own = mul(it.turn, S(size[0], size[1], size[2]));
    return { at, local: mul(T(at[0], at[1], at[2]), turn ? mul(turn, own) : own) };
  }

  /** A model from parts [{shape, at, size, rot (degrees), tone, label, motion}], rendered smoothly via direct WebGL
   *  compositing (HUD v4) with zero gl.readPixels stalls. Falls back to Bayer LED grid only when R.classicDither is true. */
  function create(parts, w, h) {
    const classic = !!R.classicDither;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const gw = Math.max(8, Math.floor(w / 3)), gh = Math.max(8, Math.floor(h / 3)), SS = 2;
    const cw = classic ? gw * SS : Math.max(64, Math.round(w * dpr));
    const ch = classic ? gh * SS : Math.max(64, Math.round(h * dpr));
    const cv = document.createElement('canvas'); cv.width = cw; cv.height = ch;
    const gl = cv.getContext('webgl', { antialias: !classic, preserveDrawingBuffer: true, alpha: true, premultipliedAlpha: true });
    if (!gl) return null;
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const prog = gl.createProgram();
    try { gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog); } catch (e) { console.error('ink3d', e); return null; }
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
    gl.useProgram(prog);
    const loc = {
      p: gl.getAttribLocation(prog, 'p'),
      n: gl.getAttribLocation(prog, 'n'),
      mvp: gl.getUniformLocation(prog, 'mvp'),
      model: gl.getUniformLocation(prog, 'model'),
      k: gl.getUniformLocation(prog, 'k'),
      col: gl.getUniformLocation(prog, 'col'),
      eye: gl.getUniformLocation(prog, 'eye'),
      glass: gl.getUniformLocation(prog, 'glass'),
    };
    const cache = {};
    const buffers = [];
    const buf = (data) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW); buffers.push(b); return b; };
    const items = parts.slice(0, 40).map((q) => {
      const g = (cache[q.shape] ??= (() => { const [p, n] = (SHAPES[q.shape] || SHAPES.box)(); return { p: buf(p), n: buf(n), count: p.length / 3 }; })());
      const [x, y, z] = q.at ?? [0, 0, 0], [sx, sy, sz] = q.size ?? [0.5, 0.5, 0.5], [rx, ry, rz] = (q.rot ?? [0, 0, 0]).map((d) => (d * Math.PI) / 180);
      return { g, turn: mul(RZ(rz), mul(RY(ry), RX(rx))), size: [sx, sy, sz], motion: q.motion, k: TONE_K[q.tone] ?? 1, rgb: TONE_RGB[q.tone] ?? TONE_RGB.accent, label: q.label, at: [x, y, z], r: Math.max(sx, sy, sz) * (q.motion?.do === 'pulse' ? 1.14 : 1) };
    });
    const reach = items.map((it) => (it.motion ? Array.from({ length: 8 }, (_, k) => moved(it, (k / 8) * Math.max(0.3, Math.min(60, it.motion.secs ?? CYCLE[it.motion.do]))).at) : [it.at]));
    const within = (it, q) => { const d = q.map((v, i) => v - it.at[i]), m = it.turn; return [0, 4, 8].every((c, i) => Math.abs((m[c] * d[0] + m[c + 1] * d[1] + m[c + 2] * d[2]) / (it.size[i] || 1e-6)) < 0.5); };
    for (const it of items) it.glass = !it.motion && items.some((o, n) => o !== it && o.r < it.r && reach[n].every((q) => within(it, q)));
    const c = reach.reduce((a, qs) => a.map((v, i) => v + qs.reduce((s2, q) => s2 + q[i], 0) / qs.length / items.length), [0, 0, 0]);
    const rad = Math.max(0.3, ...items.flatMap((it, n) => reach[n].map((q) => Math.hypot(...q.map((v, i) => v - c[i])) + it.r * 0.6)));
    const fit = mul(S(1 / rad, 1 / rad, 1 / rad), T(-c[0], -c[1], -c[2]));
    let isClassic = classic;
    let px = isClassic ? new Uint8Array(gw * SS * gh * SS * 4) : null;
    let lv = isClassic ? new Uint8Array(gw * gh) : null;
    let lastT = -1, disposed = false, out = { canvas: cv, w, h, gw, gh, lv, labels: [], smooth: !isClassic };
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.viewport(0, 0, cw, ch);
    return {
      frame(t) {
        if (disposed) return out;
        const wantClassic = !!R.classicDither;
        if (wantClassic !== isClassic) {
          isClassic = wantClassic;
          if (isClassic && !px) { px = new Uint8Array(gw * SS * gh * SS * 4); lv = new Uint8Array(gw * gh); }
          const ncw = isClassic ? gw * SS : Math.round(w * dpr);
          const nch = isClassic ? gh * SS : Math.round(h * dpr);
          cv.width = ncw; cv.height = nch;
          gl.viewport(0, 0, ncw, nch);
          lastT = -1;
        }
        if (lastT >= 0 && Math.abs(t - lastT) < 1 / 30) return out;
        lastT = t;
        const aspect = cv.width / Math.max(1, cv.height);
        const view = mul(T(0, 0, -3.4), mul(RX(0.38), RY(t * 0.45 + 0.6))), proj = persp(0.62, aspect, 0.1, 20), vp = mul(proj, view);
        gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.uniform3fv(loc.eye, [0, 0, 0]);
        const now = items.map((it) => moved(it, t));
        // Draw opaque parts first, translucent glass casings second for clean alpha blending
        const order = [...items.keys()].sort((a, b) => Number(items[a].glass) - Number(items[b].glass));
        for (const n of order) {
          const it = items[n];
          gl.depthMask(!it.glass);
          const model = mul(view, mul(fit, now[n].local));
          gl.uniformMatrix4fv(loc.model, false, new Float32Array(model));
          gl.uniformMatrix4fv(loc.mvp, false, new Float32Array(mul(proj, model)));
          gl.uniform1f(loc.k, it.k);
          gl.uniform3fv(loc.col, it.rgb);
          gl.uniform1f(loc.glass, it.glass ? 1 : 0);
          gl.bindBuffer(gl.ARRAY_BUFFER, it.g.p); gl.enableVertexAttribArray(loc.p); gl.vertexAttribPointer(loc.p, 3, gl.FLOAT, false, 0, 0);
          gl.bindBuffer(gl.ARRAY_BUFFER, it.g.n); gl.enableVertexAttribArray(loc.n); gl.vertexAttribPointer(loc.n, 3, gl.FLOAT, false, 0, 0);
          gl.drawArrays(gl.TRIANGLES, 0, it.g.count);
        }
        gl.depthMask(true);
        if (isClassic && px && lv) {
          gl.readPixels(0, 0, gw * SS, gh * SS, gl.RGBA, gl.UNSIGNED_BYTE, px);
          const W2 = gw * SS;
          for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
            let v = 0, a = 0;
            for (let j = 0; j < SS; j++) for (let i = 0; i < SS; i++) { const o = (((gh - 1 - gy) * SS + j) * W2 + gx * SS + i) * 4; v += 0.2126 * px[o] + 0.7152 * px[o + 1] + 0.0722 * px[o + 2]; a += px[o + 3]; }
            if (a < 255 * SS * SS * 0.4) { lv[gy * gw + gx] = 0; continue; }
            const lum = v / (255 * SS * SS) + (B4[(gy % 4) * 4 + (gx % 4)] / 16 - 0.5) * 0.24;
            lv[gy * gw + gx] = Math.max(1, Math.min(4, Math.floor(lum * 4.999)));
          }
        }
        const labels = [];
        for (const [n, it] of items.entries()) {
          if (!it.label) continue;
          const q = apply(mul(vp, fit), now[n].at);
          if (q[3] <= 0) continue;
          labels.push({ x: ((q[0] / q[3]) * 0.5 + 0.5) * w, y: (1 - ((q[1] / q[3]) * 0.5 + 0.5)) * h, text: it.label });
        }
        out = { canvas: cv, w, h, gw, gh, lv: isClassic ? lv : null, labels, smooth: !isClassic };
        return out;
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        try {
          for (const b of buffers) gl.deleteBuffer(b);
          gl.deleteProgram(prog);
          gl.getExtension('WEBGL_lose_context')?.loseContext();
        } catch { /* ignore */ }
        cv.width = 0; cv.height = 0;
      },
    };
  }
  R.ink3d = { create };
})();

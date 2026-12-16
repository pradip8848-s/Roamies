// Pradip JARVIS Full-Screen Workplace HUD controller.
// Renders 60 FPS high-DPI Stark optics (Iron Man Tactical Bust + Arc Reactor OR 3D Neural Core),
// animated voice ring, real-time network sparkline, live Australia/Sydney clock, and real Windows telemetry.
(() => {
  const TAU = Math.PI * 2;
  const CIRC = 194.8; // 2 * PI * 31
  const $ = (id) => document.getElementById(id);

  const state = {
    centerMode: 'bust', // 'bust' | 'core'
    voiceMode: 'standby', // 'standby' | 'listening' | 'processing' | 'speaking' | 'mic_denied'
    audioLevel: 0.12,
    activeTab: 'koi',
    activeMonitor: 0,
    netHistory: Array.from({ length: 48 }, () => ({ down: 0, up: 0 })),
    koi: [
      'ICT201 — Computer Organisation & Architecture',
      'ICT274 — E-Commerce',
      'ICT301 — IT Project 1 (Lead: AI Governance Australia Dashboard)',
      'ICT303 — Professional Ethics in Computing',
    ],
    finance: null,
    memories: [],
    pendingConfirm: null,
  };

  function invokeHud(action) {
    if (window.__TAURI__?.core?.invoke) {
      window.__TAURI__.core.invoke('hud_action', { action }).catch((e) => console.error('[hud]', e));
    } else {
      console.log('[hud demo action]', action);
    }
  }

  // ---------- High-DPI Canvas Resize Cache (Zero per-frame layout reflows, crisp DPR capped at 1.5 to save 44% 4K VRAM/RAM) ----------
  const canvasCache = new WeakMap();
  const canvasObserver = typeof ResizeObserver !== 'undefined'
    ? new ResizeObserver((entries) => {
        for (const entry of entries) {
          const canvas = entry.target;
          const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
          const cw = Math.max(10, entry.contentRect.width || canvas.clientWidth || 10);
          const ch = Math.max(10, entry.contentRect.height || canvas.clientHeight || 10);
          const pw = Math.round(cw * dpr);
          const ph = Math.round(ch * dpr);
          if (canvas.width !== pw || canvas.height !== ph) {
            canvas.width = pw;
            canvas.height = ph;
          }
          const ctx = canvas.getContext('2d');
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          canvasCache.set(canvas, { ctx, w: cw, h: ch, dpr });
        }
      })
    : null;

  function fitCanvas(canvas) {
    const cached = canvasCache.get(canvas);
    if (cached) return cached;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const r = canvas.getBoundingClientRect();
    const cw = Math.max(10, r.width || canvas.width || 10);
    const ch = Math.max(10, r.height || canvas.height || 10);
    const pw = Math.round(cw * dpr);
    const ph = Math.round(ch * dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const info = { ctx, w: cw, h: ch, dpr };
    canvasCache.set(canvas, info);
    canvasObserver?.observe(canvas);
    return info;
  }

  // ---------- Arc Reactor Core (shared between Bust chest & Pure Neural Core) ----------
  function drawArcReactor(ctx, cx, cy, r, t, level, mode) {
    const amber = mode === 'processing';
    const main = amber ? '#ff9800' : '#00e5ff';
    const bright = amber ? '#ffe0a3' : '#d8fbff';

    ctx.save();
    ctx.translate(cx, cy);

    // Volumetric glow
    const aura = ctx.createRadialGradient(0, 0, r * 0.1, 0, 0, r * 1.65);
    aura.addColorStop(0, amber ? 'rgba(255,152,0,0.45)' : 'rgba(0,229,255,0.45)');
    aura.addColorStop(0.5, 'rgba(0,160,220,0.14)');
    aura.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.65, 0, TAU);
    ctx.fill();

    // Segmented counter-rotating rings
    const ring = (rad, segs, gap, rot, w, col, alpha) => {
      ctx.save();
      ctx.strokeStyle = col;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = w;
      const step = TAU / segs;
      for (let i = 0; i < segs; i++) {
        ctx.beginPath();
        ctx.arc(0, 0, rad, rot + i * step + gap / 2, rot + (i + 1) * step - gap / 2);
        ctx.stroke();
      }
      ctx.restore();
    };

    const spd = mode === 'processing' ? 1.9 : mode === 'speaking' ? 1.2 : 0.45;
    ring(r * 1.06, 6, 0.22, t * spd, 2.2, main, 0.9);
    ring(r * 0.88, 10, 0.16, -t * spd * 1.25, 4.2, bright, 0.78);
    ring(r * 0.68, 4, 0.35, t * spd * 1.6, 1.8, '#ff9800', mode === 'processing' ? 0.9 : 0.48);
    ring(r * 0.5, 12, 0.18, -t * spd * 2.1, 1.4, main, 0.75);

    // Radial voice-reactive equalizer rays
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const bars = 64;
    ctx.strokeStyle = main;
    ctx.lineWidth = 1.4;
    for (let i = 0; i < bars; i++) {
      const a = (i / bars) * TAU + t * 0.18;
      const wave = 0.5 + 0.5 * Math.sin(i * 0.75 + t * (mode === 'speaking' ? 12 : 4.2)) * Math.cos(i * 0.35 - t * 2.7);
      const len = r * (0.07 + level * 0.32 * wave);
      ctx.globalAlpha = 0.25 + 0.65 * wave;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * (r * 1.14), Math.sin(a) * (r * 1.14));
      ctx.lineTo(Math.cos(a) * (r * 1.14 + len), Math.sin(a) * (r * 1.14 + len));
      ctx.stroke();
    }
    ctx.restore();

    // Central plasma aperture
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const core = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 0.48);
    core.addColorStop(0, '#ffffff');
    core.addColorStop(0.35, bright);
    core.addColorStop(0.75, main);
    core.addColorStop(1, 'rgba(0,229,255,0)');
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(0, 0, r * (0.42 + level * 0.1), 0, TAU);
    ctx.fill();
    ctx.restore();

    ctx.restore();
  }

  // ---------- Realistic High-DPI Iron Man Holographic Armor Bust + Chest Reactor ----------
  function drawIronManBust(ctx, w, h, t, level, mode) {
    const cx = w / 2;
    const cy = h * 0.52;
    const s = Math.min(w, h) * 0.00225;

    ctx.save();
    ctx.translate(cx, cy);

    // Subtle rotating schematic measurement circles behind the bust
    ctx.save();
    ctx.strokeStyle = 'rgba(0, 229, 255, 0.14)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 6]);
    ctx.beginPath();
    ctx.arc(0, -10 * s, 205 * s, t * 0.08, t * 0.08 + TAU);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(255, 152, 0, 0.15)';
    ctx.beginPath();
    ctx.arc(0, -10 * s, 232 * s, -t * 0.05, -t * 0.05 + Math.PI * 1.4);
    ctx.stroke();
    ctx.restore();

    ctx.scale(s, s);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    const mirrorStroke = (pts, color, width, glow = 0) => {
      ctx.save();
      ctx.strokeStyle = color;
      for (const dir of [-1, 1]) {
        ctx.beginPath();
        pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x * dir, y) : ctx.lineTo(x * dir, y)));
        if (glow) {
          ctx.save();
          ctx.globalAlpha = 0.22;
          ctx.lineWidth = width + Math.min(6, glow * 0.45);
          ctx.stroke();
          ctx.restore();
        }
        ctx.lineWidth = width;
        ctx.stroke();
      }
      ctx.restore();
    };

    // Outer shoulder & chest armor silhouette (cyan holographic wireframe)
    mirrorStroke([
      [0, -210], [44, -206], [70, -182], [78, -135], [75, -80], [56, -42], [28, -28], [0, -26],
    ], '#00d8ff', 2.2, 10);

    // Inner faceplate mask contours
    mirrorStroke([
      [0, -186], [28, -184], [48, -152], [54, -104], [42, -62], [20, -48], [0, -48],
    ], 'rgba(0, 229, 255, 0.72)', 1.5, 6);

    // Forehead crest & cheek mechanical lines
    mirrorStroke([[0, -210], [0, -186]], '#00e5ff', 1.4);
    mirrorStroke([[28, -184], [38, -124], [54, -104]], 'rgba(0, 229, 255, 0.5)', 1.2);
    mirrorStroke([[42, -62], [75, -80]], 'rgba(0, 229, 255, 0.45)', 1.1);
    mirrorStroke([[18, -48], [26, -28]], 'rgba(0, 229, 255, 0.55)', 1.2);

    // Luminous glowing Stark HUD eyes (zero-blur additive halo!)
    const eyeGlow = 0.78 + level * 0.22;
    ctx.save();
    for (const dir of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(14 * dir, -118);
      ctx.lineTo(47 * dir, -124);
      ctx.lineTo(44 * dir, -111);
      ctx.lineTo(16 * dir, -109);
      ctx.closePath();
      ctx.fillStyle = `rgba(0, 229, 255, ${eyeGlow * 0.35})`;
      ctx.lineWidth = 6;
      ctx.strokeStyle = `rgba(0, 229, 255, ${eyeGlow * 0.28})`;
      ctx.stroke();
      ctx.fillStyle = `rgba(180, 250, 255, ${eyeGlow})`;
      ctx.fill();
    }
    ctx.restore();

    // Collar & neck hydraulic actuators (crimson/amber Stark schematic accent)
    mirrorStroke([
      [48, -48], [86, -26], [116, 4], [76, 36], [36, 18], [0, 24],
    ], 'rgba(255, 92, 112, 0.78)', 2.0, 8);
    mirrorStroke([
      [58, -32], [92, -10], [82, 18], [46, 8],
    ], 'rgba(255, 152, 0, 0.65)', 1.3, 4);

    // Broad armored chest plates & pauldrons
    mirrorStroke([
      [88, -26], [168, -6], [228, 38], [250, 96], [226, 156], [174, 150], [154, 114], [114, 154], [74, 182], [0, 188],
    ], '#00c8f0', 2.2, 10);

    // Upper pectoral & shoulder subdivision plating
    mirrorStroke([
      [116, 4], [186, 28], [218, 86], [174, 150],
    ], 'rgba(0, 229, 255, 0.55)', 1.4);
    mirrorStroke([
      [76, 36], [148, 56], [154, 114],
    ], 'rgba(0, 229, 255, 0.45)', 1.3);
    mirrorStroke([
      [108, 116], [148, 174], [122, 204],
    ], 'rgba(255, 92, 112, 0.55)', 1.4);

    ctx.restore();

    // Glowing animated multi-ring Chest Arc Reactor
    drawArcReactor(ctx, cx, cy + 96 * s, 54 * s, t, level, mode);
  }

  // ---------- Pure 3D Neural Core Mode ----------
  const SPHERE_PTS = Array.from({ length: 180 }, (_, i) => {
    const y = 1 - (2 * (i + 0.5)) / 180;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const a = i * 2.3999632;
    return [Math.cos(a) * r, y, Math.sin(a) * r];
  });

  function drawNeuralCore(ctx, w, h, t, level, mode) {
    const cx = w / 2;
    const cy = h * 0.5;
    const R = Math.min(w, h) * 0.31;

    drawArcReactor(ctx, cx, cy, R * 0.88, t, level, mode);

    // 3D orbiting neural lattice points
    ctx.save();
    ctx.translate(cx, cy);
    ctx.globalCompositeOperation = 'lighter';
    const yaw = t * 0.45;
    const pitch = -0.3 + Math.sin(t * 0.6) * 0.14;
    const cyw = Math.cos(yaw), syw = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    for (let i = 0; i < SPHERE_PTS.length; i++) {
      const p = SPHERE_PTS[i];
      const ripple = 1 + level * 0.16 * Math.sin(p[1] * 7 - t * 8 + i * 0.2);
      const x1 = p[0] * cyw + p[2] * syw;
      const z1 = -p[0] * syw + p[2] * cyw;
      const y2 = p[1] * cp - z1 * sp;
      const z2 = p[1] * sp + z1 * cp;
      if (z2 < -0.25) continue;
      const depth = (z2 + 0.25) / 1.25;
      ctx.fillStyle = depth > 0.78 ? '#ffffff' : '#00e5ff';
      ctx.globalAlpha = 0.18 + 0.75 * depth;
      ctx.beginPath();
      ctx.arc(x1 * R * 0.74 * ripple, y2 * R * 0.74 * ripple, 1.1 + depth * 1.9, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  // ---------- Bottom-Left JARVIS Circular Audio Ring ----------
  function drawVoiceRing(t) {
    const c = $('voice-ring-canvas');
    if (!c) return;
    const { ctx, w, h } = fitCanvas(c);
    ctx.clearRect(0, 0, w, h);
    const cx = w / 2, cy = h / 2, r = Math.min(w, h) * 0.34;
    drawArcReactor(ctx, cx, cy, r, t, state.audioLevel, state.voiceMode);
    ctx.save();
    ctx.fillStyle = '#e8fbff';
    ctx.font = '700 13px "Martian Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('JARVIS', cx, cy);
    ctx.restore();
  }

  // ---------- Network Dual-Channel Sparkline ----------
  function drawNetGraph() {
    const c = $('net-canvas');
    if (!c) return;
    const { ctx, w, h } = fitCanvas(c);
    ctx.clearRect(0, 0, w, h);
    const hist = state.netHistory;
    const maxV = Math.max(50, ...hist.map((p) => Math.max(p.down, p.up)));

    const plot = (key, color, fill) => {
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      hist.forEach((pt, i) => {
        const x = (i / (hist.length - 1)) * w;
        const y = h - 4 - (pt[key] / maxV) * (h - 10);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.lineTo(w, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.restore();
    };
    plot('down', '#00e5ff', 'rgba(0, 229, 255, 0.14)');
    plot('up', '#ff9800', 'rgba(255, 152, 0, 0.12)');
  }

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------- Live Sydney Clock & Calendar Strip ----------
  function updateClock() {
    const now = new Date();
    const tz = 'Australia/Sydney';
    const timeStr = new Intl.DateTimeFormat('en-AU', {
      timeZone: tz, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true,
    }).format(now);
    const [hms, ampm] = timeStr.split(/\s+/);
    $('clock-time').textContent = hms || timeStr;
    $('clock-ampm').textContent = (ampm || 'AEST').toUpperCase() + ' • SYD';

    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-AU', {
      timeZone: tz, day: '2-digit', month: 'short', weekday: 'short',
    }).formatToParts(now).map((p) => [p.type, p.value]));
    $('date-num').textContent = parts.day || '--';
    $('date-mon').textContent = (parts.month || '---').toUpperCase();
    $('date-day').textContent = (parts.weekday || '---').toUpperCase();

    const strip = $('week-strip');
    if (strip && (!strip.dataset.day || strip.dataset.day !== parts.day)) {
      strip.dataset.day = parts.day;
      const names = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
      const d = new Date(now.toLocaleString('en-US', { timeZone: tz }));
      const dow = d.getDay();
      strip.innerHTML = names.map((name, idx) => {
        const dd = new Date(d);
        dd.setDate(d.getDate() - dow + idx);
        return `<div class="week-day${idx === dow ? ' today' : ''}">${name} ${dd.getDate()}</div>`;
      }).join('');
    }
  }

  // ---------- Telemetry & Weather Rendering ----------
  function setGauge(arcId, textId, pct, labelText) {
    const arc = $(arcId), txt = $(textId);
    if (!arc || !txt) return;
    if (pct == null || !Number.isFinite(pct)) {
      arc.style.strokeDashoffset = String(CIRC);
      txt.textContent = labelText || 'N/A';
      return;
    }
    const clamped = Math.max(0, Math.min(100, pct));
    arc.style.strokeDashoffset = String(CIRC * (1 - clamped / 100));
    txt.textContent = labelText || `${Math.round(clamped)}%`;
  }

  function formatSpeed(kbps) {
    if (!Number.isFinite(kbps) || kbps < 0) return '0.0 KB/s';
    return kbps >= 1024 ? `${(kbps / 1024).toFixed(1)} MB/s` : `${kbps.toFixed(1)} KB/s`;
  }

  function applyTelemetry(t) {
    if (!t) return;
    setGauge('arc-cpu', 'val-cpu', t.cpu?.percent);
    $('sub-cpu').textContent = t.cpu?.cores ? `${t.cpu.cores} cores` : '--';

    if (t.gpu && t.gpu.percent != null) {
      setGauge('arc-gpu', 'val-gpu', t.gpu.percent);
      const vram = t.gpu.vramUsedMb != null && t.gpu.vramTotalMb ? ` • ${(t.gpu.vramUsedMb / 1024).toFixed(1)}G` : '';
      $('sub-gpu').textContent = t.gpu.tempC != null ? `${Math.round(t.gpu.tempC)}°C${vram}` : (t.gpu.name || 'GPU').slice(0, 12);
    } else {
      setGauge('arc-gpu', 'val-gpu', null, 'N/A');
      $('sub-gpu').textContent = t.gpu?.tempC != null ? `${Math.round(t.gpu.tempC)}°C` : 'No sensor';
    }

    setGauge('arc-ram', 'val-ram', t.ram?.percent);
    $('sub-ram').textContent = t.ram ? `${t.ram.usedGb.toFixed(1)} / ${t.ram.totalGb.toFixed(0)} GB` : '--';

    const temp = t.gpu?.tempC ?? t.cpu?.tempC;
    $('sys-temp').textContent = temp != null ? `TEMP ${Math.round(temp)}°C` : 'DIAGNOSTICS';

    if (t.disks?.length) {
      $('disk-list').innerHTML = t.disks.slice(0, 3).map((d) => `
        <div class="disk-row">
          <div class="disk-row-head"><span>${esc(d.drive)}</span><span>${d.usedGb.toFixed(0)} / ${d.totalGb.toFixed(0)} GB (${Math.round(d.percent)}%)</span></div>
          <div class="disk-bar"><i style="width:${Math.min(100, Math.round(d.percent))}%"></i></div>
        </div>
      `).join('');
    }

    if (t.network) {
      $('net-ip').textContent = t.network.ip || 'LOCAL';
      $('net-down').textContent = formatSpeed(t.network.downKbps);
      $('net-up').textContent = formatSpeed(t.network.upKbps);
      state.netHistory.push({ down: t.network.downKbps || 0, up: t.network.upKbps || 0 });
      if (state.netHistory.length > 48) state.netHistory.shift();
      drawNetGraph();
    }

    if (t.battery) {
      const pct = t.battery.percent != null ? `${Math.round(t.battery.percent)}%` : 'AC';
      const status = t.battery.charging ? 'AC Power Connected' : 'On Battery';
      $('power-line').innerHTML = `System power at <strong>${esc(pct)}</strong> • ${esc(status)} • Uptime <strong id="uptime-val">${esc(t.uptime || '--')}</strong>`;
    } else if (t.uptime) {
      $('power-line').innerHTML = `AC Power Active • Uptime <strong id="uptime-val">${esc(t.uptime)}</strong>`;
    }
  }

  function applyWeather(w) {
    if (!w) return;
    $('w-temp').textContent = w.tempC != null ? `${Math.round(w.tempC)}°C` : '--°C';
    $('w-cond').textContent = w.condition || 'Sydney';
    $('w-hum').textContent = w.humidity != null ? `Hum ${Math.round(w.humidity)}%` : 'Hum --%';
    $('w-wind').textContent = w.windKmh != null ? `Wind ${Math.round(w.windKmh)} km/h` : 'Wind --';
    if (Array.isArray(w.forecast) && w.forecast.length) {
      $('w-days').innerHTML = w.forecast.slice(0, 3).map((d) =>
        `<div class="weather-day"><b>${esc(d.day)}</b>${Math.round(d.maxC)}°/${Math.round(d.minC)}°</div>`
      ).join('');
    }
  }

  function applyVoiceStatus(mode, transcript) {
    state.voiceMode = mode || 'standby';
    const dot = $('status-dot');
    dot.className = 'status-dot' + (mode === 'processing' ? ' thinking' : mode === 'speaking' ? ' speaking' : mode === 'mic_denied' ? ' error' : '');
    const labels = {
      listening: 'J.A.R.V.I.S. — LISTENING FOR YOUR COMMAND...',
      processing: 'J.A.R.V.I.S. — PROCESSING NEURAL RESPONSE...',
      speaking: 'J.A.R.V.I.S. — SPEAKING...',
      mic_denied: 'MICROPHONE BLOCKED — ALLOW IN WINDOWS PRIVACY',
      standby: 'J.A.R.V.I.S. — LISTENING FOR "HEY JARVIS"',
    };
    $('status-label').textContent = labels[mode] || labels.standby;
    $('voice-caption').textContent = (mode || 'standby').toUpperCase();
    if (transcript) $('command-input').placeholder = transcript;
  }

  function renderDrawer() {
    const box = $('drawer-content');
    const tag = $('drawer-tag');
    if (state.activeTab === 'koi') {
      tag.textContent = 'KOI UNI';
      box.innerHTML = state.koi.map((s) => `<div>▸ ${esc(s)}</div>`).join('');
    } else if (state.activeTab === 'finance') {
      tag.textContent = 'AUD FIN';
      if (!state.finance) {
        box.innerHTML = '<div>▸ Currency: AUD (Default)</div><div>▸ Ask "Hey Jarvis, what is my finance summary?" to sync balances &amp; bills.</div>';
      } else {
        const f = state.finance;
        const bals = Object.entries(f.balances || {}).map(([k, v]) => `${k}: ${v.formatted}`).join(' • ') || 'All settled';
        box.innerHTML = `<div>▸ Income: ${esc(f.formatted?.income || '$0')} | Spend: ${esc(f.formatted?.expense || '$0')}</div><div>▸ Net: ${esc(f.formatted?.net || '$0')} | Pending bills: ${(f.pendingBills || []).length}</div><div>▸ Splits: ${esc(bals)}</div>`;
      }
    } else {
      tag.textContent = 'MEMORY';
      if (!state.memories.length) {
        box.innerHTML = '<div>▸ Encrypted SQLite Memory Vault Active</div><div>▸ 12 Categories • AES-256-GCM Protected</div>';
      } else {
        box.innerHTML = state.memories.slice(0, 6).map((m) => `<div>▸ [${esc(m.category)}] ${esc(m.content)}</div>`).join('');
      }
    }
  }

  // ---------- Confirmation Modal ----------
  function askConfirm(title, body, onYes) {
    $('modal-title').textContent = title;
    $('modal-body').textContent = body;
    state.pendingConfirm = onYes;
    $('confirm-modal').classList.add('open');
  }
  $('modal-cancel').addEventListener('click', () => {
    state.pendingConfirm = null;
    $('confirm-modal').classList.remove('open');
  });
  $('modal-confirm').addEventListener('click', () => {
    const fn = state.pendingConfirm;
    state.pendingConfirm = null;
    $('confirm-modal').classList.remove('open');
    fn?.();
  });

  // ---------- Interactive Wiring ----------
  $('btn-center-mode').addEventListener('click', () => {
    state.centerMode = state.centerMode === 'bust' ? 'core' : 'bust';
  });
  $('btn-exit').addEventListener('click', () => invokeHud({ type: 'close_hud' }));
  $('btn-lock').addEventListener('click', () => {
    askConfirm('LOCK WORKSTATION', 'Lock your Windows 11 PC now?', () => invokeHud({ type: 'lock_pc' }));
  });
  $('voice-trigger').addEventListener('click', () => invokeHud({ type: 'voice_toggle' }));

  $('command-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = $('command-input');
    const text = inp.value.trim();
    if (!text) return;
    inp.value = '';
    applyVoiceStatus('processing', `> ${text}`);
    invokeHud({ type: 'prompt', text });
  });

  document.querySelectorAll('[data-mon]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.mon);
      state.activeMonitor = idx;
      document.querySelectorAll('[data-mon]').forEach((b) => b.classList.toggle('active', Number(b.dataset.mon) === idx));
      invokeHud({ type: 'move_hud', monitor: idx });
    });
  });

  document.querySelectorAll('[data-open]').forEach((btn) => {
    btn.addEventListener('click', () => invokeHud({ type: 'open', target: btn.dataset.open }));
  });
  document.querySelectorAll('[data-cmd]').forEach((btn) => {
    btn.addEventListener('click', () => invokeHud({ type: btn.dataset.cmd }));
  });
  document.querySelectorAll('[data-media]').forEach((btn) => {
    btn.addEventListener('click', () => invokeHud({ type: 'media', action: btn.dataset.media }));
  });
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeTab = btn.dataset.tab;
      document.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === state.activeTab));
      renderDrawer();
    });
  });

  // ---------- Bridge from Tauri / Sidecar ----------
  window.__jarvisHud = (msg) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.kind === 'telemetry') applyTelemetry(msg.data);
    else if (msg.kind === 'weather') applyWeather(msg.data);
    else if (msg.kind === 'voice_status') applyVoiceStatus(msg.mode, msg.transcript);
    else if (msg.kind === 'audio_level') state.audioLevel = Math.max(0.08, Math.min(1, Number(msg.v) || 0.1));
    else if (msg.kind === 'center_mode') state.centerMode = msg.mode === 'core' ? 'core' : 'bust';
    else if (msg.kind === 'finance') { state.finance = msg.data; if (state.activeTab === 'finance') renderDrawer(); }
    else if (msg.kind === 'memories') { state.memories = msg.data || []; if (state.activeTab === 'memory') renderDrawer(); }
    else if (msg.kind === 'monitor') {
      state.activeMonitor = Number(msg.index) || 0;
      document.querySelectorAll('[data-mon]').forEach((b) => b.classList.toggle('active', Number(b.dataset.mon) === state.activeMonitor));
    } else if (msg.kind === 'edge_status' && msg.data) {
      const pill = $('btn-edge-link');
      if (pill) {
        const d = msg.data;
        pill.classList.toggle('online', !!d.connected && !d.paused);
        pill.classList.toggle('paused', !!d.connected && !!d.paused);
        pill.textContent = d.connected
          ? (d.paused ? 'EDGE: PAUSED' : `EDGE: ${d.tabCount || 0} TABS`)
          : 'EDGE: STANDBY';
        pill.title = d.activeTab?.title
          ? `Edge Linked • Active: ${d.activeTab.title}`
          : 'Microsoft Edge Extension Bridge (click to focus Edge)';
      }
    } else if (msg.kind === 'core_health' && msg.data) {
      const pill = $('btn-core-health');
      if (pill) {
        const h = msg.data;
        const eng = String(h.sttEngine || 'local').toUpperCase();
        const toks = Math.round(((h.sessionInTokens || 0) + (h.sessionOutTokens || 0)) / 100) / 10;
        const tokStr = toks >= 0.1 ? ` • ${toks}K` : '';
        pill.classList.toggle('cloud', eng !== 'LOCAL');
        pill.textContent = `STT: ${eng}${tokStr}`;
        pill.title = [
          `Speech Engine: ${eng}${h.lastSttMs ? ` (${h.lastSttMs}ms)` : ''}`,
          `Token Saver: ${h.tokenSaver ? 'ON' : 'OFF'} • Session: ${(h.sessionInTokens || 0).toLocaleString()} in / ${(h.sessionOutTokens || 0).toLocaleString()} out`,
          `Zero-Token Fast Commands: ${h.fastPathCount || 0} • Last Reply: ${h.lastReplyMs || 0}ms`,
          `Sidecar RAM: ${h.sidecarRssMb || 0} MB${h.lowRamVoice ? ' • Low-RAM Voice ON' : ''}`,
        ].join('\n');
      }
    } else if (msg.kind === 'proactive_alert' && msg.data) {
      showProactiveAlert(msg.data);
    }
  };

  let alertTimer = 0;
  function showProactiveAlert(alert) {
    if (!document.body) return;
    let bar = $('jarvis-proactive-alert');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'jarvis-proactive-alert';
      bar.style.cssText = 'position:fixed;top:56px;left:50%;transform:translateX(-50%);z-index:9999;max-width:min(560px,88vw);padding:10px 16px;border-radius:10px;background:rgba(7,17,26,0.94);border:1px solid rgba(0,229,255,0.55);color:#e8fbff;font:600 12px/1.4 "Martian Mono",monospace;box-shadow:0 12px 30px rgba(0,0,0,0.55);display:flex;align-items:center;gap:10px;cursor:pointer;';
      bar.addEventListener('click', () => { bar.style.display = 'none'; });
      document.body.appendChild(bar);
    }
    const sev = String(alert.severity || 'info').toLowerCase();
    bar.style.borderColor = sev === 'warn' || sev === 'high' ? 'rgba(255,152,0,0.8)' : 'rgba(0,229,255,0.55)';
    const title = alert.title ? `[${esc(alert.title)}] ` : '';
    bar.innerHTML = `<span style="color:${sev === 'warn' || sev === 'high' ? '#ff9800' : '#00e5ff'}">▸</span><span>${title}${esc(alert.message || alert.text || 'Proactive update')}</span>`;
    bar.style.display = 'flex';
    clearTimeout(alertTimer);
    alertTimer = setTimeout(() => { if (bar) bar.style.display = 'none'; }, 12_000);
  }

  // ---------- Visibility-Aware Animation & Clock Loops (0% idle CPU when hidden) ----------
  let t0 = performance.now();
  let lastDraw = 0;
  let rafId = 0;
  let clockId = 0;
  function frame(now) {
    rafId = 0;
    if (document.hidden) return;
    if (now - lastDraw < 32) {
      rafId = requestAnimationFrame(frame);
      return;
    }
    lastDraw = now;
    const t = (now - t0) / 1000;
    const target = state.voiceMode === 'speaking' ? 0.55 + 0.3 * Math.abs(Math.sin(t * 9))
      : state.voiceMode === 'listening' ? 0.42 + 0.25 * Math.abs(Math.sin(t * 5))
      : 0.14 + 0.04 * Math.sin(t * 1.5);
    state.audioLevel += (target - state.audioLevel) * 0.12;

    const cc = $('center-canvas');
    if (cc) {
      const { ctx, w, h } = fitCanvas(cc);
      ctx.clearRect(0, 0, w, h);
      if (state.centerMode === 'bust') drawIronManBust(ctx, w, h, t, state.audioLevel, state.voiceMode);
      else drawNeuralCore(ctx, w, h, t, state.audioLevel, state.voiceMode);
    }
    drawVoiceRing(t);
    rafId = requestAnimationFrame(frame);
  }
  function startLoop() {
    if (!rafId && !document.hidden) rafId = requestAnimationFrame(frame);
    if (!clockId && !document.hidden) {
      updateClock();
      clockId = setInterval(() => { if (!document.hidden) updateClock(); }, 1000);
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      if (clockId) { clearInterval(clockId); clockId = 0; }
    } else {
      startLoop();
    }
  });

  renderDrawer();
  startLoop();

  // Ask sidecar for initial live snapshot when running inside Tauri
  invokeHud({ type: 'hud_ready' });
})();

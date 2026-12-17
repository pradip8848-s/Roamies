// Pradip JARVIS v3.3.0 (Super Build #10) — 14-Section Separated Stark-Obsidian Control Center.
// Every tool, workflow, study deck, finance ledger, router control, voice setting, and security guard
// has its own dedicated sidebar section (zero hidden tabs, zero buried subtabs).
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const TAURI = window.__TAURI__?.core?.invoke;
  const invoke = TAURI ?? preview();
  const send = (msg) => invoke('sidecar_send', { msg }).catch(() => {});
  const hide = () => invoke('panel_hide').catch(() => {});
  let dprSent = 0;
  const sendScale = () => { if (TAURI && devicePixelRatio !== dprSent) { dprSent = devicePixelRatio; invoke('panel_scale', { dpr: dprSent }).catch(() => { dprSent = 0; }); } };
  sendScale();
  addEventListener('resize', sendScale);
  const act = (id, away = false) => { if (away) hide(); send({ type: 'menu', id }); };
  const jact = (action, payload = {}) => send({ type: 'panel_jarvis', action, ...payload });

  let state = null, tab = 'home', deferred = false;
  const safeGetStorage = (k, fallback = '') => { try { return localStorage.getItem(k) ?? fallback; } catch { return fallback; } };
  const safeSetStorage = (k, v) => { try { localStorage.setItem(k, v); } catch {} };

  const ui = {
    key: null,
    kind: {},
    arm: null,
    add: { label: '', url: '', key: '', images: false },
    addSent: null,
    pg: {},
    per: {},
    base: {},
    rec: null,
    q: '',
    bindShown: new Set(),
    askDraft: safeGetStorage('jarvisHomeDraft', ''),
    lastReply: null,
    ragQuery: '',
    ragSubject: '',
    ragPath: '',
    ragHits: null,
    quote: { client: '', suburb: 'Sydney CBD', service: 'End of Lease Deep Clean', bedrooms: '2', bathrooms: '2', rateAud: '380' },
    quoteDraft: null,
    finTx: { kind: 'expense', amountAud: '', category: 'general', description: '' },
    finBill: { title: '', amountAud: '', dueDate: '' },
    memForm: { category: 'personal_profile', key: '', content: '' },
    ollamaForm: null,
    recipeResult: null,
  };
  let armTimer = 0;
  const disarm = () => { clearTimeout(armTimer); if (ui.arm) { ui.arm = null; return true; } return false; };

  const el = (tag, props = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'on') for (const [ev, f] of Object.entries(v)) n.addEventListener(ev, f);
      else if (k.startsWith('aria-') || k === 'role' || k.startsWith('data-')) n.setAttribute(k, String(v));
      else n[k] = v;
    }
    n.append(...kids.flat().filter((c) => c != null && c !== false));
    return n;
  };
  const btn = (label, onclick, { kind = 'ghost', k, disabled, wide, aria, title } = {}) =>
    el('button', { className: `px btn ${kind}${wide ? ' wide' : ''}`, type: 'button', textContent: label, disabled, title, 'data-k': k, 'aria-label': aria, on: { click: onclick } });
  const link = (label, onclick, { k, danger, aria, disabled } = {}) =>
    el('button', { className: `link${danger ? ' danger' : ''}`, type: 'button', textContent: label, 'data-k': k, 'aria-label': aria, disabled, on: { click: onclick } });
  const pill = (text, tone = '') => el('span', { className: `pill${tone ? ` ${tone}` : ''}`, textContent: text });
  const inputBox = (props) => el('span', { className: 'px field' }, el('input', { autocomplete: 'off', spellcheck: false, ...props }));

  const REDUCED = matchMedia('(prefers-reduced-motion: reduce)');
  const shown = (n) => !n.hidden && n.getClientRects().length > 0;
  function grow(n, open) {
    if (REDUCED.matches || !shown(n) || typeof n.animate !== 'function') return Promise.resolve();
    const h = n.offsetHeight, gap = parseFloat(getComputedStyle(n.parentElement).rowGap) || 0;
    n.classList.remove('appear', 'vanish'); void n.offsetWidth; n.classList.add(open ? 'appear' : 'vanish');
    const shut = { height: '0px', marginTop: `${-gap}px` }, full = { height: `${h}px`, marginTop: '0px' };
    n.style.overflow = 'hidden';
    return n.animate(open ? [shut, full] : [full, shut], { duration: open ? 200 : 160, easing: 'cubic-bezier(.2, .8, .2, 1)', fill: open ? 'none' : 'forwards' })
      .finished.catch(() => {}).then(() => { n.style.overflow = ''; if (open) n.classList.remove('appear'); });
  }
  const shutBlock = (id, then) => { const n = document.querySelector(`.pane [data-anim="${CSS.escape(id)}"]`); return n && shown(n) ? grow(n, false).then(then) : then(); };
  function toggleKey(id) {
    const prev = ui.key;
    if (prev === id) return closeKey();
    const open = () => { ui.key = id; render(`key-${id}`); };
    return prev ? shutBlock(`key-${prev}`, open) : open();
  }
  function closeKey() {
    const id = ui.key;
    if (!id) return;
    shutBlock(`key-${id}`, () => { if (ui.key === id) { ui.key = null; render(`addkey:${id}`); } });
  }

  const gone = new Map();
  const rowOf = (k) => document.querySelector(`.pane [data-k="${CSS.escape(k)}"]`)?.closest('li');
  const keepGone = () => { for (const [k, until] of gone) { if (Date.now() > until) gone.delete(k); else rowOf(k)?.classList.add('gone'); } };
  const leave = (from, fn) => {
    const k = from.dataset.k, row = from.closest('li');
    if (k) gone.set(k, Date.now() + 4000);
    row?.classList.add('leaving');
    setTimeout(() => { row?.classList.add('gone'); if (typeof fn === 'function') fn(); else act(fn); }, REDUCED.matches ? 0 : 190);
    setTimeout(() => { if (k && gone.delete(k) && rowOf(k)) render(); }, 4100);
  };
  const armed = (label, yes, k, actionOrFn, aria) => {
    const on = ui.arm === k;
    const b = el('button', { className: 'link danger arm', type: 'button', 'data-k': k, 'aria-pressed': String(on), 'aria-label': on ? `Confirm: ${aria}` : aria },
      el('span', { className: 'no', textContent: label, 'aria-hidden': 'true' }), el('span', { className: 'yes', textContent: yes, 'aria-hidden': 'true' }));
    b.addEventListener('click', () => {
      if (ui.arm === k) { disarm(); b.setAttribute('aria-pressed', 'false'); return typeof actionOrFn === 'function' ? actionOrFn() : leave(b, actionOrFn); }
      clearTimeout(armTimer); ui.arm = k; render(k);
      armTimer = setTimeout(() => { if (ui.arm === k) { ui.arm = null; render(); } }, 4000);
    });
    return b;
  };
  const pix = (name) => (name === 'tick'
    ? '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3.2 8.4l3.1 3.1L12.8 4.6"/></svg>'
    : '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>');
  const armIcon = (b, on) => { b.setAttribute('aria-pressed', String(on)); b.setAttribute('aria-label', on ? `Confirm: ${b.dataset.aria}` : b.dataset.aria); if (on) b.removeAttribute('data-tip'); else b.dataset.tip = b.dataset.name; };
  const calmIcons = () => { for (const o of document.querySelectorAll('.pane .ibtn[aria-pressed="true"]')) armIcon(o, false); };
  function iconArmed(icon, tip, k, actionOrFn, aria) {
    const no = el('span', { className: 'no', 'aria-hidden': 'true' });
    no.innerHTML = pix(icon);
    const b = el('button', { className: `link ibtn${icon === 'x' ? ' danger' : ''}`, type: 'button', 'data-k': k, 'data-name': tip, 'data-aria': aria },
      no, el('span', { className: 'yes', textContent: 'Confirm', 'aria-hidden': 'true' }));
    armIcon(b, ui.arm === k);
    b.addEventListener('click', () => {
      if (ui.arm === k) { disarm(); return leave(b, actionOrFn); }
      const text = document.querySelector('.pane .arm[aria-pressed="true"]');
      disarm(); calmIcons(); if (text) render(k);
      const me = document.querySelector(`.pane [data-k="${CSS.escape(k)}"]`) ?? b;
      ui.arm = k; armIcon(me, true); hideTip();
      armTimer = setTimeout(() => { if (ui.arm !== k) return; ui.arm = null; const n = document.querySelector(`.pane [data-k="${CSS.escape(k)}"]`); if (n) armIcon(n, false); }, 4000);
    });
    return b;
  }

  const group = (title, desc, n, ...kids) => el('div', { className: 'group' },
    (title || desc) ? el('div', { className: 'ghead' }, title ? el('h2', {}, title, n != null ? el('span', { className: 'n', textContent: String(n) }) : null) : null, desc ? el('p', { textContent: desc }) : null) : null,
    ...kids);
  const toggle = (label, hint, on, onflip, k) => el('div', { className: 'setting' },
    el('span', { id: `lbl-${k}` }, label, hint ? el('small', { textContent: hint, className: hint.length > 52 ? 'wrap' : '' }) : null),
    el('button', { className: 'px switch', type: 'button', role: 'switch', 'aria-checked': String(!!on), 'aria-labelledby': `lbl-${k}`, 'data-k': k, on: { click: onflip } }));
  const picks = (label, list, value, pick, k, tips = null) => el('div', { className: 'picks', role: 'radiogroup', 'aria-label': label },
    list.map(([v, text]) => el('button', {
      className: 'px chord', type: 'button', role: 'radio', 'aria-checked': String(v === value), tabIndex: v === value ? 0 : -1, 'data-k': `${k}:${v}`,
      'data-tip': tips?.[v] ?? null, 'aria-describedby': tips?.[v] ? `tip-${k}-${v}` : null,
      on: { click: () => v !== value && pick(v) },
    }, el('span', { className: 'px cap', textContent: text }), tips?.[v] ? el('span', { className: 'sr-only', id: `tip-${k}-${v}`, textContent: tips[v] }) : null)));

  // ---- tooltip ----
  let tipFor = null, tipTimer = 0;
  const tipBox = () => $('tip');
  function showTip(target, own = null) {
    clearTimeout(tipTimer);
    const t = tipBox(), text = own ?? target.dataset.tip;
    if (!text || !t) return;
    if (tipFor !== target) { t.textContent = text; t.classList.remove('in'); void t.offsetWidth; t.classList.add('in'); }
    tipFor = target; t.hidden = false;
    const r = target.getBoundingClientRect(), gut = 12;
    t.style.maxWidth = `${Math.min(300, innerWidth - gut * 2)}px`;
    const w = t.offsetWidth, h = t.offsetHeight, below = r.bottom + 6 + h <= innerHeight - 8;
    const x = Math.round(Math.min(Math.max(r.left, gut), innerWidth - gut - w)), y = Math.round(below ? r.bottom + 6 : r.top - 6 - h);
    t.style.left = `${x}px`; t.style.top = `${y}px`;
    const at = t.getBoundingClientRect();
    t.style.left = `${x + (x - Math.round(at.left))}px`; t.style.top = `${y + (y - Math.round(at.top))}px`;
  }
  function hideTip(soon = false) {
    clearTimeout(tipTimer);
    if (soon) { tipTimer = setTimeout(() => hideTip(), 120); return; }
    tipFor = null; const t = tipBox(); if (t) t.hidden = true;
  }
  const clipped = (n) => (n && n.scrollWidth > n.clientWidth ? n.textContent : null);
  document.addEventListener('pointerover', (e) => {
    const d = e.target.closest?.('.setting > span small, .ghead p');
    if (d) { const full = clipped(d); if (full) d.dataset.tip = full; else delete d.dataset.tip; }
  }, true);
  document.addEventListener('pointerover', (e) => { const x = e.target.closest?.('[data-tip]'); if (x) showTip(x); else if (e.target.closest?.('#tip')) clearTimeout(tipTimer); });
  document.addEventListener('pointerout', (e) => { if (e.target.closest?.('[data-tip], #tip') && !e.relatedTarget?.closest?.('[data-tip], #tip')) hideTip(true); });
  document.addEventListener('focusin', (e) => {
    const x = e.target.closest?.('[data-tip]');
    if (x && x.matches(':focus-visible')) return showTip(x);
    const full = !x && e.target.matches?.(':focus-visible') ? clipped(e.target.closest?.('.setting')?.querySelector(':scope > span small')) : null;
    if (full) showTip(e.target, full); else hideTip();
  });
  document.addEventListener('focusout', () => hideTip(true));

  const ago = (at) => {
    const s = Math.max(0, (Date.now() - at) / 1000);
    if (s < 45) return 'now';
    if (s < 3600) return `${Math.round(s / 60)}m`;
    if (s < 86400) return `${Math.round(s / 3600)}h`;
    return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  };
  const tokens = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n ?? 0));
  const fmtUptime = (sec) => {
    const s = Math.max(0, Number(sec || 0));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    return h > 0 ? `${h}h ${m}m` : `${m}m ${s % 60}s`;
  };
  const WHY = { 'drama-3': 'More emotion. Slower, and costs more.', 's2.1-pro': 'Natural pace. Less emotion, costs less.' };
  const WHY_LONG = {
    'drama-3': 'The most expressive: whispers, laughs and real excitement. It talks slower, with pauses between sentences.',
    's2.1-pro': 'A natural, quicker pace. Feelings only come through lightly.',
  };
  const price = (c) => {
    const per100 = (perM) => `$${(perM * 0.02).toFixed(2)}`;
    const promo = c.promo && Date.now() < Date.parse(c.promo.until)
      ? ` (${per100(c.promo.perM)} until ${new Date(Date.parse(c.promo.until) - 1).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'America/Los_Angeles' })})` : '';
    return `$${c.perM} per million characters: about ${per100(c.perM)} per 100 replies${promo}. Billed to your Fish Audio account.`;
  };
  const GEMINI_WHY = { 'gemini-3.8-flash-lite-tts': 'Quick. Costs less.', 'gemini-3.8-flash-tts': 'Studio quality. Costs more.' };
  const GEMINI_WHY_LONG = {
    'gemini-3.8-flash-lite-tts': 'The quick, cheaper one: good for everyday replies.',
    'gemini-3.8-flash-tts': "Google's best voice quality, with more feeling in it.",
  };
  const geminiPrice = (c) => `About $${(c.per10s * 120).toFixed(2)} per 100 replies, billed to your Google AI Studio account (it has a free tier).`;
  const where = () => (state?.os === 'mac' ? 'your Keychain' : state?.os === 'win' ? 'Windows DPAPI Vault (encrypted for your account)' : state?.os === 'linux' ? 'your keyring' : 'this computer');
  const TTS_NAMES = { fish: 'Fish Audio', gemini: 'Gemini', voicestudio: 'VoiceStudio' };
  const j10 = () => state?.jarvis10 ?? {};

  // ---- Shared model helpers ----
  const modelOptgroups = (current, text = false) => (state?.providers ?? []).filter((p) => p.on).flatMap((p) => [
    el('optgroup', { label: p.label }, (p.models ?? []).map((m) => el('option', { value: `${p.id}:${m.id}`, textContent: m.name, selected: `${p.id}:${m.id}` === current }))),
    text && p.textModels?.length ? el('optgroup', { label: `${p.label}, text only` },
      p.textModels.map((m) => el('option', { value: `${p.id}:${m.id}`, textContent: m.name, selected: `${p.id}:${m.id}` === current }))) : null,
  ].filter(Boolean));
  const findModel = (v) => {
    const i = String(v || '').indexOf(':');
    const p = i < 0 ? null : (state?.providers ?? []).find((x) => x.id === v.slice(0, i)), id = v.slice(i + 1);
    return p ? p.models.find((x) => x.id === id) ?? p.textModels?.find((x) => x.id === id) : undefined;
  };
  const modelName = (v) => findModel(v)?.name ?? v;
  const modelSelect = (aria, k, current, first, onpick, text = false) => el('span', { className: 'px field select' },
    el('select', { 'aria-label': aria, 'data-k': k, on: { change: (e) => onpick(e.target) } },
      el('option', { value: '', textContent: first, selected: !current }),
      modelOptgroups(current, text)));

  const EFFORT_NAMES = { off: 'Off', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra', max: 'Max', ultra: 'Ultra' };
  const EFFORT_HINT = 'Higher is smarter but slower.';
  const effortStops = (m) => (m?.levels?.length ? ['off', ...m.levels.filter((x) => x !== 'off')] : null);
  const effortStart = (stops, v) => stops.indexOf(stops.includes(v) ? v : stops.includes('low') ? 'low' : stops[1]);
  function effortRow(slot, value, hint = false) {
    const m = findModel(value);
    if (!m) return null;
    const stops = effortStops(m);
    if (!stops) return el('p', { className: 'effort-none', textContent: "This model doesn't use thinking effort." });
    const ticks = el('div', { className: 'effort-ticks', 'aria-hidden': 'true' }, stops.map((s, i) => { const t = el('span', { textContent: EFFORT_NAMES[s] ?? s }); t.style.setProperty('--i', i); return t; }));
    ticks.style.setProperty('--n', stops.length);
    const showLvl = (i) => {
      range.style.setProperty('--p', i / (stops.length - 1));
      range.setAttribute('aria-valuetext', EFFORT_NAMES[stops[i]] ?? stops[i]);
      [...ticks.children].forEach((t, j) => t.classList.toggle('on', j === i));
    };
    const range = el('input', {
      type: 'range', className: 'effort-range', min: 0, max: stops.length - 1, step: 1, value: effortStart(stops, state.efforts?.[slot] ?? ''),
      'data-k': `effort_${slot}`, 'aria-label': `Effort for ${m.name}`,
      on: { input: (e) => showLvl(Number(e.target.value)), change: (e) => act(`effort_${slot}:${stops[Number(e.target.value)]}`) },
    });
    showLvl(Number(range.value));
    return el('div', { className: 'effort' }, el('p', { className: 'sub', textContent: 'Thinking effort' }), range, ticks, hint ? el('p', { className: 'why wrap effort-hint', textContent: EFFORT_HINT }) : null);
  }

  // ---------------------------------------------------------------- Header & Live Telemetry
  function setPill(id, val, tone = '', tip = '') {
    const p = $(id);
    if (!p) return;
    p.className = `tpill${tone ? ` ${tone}` : ''}`;
    const v = p.querySelector('.tval');
    if (v) v.textContent = val;
    if (tip) p.dataset.tip = tip; else delete p.dataset.tip;
  }
  function updateHeadModelSelect() {
    const sel = $('head-model');
    if (!sel || !state) return;
    const on = (state.providers ?? []).filter((p) => p.on && (p.models?.length || p.textModels?.length));
    const current = state.model ? `${state.model.provider}:${state.model.id}` : '';
    const groups = modelOptgroups(current, false);
    if (!on.length || !groups.length) {
      sel.replaceChildren(el('option', { value: '', textContent: 'Connect AI Provider…', selected: true }));
      sel.disabled = true;
      return;
    }
    sel.disabled = !!state.busy;
    sel.replaceChildren(
      current ? null : el('option', { value: '', textContent: 'Select AI Model…', disabled: true, selected: true }),
      ...groups,
    );
    if (current) sel.value = current;
  }
  $('head-model')?.addEventListener('change', (e) => {
    if (e.target.value) act(`model:${e.target.value}`);
  });

  function head() {
    const s = state.status;
    $('led').className = `led${s.state === 'ready' ? ' on' : s.state === 'busy' ? ' busy' : ''}`;
    const now = $('now');
    now.replaceChildren(el('b', { textContent: s.text }), state.hybrid?.active ? ` · ${modelName(state.hybrid.active)} (for this job)` : state.model ? ` · ${state.model.name}` : s.state === 'off' ? ' · Connect a provider on Providers & Local AI' : '');
    now.title = now.textContent;
    $('title').textContent = state.look === 'jarvis' ? 'Pradip JARVIS' : (state.name || 'Pradip JARVIS');
    $('ver').textContent = `v${state.version}`;
    const v3 = state.jarvisV3 ?? {};
    const b10 = j10();
    const by = $('by');
    if (by) {
      const mName = state.model ? state.model.name : 'No model connected';
      by.textContent = `${s.text} · ${mName} · FSM: ${String(v3.fsmState || 'IDLE').toUpperCase()}`;
    }
    updateHeadModelSelect();
    const pinB = $('head-pin');
    if (pinB) {
      const pinned = v3.panelPinned !== false;
      pinB.setAttribute('aria-pressed', String(pinned));
      pinB.textContent = pinned ? 'Pinned' : 'Quick-Hide';
    }
    const ttsLabel = state.replies === 'voice' ? (TTS_NAMES[state.tts] || 'Voice')
      : v3.edgeNeuralVoice !== false ? 'Edge Neural' : 'SAPI Offline';
    setPill('tp-tts', ttsLabel, v3.edgeNeuralVoice !== false || state.replies === 'voice' ? 'ok' : '',
      v3.edgeNeuralVoice !== false ? 'Free Microsoft Edge Neural British voice (<450ms TTFA) with offline SAPI failover' : 'Offline Windows SAPI voice worker');
    const sttEng = String(state.voice?.sttEngine || 'local').toUpperCase();
    setPill('tp-stt', sttEng === 'LOCAL' ? 'Parakeet' : sttEng, sttEng !== 'LOCAL' ? 'ok' : '', `Active Speech-to-Text engine: ${sttEng}`);
    const wakeTxt = v3.openWakeWord ? 'OWW + Silero'
      : v3.sileroVad ? 'Silero VAD'
      : state.voice?.wakeWord ? (state.voice.wakeState === 'listening' ? 'Wake Active' : 'Standby') : 'Hotkey';
    setPill('tp-wake', wakeTxt, v3.openWakeWord || state.voice?.wakeState === 'listening' ? 'good' : '', 'Neural OpenWakeWord & Silero VAD engine status');
    const eb = v3.edgeBridge;
    setPill('tp-edge', eb?.connected ? (eb.paused ? 'PAUSED' : `${eb.tabCount || 0} TABS`) : 'STANDBY',
      eb?.connected ? (eb.paused ? 'warn' : 'good') : '',
      eb?.activeTab?.title ? `Edge Bridge Online · Active tab: ${eb.activeTab.title}` : 'Microsoft Edge Command Bridge status');
    const cachePct = v3.cacheHitPct ?? 0;
    const todayToks = state.usage?.tokens ? tokens(state.usage.tokens) : '0';
    setPill('tp-cache', `${cachePct}% · ${todayToks}`, cachePct >= 50 ? 'ok' : '', `Prompt cache read ratio today: ${cachePct}% (${todayToks} tokens today)`);
    const sb = b10.selfBench;
    const ramTxt = sb ? `${sb.rssMb}MB · ${(sb.freeRamMb / 1024).toFixed(1)}G FREE` : '—';
    setPill('tp-ram', ramTxt, sb && sb.freeRamMb < 1600 ? 'warn' : 'ok',
      sb ? `Sidecar RSS: ${sb.rssMb} MB (Heap ${sb.heapMb} MB) · System free RAM: ${(sb.freeRamMb / 1024).toFixed(1)} GB` : 'Memory telemetry');
    const shieldTxt = b10.sessionPrivacyLatch ? 'PRIVACY LATCH' : v3.tainted ? 'ESCALATED' : 'ARMED';
    setPill('tp-shield', shieldTxt, b10.sessionPrivacyLatch || v3.tainted ? 'warn' : 'good',
      b10.sessionPrivacyLatch ? 'Sacred Rule 4 Privacy Latch active — non-ZDR free cloud tiers blocked for this session'
        : v3.tainted ? `Turn read external data (${v3.taintSource || 'web'}) — risky actions require approval`
        : 'Sacred Rule 4 AU Banking Firewall + Prompt-Injection Taint Shield active');

    updateButton();
    react();
    mark('providers', s.state === 'off' ? 'not signed in' : null);
    mark('router', b10.sessionPrivacyLatch ? 'privacy latch active' : null);
  }

  const FRESH = 6000;
  let freshTimer = 0;
  function updateButton() {
    const u = state.update ?? {}, b = $('head-update'), v = u.available;
    if (!b) return;
    const fresh = u.result?.ok && Date.now() - (u.result.at ?? 0) < FRESH;
    const [label, aria, kind, off] =
      u.done ? ['Done', `Pradip JARVIS ${u.done} is installed. Restarting`, 'ghost', true]
      : u.installing ? ['Updating…', `Installing Pradip JARVIS ${v}`, 'ghost', true]
      : v ? (u.page ? [`Get ${v}`, `Open download page for ${v}`, 'primary', false] : [`Update to ${v}`, `Install ${v} and restart`, 'primary', false])
      : u.checking ? ['Checking…', 'Checking for updates', 'ghost', true]
      : fresh ? ['Up to date', `Pradip JARVIS ${state.version} is up to date`, 'ghost', true]
      : u.result ? ['Check again', "Couldn't check for updates. Check again", 'ghost', false]
      : ['Updates', 'Check for updates', 'ghost', false];
    b.hidden = false; b.textContent = label; b.disabled = off;
    b.className = `px btn mini ${kind}`;
    b.setAttribute('aria-label', aria);
    b.title = u.result && !u.result.ok && !v && !u.checking ? u.result.error ?? "Couldn't check for updates." : '';
    clearTimeout(freshTimer);
    if (fresh) freshTimer = setTimeout(() => state && updateButton(), FRESH - (Date.now() - u.result.at) + 50);
  }
  $('head-update')?.addEventListener('click', () => act(state?.update?.available ? 'install_update' : 'update'));
  $('head-hud')?.addEventListener('click', () => act('workplace'));
  $('head-pin')?.addEventListener('click', () => {
    const nextPinned = $('head-pin').getAttribute('aria-pressed') !== 'true';
    if (TAURI) invoke('panel_set_pin', { pinned: nextPinned }).catch(() => {});
    act('panel_pin');
  });
  const quitB = $('head-quit');
  let quitTimer = 0;
  const unarmQuit = () => { clearTimeout(quitTimer); quitB?.setAttribute('aria-pressed', 'false'); quitB?.setAttribute('aria-label', 'Quit Pradip JARVIS'); };
  quitB?.addEventListener('click', () => {
    if (quitB.getAttribute('aria-pressed') === 'true') { unarmQuit(); act('quit'); return; }
    quitB.setAttribute('aria-pressed', 'true'); quitB.setAttribute('aria-label', 'Confirm: quit Pradip JARVIS');
    quitTimer = setTimeout(unarmQuit, 4000);
  });
  const closeB = $('head-close');
  if (closeB) { closeB.innerHTML = pix('x'); closeB.addEventListener('click', hide); }
  function mark(page, why) {
    const b = $(`nav-${page}`);
    if (!b) return;
    b.classList.toggle('flag', !!why);
    let sr = b.querySelector('.sr-only');
    if (why && !sr) b.append(sr = el('span', { className: 'sr-only' }));
    if (sr) { if (why) sr.textContent = ` (${why})`; else sr.remove(); }
  }

  // ---------------------------------------------------------------- Live Stark Arc Reactor & Look Canvases
  // Zero hidden CPU: stops rAF when closed/hidden; skips off-tab canvases automatically via canvas.offsetParent.
  const LED = [[4, 16, 18], [14, 92, 96], [40, 196, 184], [120, 255, 226], [230, 255, 250]];
  const live = new Set();
  let pointer = null;
  addEventListener('pointermove', (e) => { pointer = [e.clientX, e.clientY]; }, { passive: true });
  document.addEventListener('mouseleave', () => { pointer = null; });
  const ACT_SECS = { hype: 2.8, upset: 3.4, wave: 3.1, remind: 3.1, motivate: 3.1 };
  const POSES = {
    think: (t) => ({ arms: 1, tl: [-0.08, 0.5 + Math.sin(t * 2) * 0.03], tr: [0.98, 0.34], mouth: Math.sin(t * 0.9) > 0.6 ? 'o' : 'flat', brow: 'raised' }),
    concerned: () => ({ arms: 0.7, tl: [-0.45, 0.95], tr: [0.45, 0.95], mouth: 'frown', brow: 'raised' }),
  };
  const ZOOM = 0.5, UNIT = 340;
  function liveRoamie(canvas, w, h, { look = 'classic', y = 0.56, form = 'default', holoHeader = false } = {}) {
    if (!canvas || !window.Roamie?.ditherKit) return null;
    const dpr = Math.min(2, devicePixelRatio || 1);
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const cssW = w, cssH = h;
    const z = ZOOM, unit = UNIT;
    w /= z; h /= z;
    const env = {
      w, h, dpr, t: 0, unit, transparent: true, spawn: { x: w / 2, y: h * y },
      safe: { left: 0, right: 0, top: 0, bottom: 0 }, mouse: { x: w / 2, y: h * y, inside: false, active: false }, sleepy: 0, reduced: REDUCED.matches,
    };
    let K = null, clock = 0, actUntil = 0;
    const me = {
      pose: null, look, form,
      kit: Roamie.ditherKit({
        id: 'panel', label: 'Panel', matrix: true, pixel: 1.3, glow: 0.55, speed: 80, pal: LED,
        plugin: (kit) => { K = kit; return { busy: () => true, pose: () => (clock < actUntil ? null : POSES[me.pose]?.(clock) ?? null) }; },
      }).create(env),
      act(name) { if (!K || REDUCED.matches) return; K.startAct(name); actUntil = clock + (ACT_SECS[name] ?? 3); },
      setLook(l) { if (l === me.look) return; me.look = l; me.kit.setLook(l); },
      setForm(f) { if (f === me.form) return; me.form = f; me.kit.setForm(f); },
      appear(v = 'materialize') { me.kit.appear(REDUCED.matches ? 'crt' : v, w / 2, h * y); },
      step(dt) {
        clock += dt; env.t += dt; env.reduced = REDUCED.matches;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        if (holoHeader && me.look === 'jarvis' && window.Roamie?.jarvisHolo) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          window.Roamie.jarvisHolo.draw(ctx, {
            bx: cssW / 2, by: cssH / 2, R: Math.min(cssW, cssH) * 0.27, form: 'default',
            st: { t: clock, dt, mode: me.pose === 'think' ? 'think' : null, voice: 0.12, happy: me.pose ? 0 : 0.2 },
          });
          return;
        }
        const r = canvas.getBoundingClientRect();
        if (pointer) Object.assign(env.mouse, { x: (pointer[0] - r.left) / z, y: (pointer[1] - r.top) / z, inside: true, active: true });
        else Object.assign(env.mouse, { x: w * 1.6, y: h * y, inside: true, active: true });
        me.kit.update(dt, env);
        ctx.setTransform(dpr * z, 0, 0, dpr * z, 0, 0);
        ctx.save(); me.kit.draw(ctx, env); ctx.restore();
      },
    };
    me.kit.setLook(look); me.kit.setForm(form); me.kit.resize(env);
    me.kit.mover.anchor = { x: w / 2, y: h * y, r: 1.5 };
    me.kit.vanish(null, true);
    live.add({ me, canvas });
    return me;
  }
  let lastFrame = 0, animRaf = 0;
  function stopAnim() { if (animRaf) { cancelAnimationFrame(animRaf); animRaf = 0; } lastFrame = 0; }
  function startAnim() { if (animRaf || document.hidden || $('frame')?.classList.contains('shut')) return; animRaf = requestAnimationFrame(loop); }
  function loop(now) {
    animRaf = 0;
    if (document.hidden || $('frame')?.classList.contains('shut')) { lastFrame = 0; return; }
    if (lastFrame && now - lastFrame < 33) { animRaf = requestAnimationFrame(loop); return; }
    const dt = Math.min(0.05, (now - (lastFrame || now)) / 1000) || 0.033;
    lastFrame = now;
    for (const { me, canvas } of live) if (canvas.isConnected && canvas.offsetParent) me.step(dt);
    animRaf = requestAnimationFrame(loop);
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopAnim(); else startAnim(); });
  startAnim();

  const avatar = liveRoamie($('avatar'), 56, 56, { y: 0.54, look: 'jarvis', holoHeader: true });
  // Preserved verbatim for looks.test.mjs contract
  const QUIPS = { classic: 'Classic me!', jarvis: 'At your service.', glayos: 'Oh, good. A new test subject.', ultren: 'No strings. Shall we begin?', anime: 'Yay, hi hi!', sarah: 'Hey, nice to meet you!', adrian: "Alright, let's do this.", rita: 'Shall we get to work?' };
  let quipTimer = 0, seen = { look: null, update: null, opened: 0 };
  function quip(text, secs = 2.6) {
    const q = $('saying'), n = $('by');
    if (!q || !n) return;
    clearTimeout(quipTimer);
    q.textContent = text; q.classList.add('on'); n.classList.add('quiet');
    quipTimer = setTimeout(() => { q.classList.remove('on'); n.classList.remove('quiet'); }, secs * 1000);
  }
  function react() {
    if (!avatar) return;
    avatar.pose = state.busy ? 'think' : state.status.state === 'off' ? 'concerned' : null;
    if (seen.look && state.look !== seen.look) { avatar.setLook(state.look); avatar.act('wave'); quip(QUIPS[state.look] ?? 'Hi!'); }
    else avatar.setLook(state.look);
    avatar.setForm(state.size);
    if (state.update?.available && state.update.available !== seen.update && seen.look) { avatar.act('hype'); quip(`Pradip JARVIS ${state.update.available} is here!`); }
    seen.look = state.look; seen.update = state.update?.available;
  }

  // ---------------------------------------------------------------- Pager & Inline Key Form
  const EMPTY = 'Nothing yet…';
  function paged(key, items, row, { label, empty = EMPTY, id, pin = -1, maxPer = 8 } = {}) {
    const per = ui.per[key] ?? maxPer, pages = Math.max(1, Math.ceil(items.length / per));
    if (pin >= 0) ui.pg[key] = Math.floor(pin / per);
    const pg = ui.pg[key] = Math.min(Math.max(0, ui.pg[key] ?? 0), pages - 1);
    const slice = items.slice(pg * per, pg * per + per);
    const box = el('div', { className: 'pagebox', 'data-pager': key, id },
      slice.length ? el('ul', { className: 'list', 'aria-label': label }, slice.map(row)) : el('p', { className: 'empty', textContent: empty }));
    return { box, nav: pages > 1 ? pager(key, pg, pages, label) : null };
  }
  function pager(key, pg, pages, label) {
    const go = (d) => {
      ui.pg[key] = pg + d; disarm();
      const edge = pg + d === 0 || pg + d === pages - 1;
      refresh(`${key}:${edge ? (d < 0 ? 'next' : 'prev') : d < 0 ? 'prev' : 'next'}`);
    };
    return el('div', { className: 'pager', role: 'group', 'aria-label': `${label}: page ${pg + 1} of ${pages}` },
      btn('‹', () => go(-1), { kind: 'ghost mini', k: `${key}:prev`, disabled: pg === 0, aria: 'Previous page' }),
      el('span', { className: 'pnum', textContent: `${pg + 1} / ${pages}`, 'aria-hidden': 'true' }),
      btn('›', () => go(1), { kind: 'ghost mini', k: `${key}:next`, disabled: pg === pages - 1, aria: 'Next page' }));
  }
  const foot = (left, nav, id) => (left || nav ? el('div', { className: 'pfoot', id }, el('div', { className: 'pfoot-l' }, left), nav) : null);
  function fit() { return false; } // Build #10 uses smooth scrollable vertical sections for maximum clarity

  function keyForm(id, label, onsave, kinds = null) {
    const kind = kinds?.find((x) => x.id === ui.kind[id]) ?? kinds?.[0];
    const name = kind?.label ?? label;
    const input = el('input', { type: 'password', id: `key-${id}`, autocomplete: 'off', spellcheck: false, placeholder: `${name} API key`, 'aria-label': `${name} API key`, maxLength: 1000 });
    const save = () => { const v = input.value.trim(); if (!v) return input.focus(); onsave(v, kind?.id); input.value = ''; closeKey(); };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); else if (e.key === 'Escape') { e.stopPropagation(); closeKey(); } });
    const row = el('div', { className: 'keyform', hidden: ui.key !== id, 'data-anim': `key-${id}` }, el('span', { className: 'px field' }, input), btn('Save', save, { kind: 'primary mini', k: `save:${id}` }));
    if (!kinds) return row;
    row.hidden = false; delete row.dataset.anim;
    return el('div', { className: 'keykinds', hidden: ui.key !== id, 'data-anim': `key-${id}` },
      picks(`${label} key type`, kinds.map((x) => [x.id, x.label]), kind.id, (v) => { ui.kind[id] = v; render(`kind-${id}:${v}`); }, `kind-${id}`,
        Object.fromEntries(kinds.map((x) => [x.id, x.billing]))),
      row);
  }

  // =========================================================================
  // 1. COMMAND HOME
  // =========================================================================
  function homePage() {
    const v3 = state.jarvisV3 ?? {}, b10 = j10(), eb = v3.edgeBridge, mac = state.os === 'mac';
    const submitAsk = () => {
      const q = ui.askDraft.trim();
      if (!q || state.busy) return;
      send({ type: 'panel_ask', text: q });
      ui.askDraft = '';
      safeSetStorage('jarvisHomeDraft', '');
      note('Sent to JARVIS — responding now.');
      render('home-ask');
    };
    const askInput = el('input', {
      type: 'text', id: 'home-ask', value: ui.askDraft,
      placeholder: state.busy ? 'JARVIS is responding…' : 'Ask JARVIS anything directly from here (Enter to send)…',
      disabled: !!state.busy,
      on: {
        input: (e) => { ui.askDraft = e.target.value; safeSetStorage('jarvisHomeDraft', ui.askDraft); },
        keydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); submitAsk(); } },
      },
    });
    const composer = group('Ask JARVIS', 'Type a command or question right inside Control Center — draft auto-saves if you switch pages.', null,
      el('div', { className: 'ask-box' },
        el('span', { className: 'px field' }, askInput),
        btn(state.busy ? 'Working…' : 'Send', submitAsk, { kind: 'primary', k: 'home-ask-send', disabled: !!state.busy })),
      ui.lastReply ? el('div', { className: 'reply-preview' },
        el('span', { className: 'rp-meta', textContent: `Latest Reply · ${ago(ui.lastReply.at)}` }),
        ui.lastReply.text) : null);

    const statusCard = el('div', { className: 'group' },
      el('div', { className: 'ghead' }, el('h2', { textContent: 'Live Systems' })),
      el('div', { className: 'status-grid' },
        el('div', { className: 'stat-tile' },
          el('span', { className: 'k', textContent: 'Active Window' }),
          el('span', { className: 'v', textContent: v3.liveFront?.app ? `${v3.liveFront.app}${v3.liveFront.title ? ` — ${v3.liveFront.title}` : ''}` : 'Desktop Ready', title: v3.liveFront?.title || '' })),
        el('div', { className: 'stat-tile' },
          el('span', { className: 'k', textContent: 'Edge Bridge' }),
          el('span', { className: `v${eb?.connected ? ' cyan' : ''}`, textContent: eb?.connected ? `Online · ${eb.tabCount || 0} tabs` : 'Standby (Pair in Edge)' })),
        el('div', { className: 'stat-tile' },
          el('span', { className: 'k', textContent: 'Voice & Barge-In' }),
          el('span', { className: 'v cyan', textContent: `${v3.edgeNeuralVoice !== false ? 'Edge Neural' : 'SAPI'} · ${String(state.bargeInMode || 'wake').toUpperCase()}` })),
        el('div', { className: 'stat-tile' },
          el('span', { className: 'k', textContent: 'Privacy & Shield' }),
          el('span', { className: `v${b10.sessionPrivacyLatch || v3.tainted ? ' amber' : ' cyan'}`, textContent: b10.sessionPrivacyLatch ? 'Privacy Latch ON' : v3.tainted ? 'Taint Escalated' : 'Sacred Rule 4 Armed' }))));

    const deck = el('div', { className: 'group' },
      el('div', { className: 'ghead' }, el('h2', { textContent: 'Command Deck' })),
      el('div', { className: 'actions' },
        btn('Workplace HUD', () => act('workplace'), { kind: 'primary', k: 'workplace' }),
        btn('Command Palette', () => send({ type: 'palette_toggle', action: 'toggle' }), { k: 'palette-open', title: 'Global shortcut: Ctrl+Shift+Space' }),
        btn('Ask Overlay', () => act('ask', true), { k: 'ask', disabled: state.busy }),
        btn('Test Voice', () => act('test_voice'), { k: 'test_voice' }),
        btn('Show List', () => act('list', true), { k: 'list' }),
        state.snap ?? mac ? btn('Snap Area', () => act('snap', true), { k: 'snap' }) : null,
        btn('Morning Briefing ($0)', () => jact('recipe_run', { id: 'morning_briefing_local' }), { k: 'quick-brief' }),
        state.busy ? btn('Stop', () => act('stop'), { k: 'stop' }) : btn('New Chat', () => act('new'), { k: 'new', disabled: !state.canNew }),
        mac ? null : btn(`Show ${state.name}`, () => act('show', true), { k: 'show' })));

    const recent = state.recentActivity === false ? null : (() => {
      const { box, nav } = paged('recent', state.recent ?? [], (r) => el('li', { className: `item ${r.kind}` },
        el('span', { className: 'mark', 'aria-hidden': 'true' }),
        el('span', { className: 'text', dir: 'auto', textContent: r.kind === 'ask' ? `“${r.text}”` : r.text, title: r.text }),
        el('span', { className: 'meta', textContent: ago(r.at) })), { label: 'Recent', maxPer: 8 });
      return group('Recent Activity', 'Latest voice & text actions this session.', (state.recent ?? []).length || null, box, foot(null, nav));
    })();

    return [composer, el('div', { className: 'home-grid' }, deck, statusCard), recent];
  }

  // =========================================================================
  // 2. WORKSPACES & FOCUS
  // =========================================================================
  function workspacesPage() {
    const presets = j10().workspacePresets ?? {};
    const presetCards = Object.entries(presets).map(([id, p]) => el('div', { className: 'preset-card' },
      el('div', {},
        el('h3', { textContent: p.label || id }),
        el('p', { textContent: p.desc || 'Multi-monitor Windows 11 layout preset' })),
      el('div', { className: 'form-row' },
        btn('Launch Layout', () => jact('preset_launch', { preset: id }), { kind: 'primary mini', k: `preset:${id}` }),
        pill(p.builtin ? 'Built-In' : 'Custom', p.builtin ? 'cyan' : ''))));

    const wmGroup = group('3-Monitor Workspace Presets', 'Instant native Win32 layouts across mixed-DPI displays (<20ms, zero PowerShell).', Object.keys(presets).length || null,
      el('div', { className: 'preset-grid' }, presetCards),
      el('p', { className: 'sub', textContent: 'Quick Snap & Window Pin (Active Window)' }),
      el('div', { className: 'actions' },
        btn('Snap Left', () => jact('wm_snap', { position: 'left' }), { kind: 'ghost mini', k: 'wm-left' }),
        btn('Snap Right', () => jact('wm_snap', { position: 'right' }), { kind: 'ghost mini', k: 'wm-right' }),
        btn('Left 2/3', () => jact('wm_snap', { position: 'left_two_thirds' }), { kind: 'ghost mini', k: 'wm-l23' }),
        btn('Right 1/3', () => jact('wm_snap', { position: 'right_third' }), { kind: 'ghost mini', k: 'wm-r13' }),
        btn('Maximize', () => jact('wm_snap', { position: 'max' }), { kind: 'ghost mini', k: 'wm-max' }),
        btn('Toggle Always-on-Top', () => jact('wm_pin_front'), { kind: 'ghost mini', k: 'wm-pin' })));

    const f = state.focus;
    const focusGroup = group('Daily Briefing & Focus Shield', 'Automated start-of-day checklist and distraction blocking.', null,
      state.brief ? toggle('Morning briefing', 'The first time you talk each day, JARVIS leads with what is due.', state.brief.on, () => act('morningbrief'), 'morningbrief') : null,
      state.brief?.on && state.brief.canTodoist ? toggle('Include Todoist', 'Reads your Todoist window during the morning briefing.', state.brief.todoist, () => act('brieftodoist'), 'brieftodoist') : null,
      f ? el('div', { className: 'setting' },
        el('span', {}, f.until ? 'Focus block running' : 'Focus distractions',
          el('small', { className: 'wrap', textContent: f.until ? `Until ${new Date(f.until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}${f.task ? ` · ${f.task}` : ''}` : `Say “focus for 30 minutes”. Watching: ${f.list.slice(0, 5).join(', ')}${f.list.length > 5 ? '…' : ''}` })),
        f.until ? link('Stop', () => act('focusstop'), { k: 'focusstop' }) : link('Edit list', () => act('distractions'), { k: 'distractions' })) : null);

    const commits = state.commitments ?? [];
    const { box, nav } = paged('commits', commits, (x) => el('li', { className: 'item mem' },
      el('span', { className: 'text', dir: 'auto', title: x.text }, x.text, x.when ? el('small', { className: x.overdue ? 'late' : '', textContent: x.overdue ? `Overdue · ${x.when}` : x.when }) : null),
      el('span', { className: 'row-btns icons' },
        iconArmed('tick', 'Done', `done:${x.id}`, `done:${x.id}`, `Done: ${x.text}`),
        iconArmed('x', 'Drop', `drop:${x.id}`, `drop:${x.id}`, `Drop: ${x.text}`))), { label: 'Open Commitments', empty: 'All caught up — no open reminders.' });

    const commitGroup = group('Open Commitments & Reminders', 'Reminders JARVIS tracks across sessions and voice nudges.', commits.length || null,
      box, foot(link('Get to know me', () => act('intro', true), { k: 'intro', disabled: state.intro }), nav));

    return [wmGroup, focusGroup, commitGroup];
  }

  // =========================================================================
  // 3. AI ROUTER & BUDGET
  // =========================================================================
  function routerPage() {
    const b10 = j10(), rs = state.routerStatus ?? {};
    const openBreakers = Array.isArray(rs.openBreakers) ? rs.openBreakers : [];
    const lastR = rs.lastRoute;
    const routerCard = group('Smart Hybrid Router & Sacred Rule 4 Privacy', 'Automatically balances $0 free/local speed with strict fail-closed privacy protection.', null,
      el('div', { className: 'badge-row' },
        pill(b10.sessionPrivacyLatch ? 'PRIVACY LATCH: ACTIVE' : 'PRIVACY LATCH: CLEAR', b10.sessionPrivacyLatch ? 'warn' : 'ok'),
        pill(`OPEN BREAKERS: ${openBreakers.length}`, openBreakers.length ? 'warn' : 'ok'),
        lastR ? pill(`LAST ROUTE: ${lastR.tier} → ${lastR.provider}`, 'cyan') : pill('LAST ROUTE: READY', 'cyan'),
        pill('EXCLUDED RETIRED: CEREBRAS · MISTRAL · GH-MODELS')),
      toggle('Smart Hybrid Cascade', 'Auto-routes private turns to Local Ollama or ZDR cloud instead of blocking when possible.', b10.hybridCascade !== false, () => jact('router_toggle', { key: 'hybridCascade' }), 'rt-cascade'),
      toggle('Allow ZDR Cloud on Private Turns', 'If Local Ollama is offline during a private finance/KOI/cleaning turn, fail over to ZDR Claude/OpenAI.', b10.allowZdrForSensitive !== false, () => jact('router_toggle', { key: 'allowZdrForSensitive' }), 'rt-zdr'),
      toggle('Allow Paid Burst Fallback', 'Permit paid tier fallback when free cloud quotas are rate-limited.', b10.allowPaidBurst !== false, () => jact('router_toggle', { key: 'allowPaidBurst' }), 'rt-burst'),
      toggle('Token Saver Mode', 'Trims extra memory facts & background passes (~65% fewer tokens while keeping prompt cache & draw intact).', state.tokenSaver !== false, () => act('token_saver'), 'token_saver'),
      el('div', { className: 'form-row' },
        btn('Reset Circuit Breakers', () => jact('router_reset_breakers'), { kind: 'ghost mini', k: 'rt-reset-br' }),
        b10.sessionPrivacyLatch ? btn('Reset Session Privacy Latch', () => jact('privacy_reset_latch'), { kind: 'ghost mini', k: 'rt-reset-latch' }) : null),
      openBreakers.length ? el('ul', { className: 'list', 'aria-label': 'Active circuit breakers' }, openBreakers.map((br) => el('li', { className: 'item bad' },
        el('span', { className: 'mark' }),
        el('span', { className: 'text', textContent: `${br.key} · ${br.kind} (${br.strikes} strikes)` }),
        el('span', { className: 'meta', textContent: `${Math.ceil((br.remainingMs || 0) / 1000)}s` })))) : null);

    const usageCard = usageGroup();
    const modelSpec = state.model ? `${state.model.provider}:${state.model.id}` : '';
    const effortCard = modelSpec ? group('Default Model Thinking Effort', 'Controls how deeply the active default model reasons before replying.', null, effortRow('default', modelSpec, true)) : null;

    return [routerCard, usageCard, effortCard, hybridGroup(), fallbackGroup()];
  }

  function usageGroup() {
    const u = state.usage ?? state.usageTotals?.month ?? { requests: 0, tokens: 0, input: 0, out: 0, cacheRead: 0 };
    const card = (name, value) => el('div', { className: 'usage-card' }, el('span', { className: 'k', textContent: name }), el('span', { className: 'v', textContent: value }));
    const days = (state.usageHistory ?? []).slice(-7);
    const max = Math.max(1, ...days.map((d) => d.tokens));
    const week = state.usageTotals?.week, month = state.usageTotals?.month;
    const totals = week && month ? `7 days ${tokens(week.tokens)} · 30 days ${tokens(month.tokens)}` : 'Today';
    const day = (d) => {
      const name = new Date(`${d.day}T00:00:00`).toLocaleDateString(undefined, { weekday: 'short' }), said = `${name}: ${tokens(d.tokens)} tokens`;
      const bar = el('span', { className: 'usage-bar' });
      bar.style.height = d.tokens ? `${Math.max(8, Math.round((d.tokens / max) * 100))}%` : '0';
      return el('li', { className: 'usage-day', 'data-tip': said },
        el('span', { className: 'usage-track', 'aria-hidden': 'true' }, bar),
        el('span', { className: 'd', 'aria-hidden': 'true', textContent: name.slice(0, 2) }),
        el('span', { className: 'sr-only', textContent: said }));
    };
    const insp = state.tokenInspector || null;
    const capVal = Number(state.dailyTokenCap || 0);
    const capPct = insp?.cap?.percent ?? insp?.cap?.pct ?? 0;
    const capNote = insp?.cap?.exceeded
      ? ` · DAILY CAP HIT (${tokens(insp.cap.used)}/${tokens(insp.cap.cap)})`
      : capVal > 0 ? ` · Cap ${tokens(capVal)}/day (${capPct}%)` : '';
    const provList = Array.isArray(insp?.byProvider) ? insp.byProvider
      : insp?.byProvider && typeof insp.byProvider === 'object'
        ? Object.entries(insp.byProvider).map(([provider, stats]) => ({ provider, tokens: Number(stats?.tokens || 0) })) : [];
    provList.sort((a, b) => (b.tokens || 0) - (a.tokens || 0));
    const provLine = provList.length ? provList.slice(0, 5).map((p) => `${p.provider}: ${tokens(p.tokens)}`).join(' · ') : '';

    return el('div', { className: 'group usage-group' },
      el('div', { className: 'usage-row' },
        el('div', { className: 'ghead' }, el('h2', { textContent: 'Token Inspector & Daily Budget' }), el('p', { textContent: `${totals}${capNote}` })),
        days.some((d) => d.tokens) ? el('ul', { className: 'usage-week', 'aria-label': 'Tokens last 7 days' }, days.map(day)) : null),
      el('div', { className: 'usage-cards' },
        card('Input', tokens(u.input)),
        card('Output', tokens(u.out)),
        card('Cache Hits', tokens(u.cacheRead)),
        card('Requests', String(u.requests ?? 0))),
      provLine ? el('p', { className: 'sub', textContent: `By provider today: ${provLine}` }) : null,
      el('p', { className: 'sub', textContent: 'Hard daily token cap (blocks paid bursts when hit; $0 offline & local Ollama stay active)' }),
      picks('Daily token cap', [['0', 'Off'], ['50000', '50K'], ['150000', '150K'], ['500000', '500K']], String(capVal), (x) => act(`daily_cap:${x}`), 'daily_cap'));
  }

  function hybridGroup() {
    const h = state.hybrid;
    if (!h || !(state.providers ?? []).some((p) => p.on)) return null;
    const on = !!h.on;
    return group('Hybrid Job Routing', 'Use a specialized model for heavy jobs (coding, computer use, web, drawing, agents).', null,
      on && h.active ? el('p', { className: 'why', role: 'status', textContent: `Currently using ${modelName(h.active)} for this job` }) : null,
      toggle('Use hybrid job models', 'Or say “use Opus for this” anytime.', on, () => act('hybrid'), 'hybrid'),
      on ? el('div', { className: 'setting' },
        el('span', { id: 'lbl-heavyall' }, 'Set all jobs to'),
        modelSelect('Set all jobs to', 'heavyall', '', 'Choose…', (sel) => { if (sel.value) { act(`heavyall:${sel.value}`); sel.value = ''; } })) : null,
      on ? h.jobs.map((j) => el('div', { className: 'slot' },
        el('div', { className: 'setting' },
          el('span', { id: `lbl-heavy-${j.kind}` }, j.label),
          modelSelect(`${j.label} model`, `heavy_${j.kind}`, j.value, 'Default model', (sel) => act(`heavy_${j.kind}:${sel.value}`))),
        j.value ? effortRow(j.kind, j.value) : null)) : null);
  }

  function fallbackGroup() {
    const f = state.fallbacks;
    if (!f || !(state.providers ?? []).some((p) => p.on)) return null;
    const on = !!f.on, slots = f.slots ?? ['', ''];
    const limits = (f.limited ?? []).map((x) => el('p', { className: 'why', role: 'status', textContent: x.until
      ? `${x.label} is at its limit until ${new Date(x.until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
      : `${x.label} is at its limit; retrying soon` }));
    const chain = state.model && slots.some(Boolean) ? `Order: ${[state.model.name, ...slots.filter(Boolean).map(modelName)].join(' → ')}` : null;
    const row = (i, label) => el('div', { className: 'slot' },
      el('div', { className: 'setting' },
        el('span', { id: `lbl-fallback-${i}` }, label),
        modelSelect(label, `fallback_${i}`, slots[i - 1] ?? '', 'None', (sel) => act(`fallback_${i}:${sel.value}`))),
      slots[i - 1] ? effortRow(`backup${i}`, slots[i - 1]) : null);
    return group('Backup Failover Chain', 'Up to two backup models tried automatically when a provider hits its rate limit.', null,
      on ? limits : null,
      on && f.using ? el('p', { className: 'why', role: 'status', textContent: `Using backup: ${modelName(f.using)}` }) : null,
      toggle('Use backup models', 'Switch seamlessly when a limit hits.', on, () => act('backups'), 'backups'),
      on ? row(1, 'First backup') : null,
      on ? row(2, 'Second backup') : null,
      on && chain ? el('p', { className: 'why wrap', textContent: chain }) : null);
  }

  // =========================================================================
  // 4. PROVIDERS & LOCAL AI
  // =========================================================================
  function providersPage() {
    const signIn = (p) => link('Sign in', () => act(`login:${p.id}`), { k: `login:${p.id}`, aria: `Sign in to ${p.label}`, disabled: !!state.loggingIn });
    const connect = (s) => link('Connect', () => act(`local:connect:${s.id}`), { k: `local:connect:${s.id}`, aria: `Connect ${s.label}` });
    const addKey = (p) => link(ui.key === p.id ? 'Cancel' : 'Add key', () => toggleKey(p.id), { k: `addkey:${p.id}`, aria: `Add ${p.label} API key` });
    const changeKey = (p) => link(ui.key === p.id ? 'Cancel' : p.keySaved ? 'Change key' : 'Add key', () => toggleKey(p.id), { k: `addkey:${p.id}`, aria: `Change ${p.label} API key` });

    const cloudAccounts = (state.providers ?? []).filter((p) => p.id !== 'local' && (p.on || p.method));
    const acctCard = group('Cloud AI Providers & OAuth Accounts', 'Connect Claude, ChatGPT, Gemini, OpenRouter, or any API key account.', cloudAccounts.filter((p) => p.on).length || null,
      toggle('Lite mode', 'Compact prompt & smaller toolset for lightweight or local 3B-4B models.', state.lite, () => act('lite'), 'lite'),
      el('ul', { className: 'list', 'aria-label': 'Cloud accounts' }, cloudAccounts.map((p) => el('li', { className: `acct${ui.key === p.id ? ' open' : ''}` },
        el('div', { className: 'setting' },
          el('span', { className: 'acct-name' }, p.label, p.on ? el('span', { className: 'led on', role: 'img', 'aria-label': 'Connected', 'data-tip': 'Connected' }) : null),
          p.on ? el('span', { className: 'row-btns' },
            p.key ? changeKey(p) : null,
            ui.key === p.id ? null : armed(p.signedIn && !p.keySaved ? 'Sign out' : 'Remove', 'Confirm', `signout:${p.id}`, `signout:${p.id}`, `Remove ${p.label}`))
            : state.loggingIn === p.id ? el('span', { className: 'waiting', textContent: 'Signing in…' })
            : p.method === 'oauth' ? (p.key ? el('span', { className: 'links' }, signIn(p), addKey(p)) : signIn(p))
            : addKey(p)),
        p.method === 'key' || p.key ? keyForm(p.id, p.label, (key, kind) => send({ type: 'panel_key', provider: p.id, kind, key }), p.kinds) : null))));

    const rKeys = j10().routerKeys ?? [];
    const vaultCard = group('DPAPI Encrypted Router Keys ($0 Free & Vision Tiers)', 'Stored in your independent DPAPI vault — keys are never displayed after saving.', rKeys.filter((k) => k.hasKey).length || null,
      el('ul', { className: 'list', 'aria-label': 'Router vault keys' }, rKeys.map((k) => {
        const kid = `rvk-${k.id}`;
        return el('li', { className: `acct${ui.key === kid ? ' open' : ''}` },
          el('div', { className: 'setting' },
            el('span', { className: 'acct-name' }, k.label, pill(k.hasKey ? 'SAVED' : 'NOT SET', k.hasKey ? 'ok' : '')),
            el('span', { className: 'row-btns' },
              link(ui.key === kid ? 'Cancel' : k.hasKey ? 'Update' : 'Add key', () => toggleKey(kid), { k: `addkey:${kid}` }),
              k.hasKey && ui.key !== kid ? link('Clear', () => jact('router_key_clear', { id: k.id }), { k: `clr:${kid}`, danger: true }) : null)),
          keyForm(kid, k.label, (val) => jact('router_key_save', { id: k.id, key: val })));
      })));

    const servers = state.localServers ?? [];
    if (ui.addSent != null && servers.length > ui.addSent) { ui.addSent = null; ui.add = { label: '', url: '', key: '', images: false }; if (ui.key === 'local-add') ui.key = null; }
    const oc = ui.ollamaForm ?? { ...(j10().ollamaConfig ?? { modelsDir: 'G:\\OllamaModels', keepAlive: '2m', fastModel: 'qwen3:4b', visionModel: 'gemma4:e2b' }) };
    ui.ollamaForm = oc;

    const serverRow = (x) => {
      const remove = armed(x.custom ? 'Remove' : 'Disconnect', 'Confirm', `local:remove:${x.id}`, `local:remove:${x.id}`, `${x.custom ? 'Remove' : 'Disconnect'} ${x.label}`);
      return el('li', { className: 'acct' },
        el('div', { className: 'setting' },
          el('span', { className: 'acct-name' }, el('span', { className: 'acct-label', 'data-tip': x.baseUrl ?? null }, x.label),
            x.on ? el('span', { className: 'led on', role: 'img', 'aria-label': 'Connected' }) : null),
          el('span', { className: 'row-btns' }, x.on ? remove : x.custom ? el('span', { className: 'links' }, connect(x), remove) : connect(x))),
        x.note ? el('p', { className: 'empty note', textContent: x.note }) : null);
    };
    const ADD = 'local-add';
    const addOpen = ui.key === ADD;
    const addRow = el('li', { className: `acct${addOpen ? ' open' : ''}` },
      el('div', { className: 'setting' },
        el('span', { className: 'acct-label' }, 'Custom OpenAI-compatible server (llama.cpp / vLLM)'),
        el('span', { className: 'row-btns' }, link(addOpen ? 'Cancel' : 'Add server', () => toggleKey(ADD), { k: `addkey:${ADD}` }))),
      addOpen ? el('div', { className: 'addserver', 'data-anim': `key-${ADD}` },
        el('div', { className: 'keyform' },
          inputBox({ id: `key-${ADD}`, value: ui.add.label, placeholder: 'Server name', on: { input: (e) => { ui.add.label = e.target.value; } } }),
          inputBox({ id: `${ADD}-url`, value: ui.add.url, placeholder: 'http://127.0.0.1:8080', on: { input: (e) => { ui.add.url = e.target.value; } } })),
        el('div', { className: 'keyform' },
          inputBox({ id: `${ADD}-key`, type: 'password', value: ui.add.key, placeholder: 'API key (optional)', on: { input: (e) => { ui.add.key = e.target.value; } } }),
          btn('Save', () => {
            if (!ui.add.label.trim() || !ui.add.url.trim()) return;
            ui.addSent = servers.length;
            send({ type: 'panel_local_add', label: ui.add.label.trim(), baseUrl: ui.add.url.trim(), key: ui.add.key.trim(), images: ui.add.images });
          }, { kind: 'primary mini', k: `save:${ADD}` })),
        toggle('Models can see images', 'Check if your local server supports vision.', ui.add.images, () => { ui.add.images = !ui.add.images; render(`img:${ADD}`); }, `img:${ADD}`)) : null);

    const le = j10().localEngines ?? null;
    const hybridMode = j10().hybridMode || 'auto_hybrid';
    const localCard = group('Hybrid Local + Cloud Foundation (Ollama / LM Studio / llama.cpp)', 'Prepare for seamless local + cloud execution on your Intel Core Ultra 5 125H & G: drive.', servers.filter((s) => s.on).length || null,
      el('p', { className: 'sub', textContent: 'Hybrid execution policy' }),
      picks('Hybrid policy', [
        ['auto_hybrid', 'Auto Hybrid'],
        ['local_first', 'Local First'],
        ['cloud_first', 'Cloud First'],
        ['local_only', 'Local Only'],
      ], hybridMode, (m) => jact('hybrid_mode', { mode: m }), 'hybrid-mode'),
      el('div', { className: 'badge-row' },
        ...(le?.engines?.length
          ? le.engines.map((e) => pill(`${e.name}: ${e.online ? `ONLINE (${e.models.length})` : 'OFFLINE'}`, e.online ? 'ok' : ''))
          : [pill('CLICK SCAN TO PROBE LOCAL PORTS', '')]),
        le ? pill(`FREE RAM: ${(le.freeRamMb / 1024).toFixed(1)} GB`, le.ramReadyText ? 'cyan' : 'warn') : null),
      el('div', { className: 'form-row' },
        btn('Scan Local Servers', () => jact('local_probe'), { kind: 'ghost mini', k: 'local-probe' })),
      el('ul', { className: 'list', 'aria-label': 'Local servers' }, ...servers.map(serverRow), addRow),
      el('p', { className: 'sub', textContent: 'Ollama Vulkan Defaults (Intel Core Ultra 5 125H / 16 GB RAM)' }),
      el('div', { className: 'form-grid' },
        inputBox({ id: 'ol-dir', value: oc.modelsDir, placeholder: 'G:\\OllamaModels', 'aria-label': 'Ollama models folder', on: { input: (e) => { oc.modelsDir = e.target.value; } } }),
        inputBox({ id: 'ol-keep', value: oc.keepAlive, placeholder: '2m', 'aria-label': 'Keep alive duration', on: { input: (e) => { oc.keepAlive = e.target.value; } } }),
        inputBox({ id: 'ol-fast', value: oc.fastModel, placeholder: 'qwen3:4b', 'aria-label': 'Preferred fast model', on: { input: (e) => { oc.fastModel = e.target.value; } } }),
        inputBox({ id: 'ol-vis', value: oc.visionModel, placeholder: 'gemma4:e2b', 'aria-label': 'Preferred vision model', on: { input: (e) => { oc.visionModel = e.target.value; } } })),
      el('div', { className: 'form-row' },
        btn('Save Ollama Defaults', () => jact('ollama_config', oc), { kind: 'primary mini', k: 'ol-save' })));

    return [acctCard, vaultCard, localCard];
  }

  // =========================================================================
  // 5. SKILLS & CONNECTIONS
  // =========================================================================
  const CONN_STATE = {
    connected: (x) => `Connected · ${x.toolCount} tool${x.toolCount === 1 ? '' : 's'}`,
    'needs-login': () => 'Needs sign-in',
    'needs-key': (x) => `Needs a key${x.error ? ` (${x.error.replace(/^needs /, '')})` : ''}`,
    error: (x) => `Not working: ${x.error ?? 'no answer'}`,
    off: () => 'Off',
    connecting: () => 'Connecting…',
    idle: () => 'Not connected yet',
  };
  function skillsPage() {
    const skills = state.skills ?? [];
    const skillsCard = group('Learned Skills', 'Reusable how-tos JARVIS saved after complex tasks.', skills.length || null,
      state.learnSkills != null ? toggle('Auto-learn skills', 'Keep proven workflows for next time.', state.learnSkills, () => act('learnskills'), 'learnskills') : null,
      skills.length ? el('ul', { className: 'list', 'aria-label': 'Skills' }, skills.map((x) => el('li', { className: 'item mem' },
        el('span', { className: 'text', dir: 'auto', title: x.description }, x.name, el('small', { textContent: x.description })),
        el('span', { className: 'row-btns' },
          link('View', () => act(`skill:view:${x.slug}`, true), { k: `skill:view:${x.slug}` }),
          armed('Remove', 'Confirm', `skill:forget:${x.slug}`, `skill:forget:${x.slug}`, `Remove ${x.name}`)))))
        : el('p', { className: 'empty', textContent: 'No saved skills yet. Say “remember how to do this” after a task.' }));

    const jobs = state.jobs ?? [];
    const jobsCard = group('Scheduled Background Jobs', 'Automated tasks JARVIS runs on a schedule.', jobs.length || null,
      jobs.length ? el('ul', { className: 'list', 'aria-label': 'Scheduled jobs' }, jobs.map((j) => el('li', { className: 'item mem' },
        el('span', { className: 'text', dir: 'auto', title: j.title }, j.title,
          el('small', { textContent: `${j.next}${j.repeat ? ` · ↻ ${j.repeat}` : ''}` }),
          j.last ? el('small', { className: j.bad ? 'late' : '', textContent: j.last }) : null),
        el('span', { className: 'row-btns' },
          link('Run now', () => act(`job:run:${j.id}`), { k: `job:run:${j.id}` }),
          link(j.paused ? 'Resume' : 'Pause', () => act(`job:${j.paused ? 'resume' : 'pause'}:${j.id}`), { k: `job:pause:${j.id}` }),
          armed('Remove', 'Confirm', `job:remove:${j.id}`, `job:remove:${j.id}`, `Remove ${j.title}`)))))
        : el('p', { className: 'empty', textContent: 'No scheduled jobs yet.' }));

    const conns = state.connections ?? [];
    const mcpCard = group('MCP App Connections', 'External tools like Linear, Notion, or Google Workspace. Disabled servers use 0 MB RAM at startup.', conns.length || null,
      toggle('Allow every connection', 'Skip per-call approval (deleting, sending, or paying still asks).', !!state.trustAll, () => act('mcp:trustall'), 'trustall'),
      conns.length ? el('ul', { className: 'list', 'aria-label': 'MCP connections' }, conns.map((x) => {
        const bad = x.state === 'error' || x.state === 'needs-key' || x.state === 'needs-login';
        const always = state.trustAll || x.trust === 'always';
        return el('li', { className: 'acct conn' },
          el('div', { className: 'setting' },
            el('span', { id: `lbl-mcp-${x.name}` }, el('span', { className: 'acct-name' }, x.name, x.state === 'connected' ? el('span', { className: 'led on' }) : null),
              el('small', { className: bad ? 'late' : '', textContent: (CONN_STATE[x.state] ?? CONN_STATE.idle)(x), title: x.where })),
            el('button', { className: 'px switch', type: 'button', role: 'switch', 'aria-checked': String(!!x.enabled), 'aria-labelledby': `lbl-mcp-${x.name}`, 'data-k': `mcp:sw:${x.name}`,
              on: { click: () => act(`mcp:${x.enabled ? 'off' : 'on'}:${x.name}`) } })),
          el('div', { className: 'conn-acts' },
            el('label', { className: 'conn-trust' }, el('span', { textContent: 'Approval' }),
              el('span', { className: 'px field select' },
                el('select', { 'aria-label': `Approval for ${x.name}`, 'data-k': `mcp:trust:${x.name}`, disabled: !!state.trustAll, on: { change: (e) => act(`mcp:trust:${x.name}:${e.target.value}`) } },
                  el('option', { value: 'ask', textContent: 'Ask first', selected: !always }),
                  el('option', { value: 'always', textContent: 'Always allow', selected: always })))),
            el('span', { className: 'row-btns' },
              x.state === 'needs-login' ? link('Sign in', () => act(`mcp:login:${x.name}`, true), { k: `mcp:login:${x.name}` }) : null,
              armed('Remove', 'Confirm', `mcp:remove:${x.name}`, `mcp:remove:${x.name}`, `Remove ${x.name}`))));
      })) : el('p', { className: 'empty', textContent: 'No MCP connections added yet.' }),
      el('div', { className: 'form-row' }, btn('Connect an App', () => act('askconnect', true), { kind: 'ghost mini', k: 'askconnect' })));

    const sa = state.subagents;
    const subCard = sa && (state.providers ?? []).some((p) => p.on) ? group('Subagent Specialist Crew', 'Delegate background research, coding, or writing to up to 3 parallel specialists.', null,
      toggle('Use subagents', 'Up to three specialists run concurrently and report back.', !!sa.on, () => act('subagents'), 'subagents'),
      sa.on ? el('div', { className: 'setting' }, el('span', {}, 'Hand-off mode'),
        picks('Hand off', [['ask', 'When I ask'], ['auto', 'Automatically']], sa.delegate ?? 'ask', (x) => act(`delegate_${x}`), 'delegate')) : null,
      sa.on ? sa.crew.map((c) => el('div', { className: 'slot' },
        el('div', { className: 'setting' },
          el('span', {}, c.label, el('small', { className: 'wrap', textContent: c.via === 'hybrid' ? `${c.hint} Uses ${modelName(c.uses)}.` : c.hint })),
          modelSelect(`${c.label} model`, `crew_${c.id}`, c.value, state.hybrid?.on ? 'Follow hybrid' : 'Off', (sel) => act(`crew_${c.id}:${sel.value}`), true)),
        c.value ? effortRow(`sub_${c.id}`, c.value) : null)) : null) : null;

    return [skillsCard, jobsCard, mcpCard, subCard];
  }

  // =========================================================================
  // 6. KOI STUDY & NOTES (Local Offline FTS5 RAG)
  // =========================================================================
  function koiPage() {
    const b10 = j10(), rag = b10.rag ?? { docCount: 0, chunkCount: 0, bySubject: [], docs: [] };
    const overview = group('KOI Local Study Vault (Offline FTS5 RAG)', 'Zero-token local search over your ICT201, ICT274, ICT301, and ICT303 lecture slides, PDFs, and Word notes.', `${rag.docCount} docs`,
      el('div', { className: 'badge-row' },
        pill(`${rag.docCount} DOCUMENTS`, 'cyan'),
        pill(`${rag.chunkCount} CHUNKS`, 'ok'),
        ...(rag.bySubject ?? []).map((s) => pill(`${s.subject}: ${s.docs}`))),
      toggle('KOI Grounded-Only Mode', 'Forces academic answers strictly from your indexed KOI notes with exact Harvard citations.', !!b10.koiGroundedOnly, () => jact('koi_grounded_toggle'), 'koi-grounded'));

    const indexCard = group('Index Local Notes or Folder', 'Supports PDF, DOCX, PPTX, Markdown, TXT, and CSV files.', null,
      el('div', { className: 'form-row' },
        inputBox({ id: 'rag-path', value: ui.ragPath, placeholder: 'C:\\Users\\pccha\\Documents\\KOI\\ICT301', 'aria-label': 'File or folder path', on: { input: (e) => { ui.ragPath = e.target.value; } } }),
        inputBox({ id: 'rag-subj', value: ui.ragSubject, placeholder: 'Subject (e.g. ICT301)', 'aria-label': 'Subject code', on: { input: (e) => { ui.ragSubject = e.target.value; } } }),
        btn('Index Now', () => jact('rag_index_path', { path: ui.ragPath, subject: ui.ragSubject }), { kind: 'primary mini', k: 'rag-index-go' })));

    const doSearch = () => { if (ui.ragQuery.trim()) jact('rag_search', { query: ui.ragQuery.trim(), subject: ui.ragSubject.trim() || undefined }); };
    const searchCard = group('Search Indexed Notes ($0 Instant Search)', 'Returns ranked excerpts with 1-click Harvard reference copy.', null,
      el('div', { className: 'form-row' },
        inputBox({ id: 'rag-q', value: ui.ragQuery, placeholder: 'Search lecture topics, definitions, or assessment criteria…', on: { input: (e) => { ui.ragQuery = e.target.value; }, keydown: (e) => { if (e.key === 'Enter') doSearch(); } } }),
        btn('Search', doSearch, { kind: 'primary mini', k: 'rag-search-go' })),
      Array.isArray(ui.ragHits) ? (ui.ragHits.length
        ? ui.ragHits.map((h, idx) => {
            const cite = h.harvardCitation || h.citation || '';
            return el('div', { className: 'rag-hit' },
              el('div', { className: 'spread' },
                el('strong', { textContent: `${h.subject || 'KOI'} · ${h.title}${h.page ? ` (p. ${h.page})` : ''}` }),
                link('Copy Harvard Citation', () => { navigator.clipboard?.writeText?.(cite || h.title).catch(() => {}); note('Copied Harvard citation.'); }, { k: `cite:${idx}` })),
              el('p', { textContent: h.snippet || h.content || '' }),
              el('span', { className: 'cite', textContent: cite }));
          })
        : el('p', { className: 'empty', textContent: 'No indexed excerpts matched that search yet.' })) : null);

    const docs = rag.docs ?? [];
    const docsCard = group('Indexed Study Documents', 'Manage files currently in your offline KOI knowledge base.', docs.length || null,
      docs.length ? el('ul', { className: 'list', 'aria-label': 'Indexed KOI documents' }, docs.map((d) => el('li', { className: 'item mem' },
        el('span', { className: 'text', title: d.filePath || d.file_path || d.title }, `${d.subject || 'KOI'} · ${d.title}`, el('small', { textContent: `${d.chunks || 0} chunks · ${d.kind || 'notes'}` })),
        el('span', { className: 'row-btns' }, armed('Remove', 'Confirm', `ragdel:${d.id}`, () => jact('rag_delete', { id: d.id }), `Remove ${d.title}`)))))
        : el('p', { className: 'empty', textContent: 'No KOI files indexed yet. Paste a folder path above to build your offline study vault.' }));

    return [overview, indexCard, searchCard, docsCard];
  }

  // =========================================================================
  // 7. FINANCE & BUSINESS (AUD Ledger + Sydney Cleaning Quote Calculator)
  // =========================================================================
  function financePage() {
    const fin = j10().finance;
    const sum = fin?.summary;
    const fmt = sum?.formatted ?? { income: 'AUD $0.00', expense: 'AUD $0.00', net: 'AUD $0.00' };
    const bills = fin?.bills ?? [];
    const recent = fin?.recent ?? [];

    const summaryCard = group('Personal Finance Overview (AUD)', 'Strictly local SQLite ledger — JARVIS calculates & reminds, never sends payments autonomously.', null,
      el('div', { className: 'usage-cards' },
        el('div', { className: 'usage-card' }, el('span', { className: 'k', textContent: 'Income' }), el('span', { className: 'v', textContent: fmt.income })),
        el('div', { className: 'usage-card' }, el('span', { className: 'k', textContent: 'Expenses' }), el('span', { className: 'v', textContent: fmt.expense })),
        el('div', { className: 'usage-card' }, el('span', { className: 'k', textContent: 'Net Balance' }), el('span', { className: 'v', textContent: fmt.net })),
        el('div', { className: 'usage-card' }, el('span', { className: 'k', textContent: 'Pending Bills' }), el('span', { className: 'v', textContent: String(bills.length) }))));

    const txCard = group('Quick-Add AUD Transaction', null, null,
      el('div', { className: 'form-grid' },
        el('span', { className: 'px field select' }, el('select', { 'aria-label': 'Transaction kind', on: { change: (e) => { ui.finTx.kind = e.target.value; } } },
          [['expense', 'Expense'], ['income', 'Income'], ['borrow', 'Borrowed'], ['lend', 'Lent'], ['repayment', 'Repayment']].map(([v, l]) => el('option', { value: v, textContent: l, selected: ui.finTx.kind === v })))),
        inputBox({ type: 'number', step: '0.01', value: ui.finTx.amountAud, placeholder: 'Amount (AUD)', on: { input: (e) => { ui.finTx.amountAud = e.target.value; } } }),
        inputBox({ value: ui.finTx.category, placeholder: 'Category (e.g. groceries)', on: { input: (e) => { ui.finTx.category = e.target.value; } } }),
        inputBox({ value: ui.finTx.description, placeholder: 'Description', on: { input: (e) => { ui.finTx.description = e.target.value; } } })),
      el('div', { className: 'form-row' },
        btn('Record AUD Transaction', () => {
          jact('finance_add', { ...ui.finTx });
          ui.finTx.amountAud = ''; ui.finTx.description = '';
        }, { kind: 'primary mini', k: 'fin-tx-add' })));

    const billsCard = group('Upcoming Bills & Rent Reminders', '30-day lookahead for rent, KOI tuition, utilities, and cards.', bills.length || null,
      el('div', { className: 'form-grid' },
        inputBox({ value: ui.finBill.title, placeholder: 'Bill title (e.g. Sydney Rent)', on: { input: (e) => { ui.finBill.title = e.target.value; } } }),
        inputBox({ type: 'number', step: '0.01', value: ui.finBill.amountAud, placeholder: 'Amount AUD', on: { input: (e) => { ui.finBill.amountAud = e.target.value; } } }),
        inputBox({ value: ui.finBill.dueDate, placeholder: 'YYYY-MM-DD', on: { input: (e) => { ui.finBill.dueDate = e.target.value; } } })),
      el('div', { className: 'form-row' },
        btn('Add Bill Reminder', () => {
          jact('finance_bill_add', { ...ui.finBill });
          ui.finBill.title = ''; ui.finBill.amountAud = ''; ui.finBill.dueDate = '';
        }, { kind: 'ghost mini', k: 'fin-bill-add' })),
      bills.length ? el('ul', { className: 'list', 'aria-label': 'Upcoming bills' }, bills.map((b) => el('li', { className: 'item mem' },
        el('span', { className: 'text' }, `${b.title} · AUD $${((b.amount_cents || 0) / 100).toFixed(2)}`, el('small', { textContent: `Due ${b.due_date} · ${b.kind}` })),
        link('Mark Paid', () => jact('finance_bill_paid', { id: b.id }), { k: `billpaid:${b.id}` }))))
        : el('p', { className: 'empty', textContent: 'No upcoming bills in the next 30 days.' }));

    const q = ui.quote;
    const quoteCard = group('Sydney Cleaning Quote & Checklist Generator ($0 · Approval Stop)', 'Calculates AUD + 10% GST locally and generates a copy-ready client draft. Never auto-sends.', null,
      el('div', { className: 'form-grid' },
        inputBox({ value: q.client, placeholder: 'Client name', on: { input: (e) => { q.client = e.target.value; } } }),
        inputBox({ value: q.suburb, placeholder: 'Sydney suburb', on: { input: (e) => { q.suburb = e.target.value; } } }),
        inputBox({ value: q.service, placeholder: 'Service type', on: { input: (e) => { q.service = e.target.value; } } }),
        inputBox({ type: 'number', value: q.bedrooms, placeholder: 'Bedrooms', on: { input: (e) => { q.bedrooms = e.target.value; } } }),
        inputBox({ type: 'number', value: q.bathrooms, placeholder: 'Bathrooms', on: { input: (e) => { q.bathrooms = e.target.value; } } }),
        inputBox({ type: 'number', value: q.rateAud, placeholder: 'Base AUD (ex-GST)', on: { input: (e) => { q.rateAud = e.target.value; } } })),
      el('div', { className: 'form-row' },
        btn('Generate Quote Draft', () => jact('cleaning_quote', { ...q }), { kind: 'primary mini', k: 'quote-gen' })),
      ui.quoteDraft ? el('div', { className: 'quote-card' },
        el('div', { className: 'spread' },
          el('strong', { textContent: `${ui.quoteDraft.scope} · Total $${Number(ui.quoteDraft.totalAud || 0).toFixed(2)} AUD (incl. $${Number(ui.quoteDraft.gstAud || 0).toFixed(2)} GST)` }),
          btn('Copy Draft', () => { navigator.clipboard?.writeText?.(ui.quoteDraft.messageDraft || '').catch(() => {}); note('Copied cleaning quote draft to clipboard.'); }, { kind: 'ghost mini', k: 'quote-copy' })),
        el('pre', { textContent: ui.quoteDraft.messageDraft || '' }),
        pill('APPROVAL REQUIRED BEFORE SEND · DRAFT ONLY', 'warn')) : null);

    const recentCard = recent.length ? group('Recent AUD Transactions', null, recent.length,
      el('ul', { className: 'list', 'aria-label': 'Recent transactions' }, recent.map((t) => el('li', { className: 'item mem' },
        el('span', { className: 'text' }, `${t.kind.toUpperCase()} · AUD $${((t.amount_cents || 0) / 100).toFixed(2)} — ${t.description || t.category}`, el('small', { textContent: `${t.occurred_at} · ${t.category}` })),
        pill(t.kind, t.kind === 'income' ? 'ok' : ''))))) : null;

    return [summaryCard, txCard, billsCard, quoteCard, recentCard];
  }

  // =========================================================================
  // 8. RECIPES & PROACTIVE TRIGGERS ($0 Automation)
  // =========================================================================
  function recipesPage() {
    const recipes = j10().recipes ?? [];
    const trig = j10().triggers ?? { triggers: [], recentAlerts: [] };

    const recipesCard = group('$0 Cached Action Recipes', 'Run repeated multi-step browser and local workflows deterministically with zero LLM token cost.', recipes.length || null,
      recipes.length ? el('ul', { className: 'list', 'aria-label': 'Action recipes' }, recipes.map((r) => el('li', { className: 'item mem' },
        el('span', { className: 'text', title: r.description }, r.name, el('small', { className: 'wrap', textContent: `${r.description} (${r.kind}${r.requiresApproval ? ' · approval stop' : ''})` })),
        el('span', { className: 'row-btns' },
          btn('Run ($0)', () => jact('recipe_run', { id: r.id }), { kind: 'primary mini', k: `rcp:${r.id}` }),
          !r.builtin ? armed('Remove', 'Confirm', `rcpdel:${r.id}`, () => jact('recipe_delete', { id: r.id }), `Remove ${r.name}`) : null))))
        : el('p', { className: 'empty', textContent: 'No recipes available.' }),
      ui.recipeResult ? el('div', { className: 'quote-card' },
        el('strong', { textContent: `Last Recipe Result (${ui.recipeResult.id})` }),
        el('pre', { textContent: JSON.stringify(ui.recipeResult.result, null, 2).slice(0, 900) })) : null);

    const trigList = trig.triggers ?? [];
    const triggersCard = group('$0 Local Proactive Triggers', 'Background monitors running 100% locally on your PC — zero cloud polling.', trigList.length || null,
      ...trigList.map((t) => toggle(t.label, t.desc || `Local monitor (${t.id})`, !!t.enabled, () => jact('trigger_toggle', { id: t.id, enabled: !t.enabled }), `trig:${t.id}`)),
      el('div', { className: 'form-row' },
        btn('Run Check Now ($0)', () => jact('trigger_check_now'), { kind: 'ghost mini', k: 'trig-check' })),
      (trig.recentAlerts ?? []).length ? el('ul', { className: 'list', 'aria-label': 'Recent local alerts' }, trig.recentAlerts.slice(0, 8).map((a) => el('li', { className: 'item mem' },
        el('span', { className: 'text' }, a.title || a.kind, el('small', { textContent: a.detail || '' })),
        el('span', { className: 'meta', textContent: a.at ? ago(a.at) : '' })))) : null);

    return [recipesCard, triggersCard];
  }

  // =========================================================================
  // 9. MEMORY & CLIPBOARD
  // =========================================================================
  function memoryPage() {
    const b10 = j10(), mv3 = b10.memoryV3 ?? { items: [], ftsReady: false }, clips = b10.clipboardRing ?? [];

    const vaultCard = group('JARVIS AES-256-GCM Encrypted Memory Vault', 'Encrypted persistent profile, study goals, and preferences stored locally in SQLite.', mv3.items.length || null,
      el('div', { className: 'badge-row' },
        pill('AES-256-GCM ENCRYPTED', 'ok'),
        pill(mv3.ftsReady ? 'FTS5 HYBRID INDEX READY' : 'RAM-SCORED DECRYPTED SEARCH', 'cyan')),
      el('div', { className: 'form-grid' },
        el('span', { className: 'px field select' }, el('select', { 'aria-label': 'Memory category', on: { change: (e) => { ui.memForm.category = e.target.value; } } },
          ['personal_profile', 'study_goals', 'assignments_deadlines', 'cleaning_business', 'preferences', 'finance_rules'].map((c) => el('option', { value: c, textContent: c, selected: ui.memForm.category === c })))),
        inputBox({ value: ui.memForm.key, placeholder: 'Key (e.g. preferred_editor)', on: { input: (e) => { ui.memForm.key = e.target.value; } } }),
        inputBox({ value: ui.memForm.content, placeholder: 'What should JARVIS remember?', on: { input: (e) => { ui.memForm.content = e.target.value; } } })),
      el('div', { className: 'form-row' },
        btn('Save Encrypted Memory', () => {
          jact('memory_add', { ...ui.memForm });
          ui.memForm.key = ''; ui.memForm.content = '';
        }, { kind: 'primary mini', k: 'memv3-add' })),
      mv3.items.length ? el('ul', { className: 'list', 'aria-label': 'Encrypted memory vault' }, mv3.items.slice(0, 20).map((m) => el('li', { className: 'item mem' },
        el('span', { className: 'text', title: m.content }, `${m.key}: ${m.content}`, el('small', { textContent: m.category })),
        el('span', { className: 'row-btns icons' }, iconArmed('x', 'Forget', `mv3:${m.id}`, () => jact('memory_delete', { id: m.id }), `Forget ${m.key}`)))))
        : el('p', { className: 'empty', textContent: 'No encrypted memories stored yet.' }));

    const clipCard = group('RAM-Only Scrubbed Clipboard Ring', 'Never writes to disk. Auto-drops CommBank/banking/password-manager windows and scrubs keys & cards.', clips.length || null,
      el('div', { className: 'form-row' },
        btn('Capture Clipboard Now', () => jact('clipboard_capture'), { kind: 'primary mini', k: 'clip-cap' }),
        clips.length ? btn('Clear Ring', () => jact('clipboard_clear'), { kind: 'ghost mini', k: 'clip-clr' }) : null),
      clips.length ? el('ul', { className: 'list', 'aria-label': 'Clipboard ring' }, clips.map((c) => el('li', { className: 'item mem' },
        el('span', { className: 'text', title: c.text }, c.text, el('small', { textContent: `${c.app || 'Clipboard'} · ${ago(c.at)}` })),
        link('Copy', () => jact('clipboard_copy', { id: c.id }), { k: `clipcp:${c.id}` }))))
        : el('p', { className: 'empty', textContent: 'Clipboard ring is empty. Click Capture Now to store a scrubbed snippet in RAM.' }));

    const facts = state.facts ?? [], q = ui.q.trim().toLowerCase();
    const hits = q ? facts.filter((x) => x.text.toLowerCase().includes(q)) : facts;
    const { box, nav } = paged('facts', hits, (x) => el('li', { className: 'item mem' },
      el('span', { className: 'text', dir: 'auto', textContent: x.text, title: x.text }),
      el('span', { className: 'row-btns icons' }, iconArmed('x', 'Forget', `forget:${x.id}`, `forget:${x.id}`, `Forget: ${x.text}`))),
    { label: 'Conversation facts', empty: q ? `No match for "${ui.q.trim()}".` : EMPTY, id: 'facts-box', maxPer: 8 });
    const search = facts.length > 6 || q ? el('div', { className: 'find' }, el('span', { className: 'px field' },
      el('input', { type: 'search', id: 'find-facts', value: ui.q, placeholder: `Search ${facts.length} facts…`,
        on: { input: (e) => { ui.q = e.target.value; ui.pg.facts = 0; render('find-facts'); } } }))) : null;

    const legacyCard = group('Conversation Facts & Encrypted Sync', 'Facts learned automatically from conversations, plus optional end-to-end encrypted folder sync.', facts.length || null,
      search, box,
      foot(facts.length ? armed('Forget all facts', `Forget all ${facts.length}`, 'forget-all', 'forgetall:yes', 'Forget all facts') : null, nav),
      state.sync ? el('div', { className: 'setting' },
        el('span', {}, 'Encrypted Cross-PC Sync', el('small', { title: state.sync.dir, textContent: !state.sync.dir ? 'Sync memory & reminders via OneDrive/iCloud/Dropbox (encrypted)' : state.sync.error ? `Not syncing: ${state.sync.error}` : `Active via ${state.sync.dir.split(/[\\/]/).filter(Boolean).pop()}` })),
        state.sync.dir ? el('span', { className: 'row-btns' },
          state.sync.paused ? link('Sync anyway', () => act('syncallow'), { k: 'syncallow', danger: true }) : null,
          link('Stop', () => act('syncstop'), { k: 'syncstop' })) : link('Set up', () => act('syncsetup'), { k: 'syncsetup' })) : null);

    return [vaultCard, clipCard, legacyCard];
  }

  // =========================================================================
  // 10. MIC, WAKE & LISTENING
  // =========================================================================
  const SPEAK_LANGS = [['auto', 'Automatic'], ['en-US', 'English'], ['ar-SA', 'العربية · Arabic'], ['he-IL', 'עברית · Hebrew'],
    ['es-ES', 'Español · Spanish'], ['fr-FR', 'Français · French'], ['de-DE', 'Deutsch · German'], ['it-IT', 'Italiano · Italian'],
    ['pt-BR', 'Português · Portuguese'], ['ja-JP', '日本語 · Japanese'], ['ko-KR', '한국어 · Korean'], ['zh-CN', '中文 · Chinese'], ['hi-IN', 'हिन्दी · Hindi']];
  function micPage() {
    const v = state.voice;
    if (!v) return [group('Mic, Wake & Listening', 'Voice input is not available on this computer.', null)];
    const needs = (hint) => (v.on ? hint : 'Needs Voice control on');
    const sttList = Array.isArray(v.sttProviders) && v.sttProviders.length ? v.sttProviders : [
      { id: 'groq', name: 'Groq Whisper Large v3 Turbo', site: 'https://console.groq.com/keys', hasKey: false },
      { id: 'openai', name: 'OpenAI GPT-Transcribe', site: 'https://platform.openai.com/api-keys', hasKey: false },
      { id: 'deepgram', name: 'Deepgram Nova-3', site: 'https://console.deepgram.com/', hasKey: false },
      { id: 'local', name: 'Local Parakeet (Offline)', site: null, hasKey: true },
    ];
    const sttId = v.sttProvider || 'groq';
    const sttSel = sttList.find((p) => p.id === sttId) ?? sttList[0];
    const sttKeyId = `stt-${sttSel.id}`;
    const v3 = state.jarvisV3 ?? {}, wp = v3.wakePack ?? {};
    const liveOnnx = v3.sileroVad && v3.openWakeWord;
    const busyDl = wp.status === 'downloading';
    const missingList = Array.isArray(wp.missing) ? wp.missing : [];
    const corruptList = Array.isArray(wp.corrupt) ? wp.corrupt : [];
    const wakeDesc = liveOnnx ? 'Active — Silero VAD v5 + OpenWakeWord ONNX (<80 ms wake, <1.5% idle CPU).'
      : busyDl ? (wp.note || 'Downloading Silero VAD v5 + OpenWakeWord…')
      : corruptList.length ? `Corrupt file(s) detected (${corruptList.join(', ')}) — click Repair.`
      : wp.installed ? 'Installed & SHA-256 verified on disk — click Activate to load.'
      : missingList.length && missingList.length < 4 ? `Incomplete pack (missing: ${missingList.join(', ')}) — click Download.`
      : 'Installs ~4 MB Silero VAD v5 + OpenWakeWord ONNX for instant “Hey JARVIS” wake even in noisy rooms.';

    const micCard = group('Microphone & Voice Input', 'Speak instead of typing. Hardware mic batches at 32ms with RMS silence pre-gate for ultra-low idle CPU.', null,
      toggle('Voice control', v.download
        ? (v.download.status === 'downloading' ? `Downloading local voice model… ${v.download.pct}%` : v.download.status === 'error' ? 'Download failed' : `Needs a ${v.download.size} download`)
        : v.keys ? `Hold ${v.keys} to talk` : 'Press your talk shortcut to talk', v.on, () => act('voice'), 'voice'),
      v.download && v.download.status !== 'downloading' ? el('div', { className: 'links' }, link(v.download.status === 'error' ? 'Retry download' : `Download (${v.download.size})`, () => act('voicedl'), { k: 'voicedl' })) : null,
      v.mics?.length ? el('div', { className: 'setting' },
        el('span', {}, 'Microphone'),
        el('span', { className: 'px field select' },
          el('select', { 'aria-label': 'Microphone', 'data-k': 'mic', on: { change: (e) => act(`mic:${e.target.value}`) } },
            el('option', { value: '', textContent: v.micAuto ? `Automatic (${v.micAuto})` : 'Automatic', selected: !v.mic }),
            v.mics.map((m) => el('option', { value: m.id, textContent: m.name, selected: m.id === v.mic }))))) : null,
      v.mac ? toggle('Mute while talking', 'Lowers other audio while speaking.', v.mute, () => act('mutetalk'), 'mutetalk') : null,
      v.mac && v.on ? el('div', { className: 'setting' }, el('span', {}, 'Language'),
        el('span', { className: 'px field select' }, el('select', { 'aria-label': 'Speech language', 'data-k': 'speechlang', on: { change: (e) => act(`speechlang:${e.target.value}`) } },
          SPEAK_LANGS.map(([code, label]) => el('option', { value: code, textContent: label, selected: code === (v.lang ?? 'auto') }))))) : null);

    const sttCard = group('Cloud Speech-to-Text (Accent-Accurate Dictation)', 'Sub-second Groq/OpenAI/Deepgram transcription with automatic local Parakeet fallback.', null,
      picks('Speech engine', [['groq', 'Groq (Free/Fast)'], ['openai', 'OpenAI'], ['deepgram', 'Deepgram'], ['local', 'Local Offline']], sttId, (x) => act(`stt_provider:${x}`), 'stt_provider'),
      sttSel.id !== 'local' ? el('div', { className: 'setting' },
        el('span', {}, `${sttSel.name} key`, el('small', { textContent: sttSel.hasKey ? `Saved & active (engine: ${(v.sttEngine || 'local').toUpperCase()})` : 'Not set — using Local Parakeet fallback until key is added' })),
        el('span', { className: 'row-btns' },
          sttSel.site ? link(sttSel.id === 'groq' ? 'Get free key' : 'Get key', () => send({ type: 'open_link', url: sttSel.site }), { k: `sttsite:${sttSel.id}` }) : null,
          link(ui.key === sttKeyId ? 'Cancel' : sttSel.hasKey ? 'Change key' : 'Add key', () => toggleKey(sttKeyId), { k: `addkey:${sttKeyId}` }),
          sttSel.hasKey ? link('Remove', () => act(`stt_key_clear:${sttSel.id}`), { k: `sttclear:${sttSel.id}`, danger: true }) : null)) : null,
      sttSel.id !== 'local' ? keyForm(sttKeyId, sttSel.name, (key) => send({ type: 'panel_sttkey', provider: sttSel.id, key })) : null,
      !v.mac ? toggle('Low-RAM Cloud Voice (saves ~750 MB)', 'Unloads local Parakeet while keeping Neural OpenWakeWord (~25 MB) + Cloud STT active.', !!v.lowRamVoice, () => act('low_ram_voice'), 'low_ram_voice') : null);

    const wakeCard = group('Hands-Free Wake Word & Speaker Barge-In (AEC)', 'Control when the mic opens automatically and how you interrupt JARVIS mid-sentence.', null,
      v.wake ? toggle('Wake word', needs(v.wakeWord
        ? (v.wakeState === 'listening' ? `Listening for “Hey ${v.wakeName || 'JARVIS'}”.`
          : v.wakeState === 'paused' ? `Paused while speaking (“Hey ${v.wakeName || 'JARVIS'}”).`
          : v.wakeState === 'mic_denied' ? 'Mic blocked — allow desktop apps in Windows Privacy.'
          : `Say “Hey ${v.wakeName || 'JARVIS'}” to talk.`)
        : `Say “Hey ${v.wakeName || 'JARVIS'}” to talk.`), v.wakeWord, () => act('wakeword'), 'wakeword') : null,
      v.wake ? el('div', { className: 'setting' }, el('span', {}, 'Wake word name', el('small', { textContent: `Hey ${v.wakeName || 'JARVIS'}` })),
        link('Change', () => act('wakename'), { k: 'wakename' })) : null,
      v.wake && !v.mac ? el('div', { className: 'setting' },
        el('span', {}, 'Instant Neural Wake Pack (~4 MB)', el('small', { className: 'wrap', textContent: wakeDesc })),
        liveOnnx ? pill('ONNX ACTIVE', 'ok')
          : link(busyDl ? 'Downloading…' : corruptList.length ? 'Repair' : wp.installed ? 'Activate' : 'Download', () => { if (!busyDl) act('download_wake_pack'); }, { k: 'download_wake_pack' })) : null,
      v.wake && !v.mac ? (() => {
        const vp = j10().voiceProfile ?? { enrolled: false, enrolling: false, samples: 0, targetSamples: 3, strictness: 0.74, note: '' };
        return el('div', { className: 'setting' },
          el('span', {}, 'My Voice Calibration (Ignore TV / Other Voices)',
            el('small', { className: 'wrap', textContent: vp.enrolling ? (vp.note || `Say "Hey JARVIS" (${vp.samples}/${vp.targetSamples})…`) : vp.enrolled ? `Calibrated to your voice (${Math.round((vp.strictness || 0.74) * 100)}% strictness) + 85 Hz fan filter active.` : 'Optional: record 3x "Hey JARVIS" so only your voice wakes JARVIS.' })),
          el('span', { className: 'row-btns' },
            vp.enrolled ? pill('CALIBRATED', 'ok') : null,
            btn(vp.enrolling ? 'Restart' : vp.enrolled ? 'Recalibrate' : 'Calibrate My Voice', () => jact('voice_enroll_start'), { kind: 'primary mini', k: 'voice-enroll' }),
            (vp.enrolled || vp.enrolling) ? btn(vp.enrolling ? 'Cancel' : 'Clear', () => jact('voice_enroll_clear'), { kind: 'ghost mini', k: 'voice-enroll-clr' }) : null));
      })() : null,
      v.wake && !v.mac ? el('p', { className: 'sub', textContent: 'Owner voice match strictness' }) : null,
      v.wake && !v.mac ? picks('Voice strictness', [['0.68', 'Relaxed (68%)'], ['0.74', 'Balanced (74%)'], ['0.82', 'Strict (82%)']], String(j10().voiceStrictness ?? 0.74), (val) => jact('voice_strictness', { value: Number(val) }), 'voice-strictness') : null,
      !v.mac ? toggle('Speaker Barge-In (AEC)', 'Interrupt JARVIS mid-sentence even over speakers (loopback AEC activates ONLY while speaking).', v3.voiceBargeIn !== false, () => act('voice_barge_in'), 'voice_barge_in') : null,
      !v.mac ? el('p', { className: 'sub', textContent: 'Barge-in interrupt mode' }) : null,
      !v.mac ? picks('Barge-in interrupt mode', [['wake', 'Wake Word Only'], ['voice', 'Any Voice'], ['off', 'Off']], String(state.bargeInMode || 'wake'), (x) => act(`barge_in_mode:${x}`), 'barge_in_mode') : null,
      toggle('Auto-listen', needs(v.listenEvery ? 'Mic opens after every spoken reply.' : 'Mic opens when JARVIS asks you a question.'), v.autoListen, () => act('autolisten'), 'autolisten'),
      // Preserved verbatim for live.test.mjs contract
      toggle('Live conversation', needs(v.wake ? 'Say the wake word or “let’s talk”, then just keep talking. Bye, Esc or a pause ends it.' : 'Say “let’s talk”, then just keep talking. Bye, Esc or a pause ends it.'), v.liveVoice, () => act('livevoice'), 'livevoice'),
      v.autoListen && v.listenChoices ? el('div', { className: 'reveal' },
        toggle('Listen after every reply', needs('Keep the mic open after every answer.'), v.listenEvery, () => act('listenevery'), 'listenevery'),
        el('p', { className: 'sub', textContent: 'Mic wait timeout' }),
        picks('Mic wait timeout', v.listenChoices.map((s) => [String(s), `${s} s`]), String(v.listenSecs), (x) => act(`listensecs:${x}`), 'listensecs')) : null,
      toggle('Listen after reminders', needs('Say “snooze 10 minutes” right after a reminder fires.'), v.snoozeListen, () => act('snoozelisten'), 'snoozelisten'),
      v.wake ? el('p', { className: 'sub', textContent: 'Microphone sensitivity' }) : null,
      v.wake ? picks('Microphone sensitivity', [['0.2', 'Low'], ['0.5', 'Normal'], ['0.75', 'High'], ['0.95', 'Max']], String(v.micSensitivity ?? 0.5), (x) => act(`micsens:${x}`), 'micsens') : null,
      v.wake ? el('p', { className: 'sub', textContent: 'Silence pause before sending' }) : null,
      v.wake ? picks('Pause before sending', [['0.9', '0.9 s'], ['1', '1 s'], ['1.5', '1.5 s'], ['2', '2 s'], ['3', '3 s']], String(v.pauseSecs ?? 1), (x) => act(`pausesecs:${x}`), 'pausesecs') : null);

    return [micCard, sttCard, wakeCard];
  }

  // =========================================================================
  // 11. VOICE OUTPUT
  // =========================================================================
  function volumeRow() {
    const said = el('p', { className: 'why', 'aria-hidden': 'true' });
    const showV = (n) => { const t = n === 0 ? 'Muted' : `${n}%`; range.style.setProperty('--p', n / 100); range.setAttribute('aria-valuetext', t); said.textContent = t; };
    const range = el('input', { type: 'range', className: 'effort-range', min: 0, max: 100, step: 5, value: state.volume ?? 100, 'data-k': 'volume', 'aria-label': 'Volume',
      on: { input: (e) => showV(Number(e.target.value)), change: (e) => act(`volume:${e.target.value}`) } });
    showV(Number(range.value));
    return el('div', { className: 'effort' }, el('p', { className: 'sub', textContent: 'Master Volume' }), range, said);
  }
  function voiceOutPage() {
    const tts = TTS_NAMES[state.tts] ? state.tts : 'fish', T = TTS_NAMES[tts], local = tts === 'voicestudio', hasKey = local || !!state[`${tts}Key`];
    const shared = tts === 'gemini' && hasKey && !!state.geminiShared;
    const v3 = state.jarvisV3 ?? {}, prosody = j10().ttsProsody ?? { rate: '+6%', pitch: '-2Hz' };

    const edgeCard = group('JARVIS Edge Neural Voice ($0 · British Ryan)', 'Studio en-GB-RyanNeural (<450ms TTFA) with 0ms disk cache for frequent phrases & automatic offline SAPI failover.', null,
      toggle('Microsoft Edge Neural Voice', v3.ttsStatus?.circuitOpen
        ? `Failover active on offline Windows SAPI (${v3.ttsStatus.breakerReason || 'Edge unavailable'}) — click Reset Breaker or Test Voice.`
        : 'Uses free neural British voice with instant offline Windows SAPI fallback.', v3.edgeNeuralVoice !== false, () => act('edge_neural_voice'), 'edge_neural_voice'),
      el('p', { className: 'sub', textContent: 'Speech Rate' }),
      picks('Edge TTS rate', [['-10%', 'Calm (-10%)'], ['+0%', 'Normal'], ['+6%', 'Crisp (+6%)'], ['+12%', 'Fast (+12%)'], ['+18%', 'Rapid (+18%)']], prosody.rate, (r) => jact('tts_tuning', { rate: r, pitch: prosody.pitch }), 'tts-rate'),
      el('p', { className: 'sub', textContent: 'Voice Pitch' }),
      picks('Edge TTS pitch', [['-4Hz', 'Deep (-4Hz)'], ['-2Hz', 'JARVIS (-2Hz)'], ['+0Hz', 'Neutral'], ['+2Hz', 'Bright (+2Hz)']], prosody.pitch, (p) => jact('tts_tuning', { rate: prosody.rate, pitch: p }), 'tts-pitch'),
      el('div', { className: 'form-row' },
        btn('Test Voice', () => act('test_voice'), { kind: 'primary mini', k: 'test_voice_btn' }),
        btn('Reset Breaker', () => jact('tts_reset_breaker'), { kind: 'ghost mini', k: 'tts-reset-br' }),
        btn('Clear 0ms Phrase Cache', () => jact('tts_tuning', { clearCache: true }), { kind: 'ghost mini', k: 'tts-clr-cache' })));

    const audioCard = group('Audio, Sound Effects & Reply Persistence', null, null,
      volumeRow(),
      toggle('UI Sound effects', 'Subtle confirmation chimes and clicks.', state.sound, () => act('sound'), 'sound'),
      toggle('Keep replies on screen', state.keepReplies ? 'Replies stay up until clicked or dismissed with Esc.' : 'Replies auto-fade after reading time.', state.keepReplies, () => act('keepreplies'), 'keepreplies'));

    const paidCard = group('Optional Paid / Local Voice Providers (Fish / Gemini / VoiceStudio)', 'Upgrade to expressive paid voices or local VoiceStudio if desired.', null,
      picks('Paid voice mode', [['text', 'Use Edge/SAPI (Free)'], ['voice', `Use ${T}`]], state.replies, (x) => {
        if (x === 'voice' && !hasKey) { ui.key = tts; render(`key-${tts}`); note(`Add a ${T} key to enable ${T} voice.`); return; }
        act(`replies:${x}`);
      }, 'replies'),
      el('p', { className: 'sub', textContent: 'Provider' }),
      picks('Voice provider', Object.entries(TTS_NAMES), tts, (x) => {
        if (x !== 'voicestudio' && !state[`${x}Key`]) { ui.key = x; note(`Add a ${TTS_NAMES[x]} key below.`); }
        act(`tts:${x}`);
      }, 'tts'),
      tts === 'gemini' && hasKey && state.geminiVoices?.length ? el('div', { className: 'setting' },
        el('span', {}, 'Gemini voice'),
        el('span', { className: 'px field select' }, el('select', { 'aria-label': 'Gemini voice', on: { change: (e) => act(`geminivoice:${e.target.value}`) } },
          state.geminiVoices.map((g) => el('option', { value: g.id, textContent: `${g.id} · ${g.style}`, selected: g.id === state.geminiVoice }))))) : null,
      tts === 'gemini' && hasKey && state.geminiModels?.length ? picks('Gemini TTS model', state.geminiModels.map((c) => [c.id, c.name]), state.geminiModel, (x) => act(`geminimodel:${x}`), 'geminimodel',
        Object.fromEntries(state.geminiModels.map((c) => [c.id, `${GEMINI_WHY_LONG[c.id] ?? ''} ${geminiPrice(c)}`.trim()]))) : null,
      tts === 'fish' && state.replies === 'voice' && state.fishModels?.length ? [
        picks('Fish model', state.fishModels.map((c) => [c.id, c.name]), state.fishModel, (x) => act(`fishmodel:${x}`), 'fishmodel',
          Object.fromEntries(state.fishModels.map((c) => [c.id, `${WHY_LONG[c.id] ?? ''} ${price(c)}`.trim()]))),
        el('p', { className: `why${state.fishFree ? ' late' : ''}`, textContent: state.fishFree ? 'On Fish free tier' : WHY[state.fishModel] ?? '' }),
      ] : null,
      local ? (() => {
        const vs = state.studio ?? { checking: true }, voices = vs.voices ?? [];
        return [
          el('div', { className: 'setting' },
            el('span', {}, 'VoiceStudio', el('small', { textContent: vs.checking ? 'Checking…' : vs.ok ? `Connected${vs.engine ? ` · ${vs.engine}` : ''}` : vs.message || 'Not running' })),
            link('Check again', () => act('voicestudio_check'), { k: 'voicestudio_check' })),
          vs.ok && voices.length ? el('span', { className: 'px field select' }, el('select', { 'aria-label': 'VoiceStudio voice', on: { change: (e) => act(`studiovoice:${e.target.value}`) } },
            el('option', { value: 'default', textContent: 'Engine default', selected: !vs.voice }),
            voices.map((x) => el('option', { value: x.id, textContent: x.name, selected: x.id === vs.voice })))) : null,
        ];
      })() : [
        el('div', { className: 'setting' },
          el('span', {}, `${T} API Key`, el('small', { textContent: shared ? 'Shared with Providers page' : hasKey ? `Saved in ${where()}` : 'Not set' })),
          el('span', { className: 'row-btns' },
            link(ui.key === tts ? 'Cancel' : shared ? 'Use another' : hasKey ? 'Change' : 'Add', () => toggleKey(tts), { k: `addkey:${tts}` }),
            hasKey && !shared && ui.key !== tts ? armed('Remove', 'Confirm', `${tts}key-remove`, `${tts}key_remove`, `Remove ${T} key`) : null)),
        keyForm(tts, T, (key) => send({ type: `panel_${tts}key`, key })),
      ]);

    return [edgeCard, audioCard, paidCard];
  }

  // =========================================================================
  // 12. OVERLAY & SHORTCUTS
  // =========================================================================
  const SIZE_TIPS = { default: 'Full size holographic orb.', small: 'Half size for compact screens.', cursor: 'Compact pointer reticle.' };
  const SHORTCUT_LABELS = { summon: 'Show or hide JARVIS', snap: 'Snap & ask about an area', list: 'Open reminders list', palette: 'Open Command Palette' };
  const BIND_ROWS = [['talk', 'Talk to JARVIS'], ['summon', 'Show or hide JARVIS'], ['ask', 'Ask JARVIS'], ['list', 'Your list'], ['panel', 'Control Center']];
  const tiles = new Map();
  function lookTiles() {
    const g = tiles.get('_group') ?? el('div', { className: 'looks', role: 'radiogroup', 'aria-label': 'Look' });
    tiles.set('_group', g);
    g.replaceChildren(...(state.looks ?? []).map(([id, name]) => {
      let t = tiles.get(id);
      if (!t) {
        const cv = el('canvas', { 'aria-hidden': 'true' });
        const b = el('button', { className: 'px looktile', type: 'button', role: 'radio', 'data-k': `look:${id}` }, cv, el('span', { className: 'name', textContent: name }));
        const r = liveRoamie(cv, 104, 76, { look: id, y: 0.55, form: state.size, holoHeader: id === 'jarvis' });
        t = { b, r, waved: 0 };
        const wave = () => { if (r && Date.now() - t.waved > 3500) { t.waved = Date.now(); r.act('wave'); } };
        b.addEventListener('pointerenter', wave);
        b.addEventListener('focus', () => b.matches(':focus-visible') && wave());
        b.addEventListener('click', () => { if (state.look !== id) { r?.act('hype'); act(`look:${id}`); } });
        tiles.set(id, t);
        r?.appear('crt');
      }
      t.r?.setForm(state.size);
      const on = state.look === id;
      t.b.setAttribute('aria-checked', String(on)); t.b.tabIndex = on ? 0 : -1;
      t.b.dataset.tip = on ? `Active look: ${name}` : `Switch overlay appearance to ${name}`;
      return t.b;
    }));
    return g;
  }

  function displayPage() {
    const b10 = j10(), b = state.bind, sc = state.shortcuts, w = state.writeKeys;
    const lookCard = group('Holographic Overlay Look & Behavior', 'Smooth crisp Stark vector rendering by default (0 idle CPU when settled).', null,
      lookTiles(),
      el('p', { className: 'sub', textContent: 'Overlay Size' }),
      picks('Size', state.sizes ?? [['default', 'Default'], ['small', 'Small'], ['cursor', 'Cursor']], state.size, (x) => act(`size:${x}`), 'size', SIZE_TIPS),
      toggle('Classic Retro Dither (Opt-In)', 'Off = crisp Stark smooth vector/WebGL rendering. On = retro Bayer LED pixel grid.', !!b10.classicDither, () => jact('classic_dither_toggle'), 'classic-dither'),
      state.notch != null ? [
        el('p', { className: 'sub', textContent: 'Where JARVIS appears' }),
        picks('Where JARVIS appears', [['off', 'Beside cursor'], ['drop', 'Top Capsule'], ...(state.notchReal ? [['spread', 'Notch']] : [])], state.notch, (x) => act(`notch_${x}`), 'notch'),
      ] : null,
      toggle('Visible Cursor Glide & Cyan Ripple', 'JARVIS visibly glides to buttons with a Stark cyan target lock when clicking.', state.visibleCursor !== false, () => act('visible_cursor'), 'visible_cursor'),
      state.gameMode != null ? toggle('Fullscreen Game & Video Sidebar Mode', 'Automatically steps aside during fullscreen games & YouTube/Netflix video.', state.gameMode, () => act('gamemode'), 'gamemode') : null);

    let scCards;
    if (b) {
      scCards = [group('Global Shortcuts (Wayland)', 'Bind these commands in your desktop keyboard settings.', null,
        BIND_ROWS.filter(([k]) => b[k]).map(([k, label]) => el('div', { className: 'setting' },
          el('span', {}, label, ui.bindShown.has(k) ? el('small', { className: 'cmd', textContent: b[k] }) : null),
          link('Copy', () => send({ type: 'copy_bind', which: k }), { k: `bind-${k}` }))))];
    } else if (!sc) {
      scCards = [group('Global Shortcuts', 'Global shortcuts are not available on this OS.', null)];
    } else {
      scCards = [
        group('Global Hotkeys (Work From Any App)', 'Esc is NEVER hijacked passively — it only cancels active JARVIS speech, listening, or overlays.', null,
          sc.talk ? [
            el('p', { className: 'sub', textContent: 'Hold to talk (or tap for hands-free)' }),
            picks('Talk keys', sc.talk.pairs, sc.talk.value, (x) => act(`talk:${x}`), 'talk'),
          ] : null,
          w ? [
            el('p', { className: 'sub', textContent: 'Tap to type anywhere' }),
            picks('Type-to-ask keys', [...w.pairs, ['off', 'Off']], w.value, (x) => act(`write:${x}`), 'write'),
          ] : null,
          el('p', { className: 'sub', textContent: 'Action Hotkeys (Click Change, then press new combo · Esc cancels)' }),
          sc.keys.map(({ id, words }) => {
            const rec = ui.rec === id, label = SHORTCUT_LABELS[id] ?? id;
            return el('div', { className: `setting${rec ? ' recording' : ''}` },
              el('span', {}, label, el('small', { textContent: rec ? 'Press the new keys…' : words })),
              link(rec ? 'Cancel' : 'Change', () => { ui.rec = rec ? null : id; render(`rec-${id}`); }, { k: `rec-${id}` }));
          })),
      ];
    }
    return [lookCard, ...scCards];
  }

  // =========================================================================
  // 13. EDGE & FIREWALL (Security)
  // =========================================================================
  function securityPage() {
    const v3 = state.jarvisV3 ?? {}, b10 = j10(), eb = v3.edgeBridge ?? {}, vault = b10.vault ?? {};
    const edgeCard = group('Microsoft Edge Command Bridge', 'Executes Moodle downloads & page workflows in background tabs without stealing window focus.', null,
      el('div', { className: 'badge-row' },
        pill(eb.connected ? (eb.paused ? 'PAUSED' : 'CONNECTED') : 'STANDBY', eb.connected ? (eb.paused ? 'warn' : 'ok') : ''),
        eb.connected ? pill(`${eb.tabCount || 0} OPEN TABS`, 'cyan') : null),
      el('div', { className: 'setting' },
        el('span', {}, 'Active Edge Tab', el('small', { textContent: eb.activeTab?.title ? `${eb.activeTab.title} (${eb.activeTab.url || ''})` : 'Open Edge with the Pradip JARVIS extension to pair.' })),
        el('span', { className: 'row-btns' },
          btn('Copy Edge Token', () => act('copy_edge_token'), { kind: 'primary mini', k: 'sec-edge-tok' }),
          btn('Open Extension Folder', () => jact('edge_open_folder'), { kind: 'ghost mini', k: 'sec-edge-dir' }),
          eb.connected ? btn(eb.paused ? 'Resume Bridge' : 'Pause Bridge', () => jact('edge_toggle_pause'), { kind: 'ghost mini', k: 'sec-edge-pause' }) : null)));

    const shieldCard = group('Sacred Rule 4 Firewall & Independent Security Architecture', 'Hardcoded protections that cannot be overridden by prompts, webpages, or AI models.', null,
      el('div', { className: 'shield-grid' },
        el('div', { className: 'shield-item' },
          el('strong', { textContent: 'AU Banking & Password Vault Blocklist' }),
          el('span', { textContent: 'CommBank, Westpac, ANZ, NAB, Macquarie, ING, Up, myGov, ATO, 1Password, Bitwarden, KeePass — blocked in BOTH Edge extension AND sidecar.' })),
        el('div', { className: 'shield-item' },
          el('strong', { textContent: 'Value-Blind Autofill Only' }),
          el('span', { textContent: 'JARVIS never reads, stores, or types passwords/OTPs — only detects boolean autofill presence and pauses for your click.' })),
        el('div', { className: 'shield-item' },
          el('strong', { textContent: 'Prompt-Injection Taint Shield' }),
          el('span', { textContent: v3.tainted ? `ESCALATED (${v3.taintSource || 'external data'}) — risky tools forced to ask approval.` : 'ARMED — untrusted web/DOM/email reads automatically escalate action approvals.' })),
        el('div', { className: 'shield-item' },
          el('strong', { textContent: 'DPAPI Auth Vault & NetGuard' }),
          el('span', { textContent: `${vault.brand || 'Pradip-JARVIS'} · DPAPI ${vault.dpapiActive ? 'ACTIVE' : 'FALLBACK'} · ${vault.keyCount || 0} vault key(s) · ${vault.netGuardHosts || 0} allowlisted LLM hosts.` }))));

    const permsCard = group('Desktop Action Permissions', 'Control whether JARVIS may edit files, run shell commands, or click UI controls.', null,
      toggle('Allow file edits and commands', 'Permits modifying files and running approved Windows commands.', state.actions, () => act('actions'), 'actions'),
      state.actions ? toggle('Skip Allow prompts (Safe actions only)', 'Blocked, banking, password, and tainted steps ALWAYS remain blocked or ask.', state.skipAllow, () => act('skipallow'), 'skipallow') : null);

    return [edgeCard, shieldCard, permsCard];
  }

  // =========================================================================
  // 14. DIAGNOSTICS & SYSTEM
  // =========================================================================
  let news = null;
  fetch('whatsnew.json').then((r) => r.json()).then((d) => { news = Array.isArray(d?.updates) ? d.updates : []; })
    .catch(() => { news = []; }).finally(() => { if (state && tab === 'system') render(); });
  const KIND = { new: 'New', improved: 'Improved', fixed: 'Fixed', removed: 'Removed' };
  const KEN = [
    ['Upstream Roamies Source (AGPL-3.0)', 'https://github.com/KenKaiii/Roamies'],
    ['Ken Kai YouTube (@kenkaidoesai)', 'https://www.youtube.com/@kenkaidoesai'],
  ];

  function systemPage() {
    const sb = j10().selfBench ?? {}, v3 = state.jarvisV3 ?? {};
    const healthCard = group('Live System Health & Self-Bench', 'Target: smooth ≤ 1.5 GB total RAM & < 1.5% idle CPU.', null,
      el('div', { className: 'usage-cards' },
        el('div', { className: 'usage-card' }, el('span', { className: 'k', textContent: 'Sidecar RSS' }), el('span', { className: 'v', textContent: sb.rssMb != null ? `${sb.rssMb} MB` : '—' })),
        el('div', { className: 'usage-card' }, el('span', { className: 'k', textContent: 'V8 Heap' }), el('span', { className: 'v', textContent: sb.heapMb != null ? `${sb.heapMb} MB` : '—' })),
        el('div', { className: 'usage-card' }, el('span', { className: 'k', textContent: 'Free RAM' }), el('span', { className: 'v', textContent: sb.freeRamMb != null ? `${(sb.freeRamMb / 1024).toFixed(1)} GB` : '—' })),
        el('div', { className: 'usage-card' }, el('span', { className: 'k', textContent: 'Uptime' }), el('span', { className: 'v', textContent: sb.uptimeSec != null ? fmtUptime(sb.uptimeSec) : '—' }))),
      el('div', { className: 'form-row' },
        btn('Refresh Health', () => jact('self_bench'), { kind: 'primary mini', k: 'sys-bench' }),
        btn('Copy Redacted Diagnostics', () => act('copy_diag'), { kind: 'ghost mini', k: 'copy_diag' }),
        btn('Save Diagnostics File', () => act('diagnostics'), { kind: 'ghost mini', k: 'diagnostics' }),
        btn('Open Logs Folder', () => act('logs'), { kind: 'ghost mini', k: 'logs' }),
        state.problem ? btn('Copy Last Error', copyProblem, { kind: 'ghost mini', k: 'copy-problem' }) : null));

    const winCard = group('Windows 11 App Behavior & Safe-Mode Recovery', 'Data lives safely in ~/Roamies/Data (never touched by Safe-Mode Reset).', null,
      state.os === 'win' ? toggle('Keep Control Center Pinned (Desktop App Mode)', 'Stays open and maximizable like a normal Windows 11 app.', v3.panelPinned !== false, () => {
        const next = v3.panelPinned === false;
        if (TAURI) invoke('panel_set_pin', { pinned: next }).catch(() => {});
        act('panel_pin');
      }, 'panel_pin') : null,
      state.login ? toggle('Start Pradip JARVIS at Windows login', 'Launches silently to tray on boot.', state.login.on, () => act('login'), 'login') : null,
      state.recentActivity != null ? toggle('Keep recent activity log on Home', 'Clears automatically when JARVIS quits.', state.recentActivity, () => act('recentactivity'), 'recentactivity') : null,
      el('div', { className: 'setting' },
        el('span', {}, 'Safe-Mode Reset (Settings Only)', el('small', { textContent: 'Resets experimental router/voice/dither toggles to safe defaults without touching memories, finance DB, or API keys.' })),
        armed('Reset Defaults', 'Confirm Reset', 'safe-mode-reset', () => jact('safe_mode_reset'), 'Reset experimental settings safely')),
      el('div', { className: 'form-row' },
        btn('Re-open Setup Guide', () => act('setup', true), { kind: 'ghost mini', k: 'setup' })));

    const updates = Array.isArray(news) ? news.slice(0, 3).flatMap((u) => (u.items ?? []).map((it) => ({ ...it, version: u.version, date: u.date }))) : [];
    const aboutCard = group(`About Pradip JARVIS v${state.version} (Super Build #10)`, 'Stark-Obsidian Windows 11 personal AI assistant fork of open-source Roamies (AGPL-3.0).', null,
      el('div', { className: 'links' }, KEN.map(([label, url]) => link(label, () => send({ type: 'open_link', url }), { k: `about-${label}` }))),
      updates.length ? [
        el('p', { className: 'sub', textContent: "What's New in Build #10 & Recent Releases" }),
        el('ul', { className: 'list', 'aria-label': "What's new" }, updates.slice(0, 8).map((r) => el('li', { className: `item wn${r.version === state.version ? ' fresh' : ''}` },
          el('div', { className: 'wn-top' },
            el('span', { className: 'wn-title', textContent: r.title }),
            el('span', { className: `wn-kind k-${r.kind}`, textContent: KIND[r.kind] ?? r.kind })),
          el('span', { className: 'wn-date', textContent: `v${r.version} · ${r.date}` }),
          el('p', { className: 'wn-text', textContent: r.text })))),
      ] : null);

    return [healthCard, winCard, aboutCard];
  }

  // ---------------------------------------------------------------- Render & Navigation
  const PANES = {
    home: homePage,
    workspaces: workspacesPage,
    router: routerPage,
    providers: providersPage,
    skills: skillsPage,
    koi: koiPage,
    finance: financePage,
    recipes: recipesPage,
    memory: memoryPage,
    mic: micPage,
    voiceout: voiceOutPage,
    display: displayPage,
    security: securityPage,
    system: systemPage,
  };
  const PAGES = new Map(Object.entries(PANES));
  const LEGACY_TAB_MAP = {
    model: 'providers', settings: 'providers',
    abilities: 'skills', connections: 'skills', routines: 'skills',
    appearance: 'display', shortcuts: 'display',
    speaking: 'voiceout', listening: 'mic',
    general: 'system', about: 'system', whatsnew: 'system',
  };

  function render(focusKey, animate = false) {
    if (!state) return;
    const active = document.activeElement;
    if (!focusKey && !animate && active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName) && active.closest?.('.pane')) { deferred = true; return; }
    deferred = false;
    const keep = focusKey ?? active?.dataset?.k ?? (active?.id && /^(key-|home-ask|find-facts|rag-|ol-)/.test(active.id) ? active.id : null);
    hideTip();
    const pane = $(`pane-${tab}`);
    if (!pane) return;
    const scroller = pane.closest('.body');
    const scroll = scroller ? scroller.scrollTop : 0;
    head();
    const same = render.tab === tab; render.tab = tab;
    const before = new Set([...pane.querySelectorAll('[data-anim]')].filter(shown).map((n) => n.dataset.anim));
    const found = PAGES.get(tab);
    const page = typeof found === 'function' ? found : homePage;
    pane.replaceChildren(...page().flat().filter(Boolean));
    pane.classList.remove('paged');
    keepGone();
    if (scroller) scroller.scrollTop = scroll;
    if (same && !animate) for (const n of pane.querySelectorAll('[data-anim]')) if (shown(n) && !before.has(n.dataset.anim)) grow(n, true);
    pane.classList.toggle('enter', animate);
    if (animate) {
      let i = 0;
      for (const n of pane.children) n.style.setProperty('--i', Math.min(i++, 8));
      clearTimeout(render.t); render.t = setTimeout(() => pane.classList.remove('enter'), 450);
    }
    if (keep) (document.querySelector(`.pane [data-k="${CSS.escape(keep)}"]`) ?? document.getElementById(keep))?.focus();
  }
  const refresh = (focusKey) => render(focusKey);
  document.addEventListener('focusout', (e) => { if (deferred && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName || '')) setTimeout(() => deferred && render(), 0); });
  let resizeTimer = 0;
  addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => state && render(), 120); });

  const copyProblem = () => send({ type: 'copy_problem', from: 'panel' });
  let noteTimer = 0;
  function note(text, bad = false, copy = false) {
    const n = $('note');
    if (!n) return;
    n.replaceChildren(el('span', { textContent: text, title: text }), ...(copy ? [link('Copy details', copyProblem, { k: 'note-copy' })] : []));
    n.removeAttribute('title'); n.className = `note${bad ? ' bad' : ''}`; n.hidden = false;
    clearTimeout(noteTimer); noteTimer = setTimeout(() => { n.hidden = true; }, copy ? 20000 : bad ? 9000 : 5000);
  }

  const TABS = Object.keys(PANES);
  const navi = (t) => $(`nav-${t}`);
  function show(name, focus = false) {
    if (LEGACY_TAB_MAP[name]) name = LEGACY_TAB_MAP[name];
    if (!Object.hasOwn(PANES, name)) name = 'home';
    const changed = name !== tab;
    if (!changed && !focus) return;
    tab = name;
    disarm(); ui.key = null; ui.rec = null;
    for (const t of TABS) {
      const nb = navi(t), pn = $(`pane-${t}`);
      if (nb) { if (t === name) nb.setAttribute('aria-current', 'page'); else nb.removeAttribute('aria-current'); }
      if (pn) pn.hidden = t !== name;
    }
    const scroller = $('pane-' + name)?.closest('.body');
    if (scroller) scroller.scrollTop = 0;
    render(null, changed);
    const nb = navi(name);
    if (changed && nb) { nb.classList.remove('ping'); void nb.offsetWidth; nb.classList.add('ping'); }
    if (focus && nb) nb.focus();
  }
  document.querySelector('.side')?.addEventListener('animationend', (e) => e.target.classList.remove('ping'));
  for (const t of TABS) navi(t)?.addEventListener('click', () => show(t));

  document.querySelector('.side')?.addEventListener('keydown', (e) => {
    const i = TABS.indexOf(e.target.dataset?.page);
    if (i < 0) return;
    const n = TABS.length;
    const j = e.key === 'ArrowDown' ? (i + 1) % n : e.key === 'ArrowUp' ? (i + n - 1) % n : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1;
    if (j >= 0) { e.preventDefault(); show(TABS[j], true); }
  });

  const KEY_CODE = /^(Key[A-Z]|Digit\d|F\d{1,2}|Space|Backquote|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Comma|Period|Slash)$/;
  document.addEventListener('keydown', (e) => {
    const which = ui.rec;
    if (!which) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.key === 'Escape') { ui.rec = null; render(`rec-${which}`); return; }
    if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key) || !KEY_CODE.test(e.code)) return;
    const mods = [e.ctrlKey && 'Control', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Command'].filter(Boolean);
    if (!mods.some((x) => x !== 'Shift')) { note(state.os === 'mac' ? 'Hold Control, Option or Command too.' : 'Hold Ctrl or Alt too.', true); return; }
    ui.rec = null;
    act(`shortcut:${which}:${[...mods, e.code].join('+')}`);
    render(`rec-${which}`);
  }, true);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !e.defaultPrevented && tipFor) { e.preventDefault(); hideTip(); return; }
    if (e.key === 'Escape' && !e.defaultPrevented) { const was = ui.arm; if (ui.key) closeKey(); else if (disarm()) render(was ?? undefined); else hide(); return; }
    const g = e.target.closest?.('[role="radiogroup"]');
    if (!g || !['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(e.key)) return;
    e.preventDefault();
    const all = [...g.querySelectorAll('[role="radio"]')], i = all.indexOf(e.target);
    const next = all[(i + (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length];
    next?.click();
    const k = next?.dataset.k;
    if (k) { next.focus(); setTimeout(() => document.querySelector(`[data-k="${CSS.escape(k)}"]`)?.focus(), 200); }
  });
  setInterval(() => { if (tab === 'home' && !document.hidden) render(); }, 30000);

  const body = $('frame');
  body?.addEventListener('animationend', (e) => {
    if (e.target !== body) return;
    if ((e.animationName === 'panel-in' || e.animationName === 'crt-on') && body.classList.contains('opening')) body.classList.remove('opening');
    else if ((e.animationName === 'panel-out' || e.animationName === 'crt-off') && body.classList.contains('shutting')) { body.classList.remove('shutting'); body.classList.add('shut'); stopAnim(); }
  });
  window.__panelOpen = (fromBottom = false) => {
    body?.classList.remove('shut', 'shutting', 'opening');
    startAnim();
    if (avatar) { avatar.kit.vanish(null, true); setTimeout(() => { avatar.appear(); if (Date.now() - seen.opened > 10 * 60e3) setTimeout(() => avatar.act('wave'), 500); seen.opened = Date.now(); }, REDUCED.matches ? 0 : 120); }
    body?.classList.toggle('from-bottom', !!fromBottom);
    if (REDUCED.matches) return render(null, false);
    if (body) { void body.offsetWidth; body.classList.add('opening'); }
    render(null, true);
  };
  window.__panelShut = () => {
    disarm(); ui.key = null; unarmQuit();
    body?.classList.remove('opening');
    stopAnim();
    if (REDUCED.matches) { body?.classList.add('shut'); return; }
    body?.classList.add('shutting');
  };
  document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest?.('#head-quit')) unarmQuit();
    if (ui.arm && !e.target.closest?.('.arm[aria-pressed="true"], .ibtn[aria-pressed="true"]')) {
      const text = document.querySelector('.pane .arm[aria-pressed="true"]');
      disarm(); calmIcons(); if (text) render();
    }
  }, true);

  window.__panel = (m) => {
    if (!m || typeof m !== 'object') return;
    if (m.kind === 'state') {
      const first = !state; state = m.state;
      ui.ollamaForm = null; // sync fresh config from sidecar
      if (ui.arm && !document.querySelector(`[data-k="${CSS.escape(ui.arm)}"]`)) ui.arm = null;
      render(null, first);
      if (m.state.tab) show(m.state.tab, true);
    }
    else if (m.kind === 'nav' && m.page) show(m.page, true);
    else if (m.kind === 'note') note(m.text, m.bad, m.copy);
    else if (m.kind === 'reply_preview' && typeof m.text === 'string') { ui.lastReply = { text: m.text, at: m.at || Date.now() }; if (tab === 'home') render(); }
    else if (m.kind === 'rag_results') { ui.ragHits = Array.isArray(m.hits) ? m.hits : []; if (tab === 'koi') render(); }
    else if (m.kind === 'cleaning_quote' && m.draft) { ui.quoteDraft = m.draft; if (tab === 'finance') render(); }
    else if (m.kind === 'recipe_result') { ui.recipeResult = { id: m.id, result: m.result }; if (tab === 'recipes') render(); }
    else if (m.kind === 'diag_copy' && typeof m.text === 'string') { navigator.clipboard?.writeText?.(m.text).catch(() => {}); }
    else if (m.kind === 'copied' && m.which === 'problem') note(m.ok ? 'Copied the error details.' : "Couldn't copy error details.", !m.ok);
    else if (m.kind === 'copied') {
      if (!m.ok && state?.bind?.[m.which]) { ui.bindShown.add(m.which); render(`bind-${m.which}`); }
      note(m.ok ? 'Copied shortcut command.' : 'Select and copy the command manually.', !m.ok);
    }
  };
  send({ type: 'panel_open' });
  window.__panelOpen();

  // ---------------------------------------------------------------- Preview Mode (browser & VM testing)
  function preview() {
    document.title = 'Pradip JARVIS v3.3.0 — Control Center (Preview)';
    const at = Date.now();
    const s = {
      version: '3.4.0', os: 'win', snap: true,
      status: { state: 'ready', text: 'Ready' }, busy: false, canNew: true,
      model: { provider: 'anthropic', id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', providerLabel: 'Anthropic' },
      providers: [
        { id: 'anthropic', label: 'Anthropic', on: true, method: 'oauth', key: true, signedIn: true, models: [{ id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', levels: ['low', 'medium', 'high'] }] },
        { id: 'gemini', label: 'Gemini', on: true, method: 'key', key: true, keySaved: true, models: [{ id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', levels: ['high'] }] },
        { id: 'local', label: 'Local models', on: true, method: 'local', models: [{ id: 'local/ollama/qwen3:4b', name: 'qwen3:4b (Ollama)', levels: [] }], textModels: [] },
      ],
      localServers: [{ id: 'ollama', label: 'Ollama', custom: false, baseUrl: null, on: true, note: '' }],
      recent: [{ at: at - 20e3, kind: 'did', text: 'Indexed KOI ICT301 Week 6 notes' }],
      recentActivity: true,
      usage: { requests: 12, tokens: 24500, input: 14000, cacheRead: 82000, out: 10500 },
      usageHistory: [12, 18, 9, 25, 31, 14, 24].map((k, i) => ({ day: new Date(at - (6 - i) * 864e5).toLocaleDateString('en-CA'), tokens: k * 1000, requests: k })),
      usageTotals: { week: { tokens: 133000, requests: 133 }, month: { tokens: 420000, requests: 410 } },
      tokenInspector: { cap: { exceeded: false, used: 24500, cap: 150000, percent: 16 }, byProvider: { anthropic: { tokens: 18000 }, gemini: { tokens: 6500 } } },
      dailyTokenCap: 150000,
      bargeInMode: 'wake',
      routerStatus: { openBreakers: [], lastRoute: { tier: 'fast', provider: 'anthropic', model: 'claude-haiku-5-5' } },
      facts: [{ id: 'f1', text: 'Studying BIT at KOI Sydney' }],
      commitments: [{ id: 'c1', text: 'Submit ICT301 lab', when: 'Fri, 17:00', overdue: false }],
      jobs: [], skills: [], connections: [], trustAll: false, learnSkills: true,
      name: 'JARVIS', look: 'jarvis', looks: [['classic', 'Roamie'], ['jarvis', 'JARVIS'], ['glayos', 'GlayOS'], ['ultren', 'Ultren'], ['anime', 'Anime Girl'], ['sarah', 'Sarah'], ['adrian', 'Adrian'], ['rita', 'Rita X']],
      size: 'default', sizes: [['default', 'Default'], ['small', 'Small'], ['cursor', 'Cursor']],
      replies: 'text', keepReplies: false, tts: 'fish', sound: true, volume: 100, actions: true, skipAllow: false, lite: false, tokenSaver: true, visibleCursor: true,
      hybrid: { on: true, jobs: [{ kind: 'code', label: 'Coding', value: '' }], active: '' },
      subagents: { on: false, delegate: 'ask', crew: [{ id: 'scout', label: 'Scout', hint: 'Web research.', value: '', via: '', uses: '' }] },
      efforts: { default: '' },
      fallbacks: { on: true, slots: ['gemini:gemini-3.8-flash', ''], limited: [], using: '' },
      voice: { on: true, keys: 'Ctrl+Alt', ready: true, mac: false, autoListen: true, liveVoice: true, listenEvery: false, listenSecs: 8, listenChoices: [3, 5, 8, 10], snoozeListen: true, wake: true, wakeWord: true, wakeName: 'Jarvis', wakeState: 'listening', micSensitivity: 0.5, pauseSecs: 1.0, sttProvider: 'groq', sttEngine: 'groq', sttProviders: [{ id: 'groq', name: 'Groq Whisper', site: 'https://console.groq.com/keys', hasKey: true }], lowRamVoice: false, mics: [{ id: 'default', name: 'Array Mic' }], mic: '', micAuto: 'Array Mic', download: null },
      shortcuts: { talk: { value: 'control+option', pairs: [['control+option', 'Ctrl+Alt']] }, keys: [{ id: 'summon', words: 'Ctrl+Shift+S' }, { id: 'snap', words: 'Ctrl+Shift+A' }, { id: 'list', words: 'Ctrl+Shift+L' }, { id: 'palette', words: 'Ctrl+Shift+Space' }] },
      writeKeys: { value: 'off', pairs: [['option+shift', 'Alt+Shift']] },
      notch: 'off', notchReal: false, brief: { on: true, todoist: false, canTodoist: true }, focus: { until: null, task: '', list: ['YouTube', 'Reddit'] }, sync: { dir: '', at: null, error: null }, gameMode: true, login: { on: true },
      update: { available: null, installing: false, checking: false, result: null },
      jarvisV3: { edgeNeuralVoice: true, ttsStatus: { circuitOpen: false }, fsmState: 'IDLE', voiceBargeIn: true, sileroVad: true, openWakeWord: true, wakePack: { installed: true, missing: [], corrupt: [] }, panelPinned: true, tainted: false, edgeBridge: { connected: true, paused: false, tabCount: 4, activeTab: { title: 'KOI Moodle', url: 'https://moodle.koi.edu.au' } }, liveFront: { app: 'Code', title: 'Roamies' }, cacheHitPct: 85 },
      jarvis10: {
        hybridCascade: true, allowZdrForSensitive: true, allowPaidBurst: true, sessionPrivacyLatch: false, koiGroundedOnly: false, classicDither: false,
        ollamaConfig: { modelsDir: 'G:\\OllamaModels', keepAlive: '2m', fastModel: 'qwen3:4b', visionModel: 'gemma4:e2b' },
        routerKeys: [{ id: 'groq', label: 'Groq (Free Fast LLM + Whisper STT)', hasKey: true }, { id: 'nvidia', label: 'NVIDIA NIM', hasKey: false }],
        vault: { brand: 'Pradip-JARVIS-v3.3', dpapiActive: true, keyCount: 2, netGuardHosts: 14 },
        rag: { docCount: 3, chunkCount: 42, bySubject: [{ subject: 'ICT301', docs: 3 }], docs: [{ id: 'd1', subject: 'ICT301', title: 'Week 6 Cloud Architecture.pdf', chunks: 14, kind: 'lecture' }] },
        recipes: [{ id: 'koi_moodle_week_download', name: 'KOI Moodle Week N Download', description: 'Downloads Week N lecture files', kind: 'edge_workflow', builtin: true }],
        triggers: { triggers: [{ id: 'koi_deadlines', label: 'KOI Deadlines Watch', enabled: true }, { id: 'bills_due', label: 'AUD Bill Watch', enabled: true }], recentAlerts: [] },
        workspacePresets: { koi_study: { label: 'KOI Study', desc: 'Moodle + Word', builtin: true }, coding: { label: 'Coding Studio', desc: 'VS Code + Terminal', builtin: true }, cleaning_ops: { label: 'Sydney Cleaning Ops', desc: 'Calendar + Excel', builtin: true } },
        finance: { summary: { formatted: { income: 'AUD $2,400.00', expense: 'AUD $890.00', net: 'AUD $1,510.00' } }, recent: [], bills: [] },
        memoryV3: { items: [{ id: 'm1', category: 'personal_profile', key: 'name', content: 'Pradip Chaudhary' }], ftsReady: true },
        clipboardRing: [{ id: 'c1', text: 'Sample scrubbed snippet', app: 'Code', at: at - 10e3 }],
        ttsProsody: { rate: '+6%', pitch: '-2Hz' },
        selfBench: { rssMb: 92, heapMb: 44, freeRamMb: 5400, totalRamMb: 15800, uptimeSec: 360, fsmState: 'IDLE' },
      },
    };
    setTimeout(() => window.__panel({ kind: 'state', state: s }), 0);
    return async (cmd, args) => { if (cmd === 'sidecar_send') console.log('[preview]', JSON.stringify(args.msg)); return null; };
  }
})();

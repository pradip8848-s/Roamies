// Pradip JARVIS Edge Extension — Content Script Engine.
// Provides fast semantic DOM + open Shadow DOM reading, React/Vue-safe interaction,
// HTML5 video/audio control, hardcoded password firewall, cyan Iron Man targeting reticle,
// and double-Esc instant kill switch.
(() => {
  if (window.__jarvisEdgeContentLoaded) return;
  window.__jarvisEdgeContentLoaded = true;

  const safety = globalThis.__jarvisEdgeSafety || {
    isProtectedField: (m) => String(m?.type || '').toLowerCase() === 'password',
    isHighImpactAction: () => false,
  };

  let refMap = new Map();
  let pillTimer = null;
  let reticleTimer = null;
  let lastEscAt = 0;

  // ---------- Double-Esc Emergency Kill Switch ----------
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const now = Date.now();
    if (now - lastEscAt < 450) {
      lastEscAt = 0;
      try { chrome.runtime.sendMessage({ type: 'emergency_pause' }); } catch {}
      showHudPill('EMERGENCY PAUSE ACTIVATED', true);
    } else {
      lastEscAt = now;
    }
  }, true);

  // ---------- Hardcoded Password & Secret Field Firewall ----------
  function getFieldLabel(el) {
    if (!el) return '';
    const aria = el.getAttribute?.('aria-label') || '';
    if (aria) return aria.trim();
    const labelledBy = el.getAttribute?.('aria-labelledby');
    if (labelledBy) {
      const text = labelledBy.split(/\s+/).map((id) => document.getElementById(id)?.textContent || '').join(' ').trim();
      if (text) return text;
    }
    if (el.id) {
      try {
        const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (lbl?.textContent) return lbl.textContent.trim();
      } catch {}
    }
    const parentLabel = el.closest?.('label');
    if (parentLabel?.textContent) return parentLabel.textContent.trim().slice(0, 120);
    return (el.getAttribute?.('placeholder') || el.getAttribute?.('title') || '').trim();
  }

  function isProtectedElement(el) {
    if (!el || el.nodeType !== 1) return false;
    return safety.isProtectedField({
      type: el.getAttribute?.('type') || el.type || '',
      autocomplete: el.getAttribute?.('autocomplete') || '',
      name: el.getAttribute?.('name') || '',
      id: el.id || '',
      placeholder: el.getAttribute?.('placeholder') || '',
      ariaLabel: el.getAttribute?.('aria-label') || '',
      label: getFieldLabel(el),
    });
  }

  // ---------- Iron Man Holographic Reticle & Status Pill ----------
  function ensureHudStyles() {
    if (document.getElementById('jarvis-edge-hud-style')) return;
    const style = document.createElement('style');
    style.id = 'jarvis-edge-hud-style';
    style.textContent = `
      #jarvis-edge-reticle {
        position: fixed; pointer-events: none; z-index: 2147483647;
        border: 1.5px solid rgba(0, 229, 255, 0.92);
        border-radius: 6px;
        box-shadow: 0 0 18px rgba(0, 229, 255, 0.55), inset 0 0 12px rgba(0, 229, 255, 0.18);
        background: rgba(0, 229, 255, 0.06);
        transition: opacity 0.28s ease, transform 0.2s ease;
      }
      #jarvis-edge-reticle::before, #jarvis-edge-reticle::after {
        content: ""; position: absolute; width: 10px; height: 10px;
        border-color: #7ef9ff; border-style: solid;
      }
      #jarvis-edge-reticle::before { top: -3px; left: -3px; border-width: 2.5px 0 0 2.5px; }
      #jarvis-edge-reticle::after { bottom: -3px; right: -3px; border-width: 0 2.5px 2.5px 0; }
      #jarvis-edge-pill {
        position: fixed; top: 14px; right: 16px; z-index: 2147483647;
        pointer-events: none;
        display: flex; align-items: center; gap: 8px;
        padding: 7px 13px; border-radius: 999px;
        background: rgba(4, 14, 28, 0.90);
        border: 1px solid rgba(0, 229, 255, 0.65);
        box-shadow: 0 0 22px rgba(0, 229, 255, 0.28);
        color: #d8fbff; font: 600 11.5px/1.2 "Segoe UI", system-ui, sans-serif;
        letter-spacing: 0.06em; text-transform: uppercase;
        backdrop-filter: blur(8px);
        transition: opacity 0.25s ease;
      }
      #jarvis-edge-pill.warn { border-color: rgba(255, 152, 0, 0.85); color: #ffe0a3; }
      #jarvis-edge-pill .dot {
        width: 7px; height: 7px; border-radius: 50%;
        background: #00e5ff; box-shadow: 0 0 10px #00e5ff;
      }
      #jarvis-edge-pill.warn .dot { background: #ff9800; box-shadow: 0 0 10px #ff9800; }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  function showHudPill(label, warn = false) {
    try {
      ensureHudStyles();
      let pill = document.getElementById('jarvis-edge-pill');
      if (!pill) {
        pill = document.createElement('div');
        pill.id = 'jarvis-edge-pill';
        document.documentElement.appendChild(pill);
      }
      pill.className = warn ? 'warn' : '';
      pill.innerHTML = '';
      const dot = document.createElement('span');
      dot.className = 'dot';
      const txt = document.createElement('span');
      txt.textContent = `J.A.R.V.I.S. • ${String(label || 'ACTIVE').slice(0, 56)}`;
      pill.append(dot, txt);
      pill.style.opacity = '1';
      clearTimeout(pillTimer);
      pillTimer = setTimeout(() => { if (pill) pill.style.opacity = '0'; }, 2400);
    } catch {}
  }

  function highlightElement(el, durationMs = 850) {
    try {
      if (!el?.getBoundingClientRect) return;
      ensureHudStyles();
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      let box = document.getElementById('jarvis-edge-reticle');
      if (!box) {
        box = document.createElement('div');
        box.id = 'jarvis-edge-reticle';
        document.documentElement.appendChild(box);
      }
      const pad = 4;
      box.style.left = `${Math.max(0, r.left - pad)}px`;
      box.style.top = `${Math.max(0, r.top - pad)}px`;
      box.style.width = `${r.width + pad * 2}px`;
      box.style.height = `${r.height + pad * 2}px`;
      box.style.opacity = '1';
      clearTimeout(reticleTimer);
      reticleTimer = setTimeout(() => { if (box) box.style.opacity = '0'; }, durationMs);
    } catch {}
  }

  // ---------- Deep Visibility & Semantic Element Walker ----------
  function isVisible(el) {
    if (!el || el.nodeType !== 1) return false;
    const style = window.getComputedStyle(el);
    if (!style || style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  }

  const INTERACTIVE_SEL = [
    'a[href]',
    'button',
    'input:not([type="hidden"])',
    'textarea',
    'select',
    'summary',
    '[role="button"]',
    '[role="link"]',
    '[role="tab"]',
    '[role="menuitem"]',
    '[role="checkbox"]',
    '[role="radio"]',
    '[role="switch"]',
    '[role="combobox"]',
    '[role="textbox"]',
    '[contenteditable="true"]',
    '[contenteditable=""]',
  ].join(',');

  function collectRoots(rootDoc, out = []) {
    out.push(rootDoc);
    const walker = (node) => {
      let children;
      try { children = node.querySelectorAll('*'); } catch { return; }
      for (const el of children) {
        if (el.shadowRoot) {
          out.push(el.shadowRoot);
          walker(el.shadowRoot);
        }
        if (el.tagName === 'IFRAME') {
          try {
            if (el.contentDocument?.body) collectRoots(el.contentDocument, out);
          } catch {}
        }
      }
    };
    walker(rootDoc);
    return out;
  }

  function describeElement(el) {
    const tag = el.tagName.toLowerCase();
    const protectedField = isProtectedElement(el);
    if (protectedField) {
      return {
        tag,
        type: 'password',
        role: el.getAttribute('role') || 'textbox',
        label: '[PROTECTED_PASSWORD_FIELD]',
        protected: true,
      };
    }
    const label = (
      el.getAttribute('aria-label')
      || getFieldLabel(el)
      || (tag === 'input' || tag === 'textarea' ? el.getAttribute('placeholder') : '')
      || el.innerText
      || el.textContent
      || el.getAttribute('title')
      || ''
    ).replace(/\s+/g, ' ').trim().slice(0, 100);

    const item = {
      tag,
      role: el.getAttribute('role') || undefined,
      type: tag === 'input' ? (el.getAttribute('type') || 'text') : undefined,
      label,
    };
    if (tag === 'a' && el.href) item.href = el.href.slice(0, 180);
    if ((tag === 'input' || tag === 'textarea' || tag === 'select') && !protectedField) {
      if (el.type === 'checkbox' || el.type === 'radio') item.checked = !!el.checked;
      else if (el.value) item.value = String(el.value).slice(0, 80);
    }
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') item.disabled = true;
    return item;
  }

  function indexInteractiveElements(maxElements = 160) {
    refMap = new Map();
    const seen = new Set();
    const elements = [];
    const roots = collectRoots(document);
    const chromeOffsetY = Math.max(0, window.outerHeight - window.innerHeight);

    for (const r of roots) {
      let nodes;
      try { nodes = r.querySelectorAll(INTERACTIVE_SEL); } catch { continue; }
      for (const el of nodes) {
        if (seen.has(el) || !isVisible(el)) continue;
        seen.add(el);
        const desc = describeElement(el);
        if (!desc.label && desc.tag !== 'input' && desc.tag !== 'textarea' && desc.tag !== 'select') continue;
        const ref = elements.length + 1;
        refMap.set(ref, el);
        const rect = el.getBoundingClientRect();
        elements.push({
          ref,
          ...desc,
          inViewport: rect.bottom >= 0 && rect.top <= window.innerHeight && rect.right >= 0 && rect.left <= window.innerWidth,
          rect: { x: Math.round(rect.left), y: Math.round(rect.top), w: Math.round(rect.width), h: Math.round(rect.height) },
          screenCenter: {
            x: Math.round(window.screenX + rect.left + rect.width / 2),
            y: Math.round(window.screenY + chromeOffsetY + rect.top + rect.height / 2),
          },
        });
        if (elements.length >= maxElements) return elements;
      }
    }
    return elements;
  }

  function extractCleanText(maxChars = 12000) {
    const main = document.querySelector('main, article, [role="main"]') || document.body;
    if (!main) return '';
    const clone = main.cloneNode(true);
    // Strip scripts, styles, hidden elements, and any protected password inputs before reading text.
    clone.querySelectorAll('script, style, noscript, svg, template, [hidden], [aria-hidden="true"], input[type="password"]').forEach((n) => n.remove());
    const raw = (clone.innerText || clone.textContent || '')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    return raw.slice(0, maxChars);
  }

  function getMediaStatus() {
    const media = [...document.querySelectorAll('video, audio')].filter((m) => m.readyState > 0 || m.currentSrc || m.src);
    if (!media.length) return null;
    // Prefer largest visible video, else first active media element.
    const primary = media.sort((a, b) => {
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return (rb.width * rb.height) - (ra.width * ra.height);
    })[0];
    return {
      tag: primary.tagName.toLowerCase(),
      paused: primary.paused,
      muted: primary.muted,
      volume: Number(primary.volume.toFixed(2)),
      playbackRate: primary.playbackRate,
      currentTime: Number(primary.currentTime.toFixed(1)),
      duration: Number.isFinite(primary.duration) ? Number(primary.duration.toFixed(1)) : null,
      count: media.length,
    };
  }

  function readPage(params = {}) {
    const maxChars = Math.min(24000, Math.max(500, Number(params.maxChars) || 10000));
    const maxElements = Math.min(250, Math.max(20, Number(params.maxElements) || 140));
    const headings = [...document.querySelectorAll('h1, h2, h3')]
      .filter(isVisible)
      .map((h) => ({ level: h.tagName.toLowerCase(), text: (h.innerText || h.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120) }))
      .filter((h) => h.text)
      .slice(0, 30);

    const elements = indexInteractiveElements(maxElements);
    return {
      url: location.href,
      title: document.title,
      selection: String(window.getSelection?.()?.toString() || '').trim().slice(0, 1000),
      scroll: {
        y: Math.round(window.scrollY),
        maxY: Math.max(0, Math.round(document.documentElement.scrollHeight - window.innerHeight)),
        viewportHeight: window.innerHeight,
      },
      headings,
      text: extractCleanText(maxChars),
      elements,
      media: getMediaStatus(),
    };
  }

  // ---------- Target Resolution ----------
  function resolveTarget(step) {
    if (Number.isInteger(step.ref)) {
      const el = refMap.get(step.ref);
      if (el && el.isConnected) return el;
      // Re-index once in case DOM refreshed slightly
      indexInteractiveElements();
      const retry = refMap.get(step.ref);
      if (retry && retry.isConnected) return retry;
    }
    if (typeof step.selector === 'string' && step.selector.trim()) {
      for (const r of collectRoots(document)) {
        try {
          const found = r.querySelector(step.selector);
          if (found) return found;
        } catch {}
      }
    }
    if (typeof step.text === 'string' && step.text.trim()) {
      const needle = step.text.trim().toLowerCase();
      if (!refMap.size) indexInteractiveElements();
      let partial = null;
      for (const el of refMap.values()) {
        if (!el.isConnected) continue;
        const d = describeElement(el);
        const hay = String(d.label || '').toLowerCase();
        if (hay === needle) return el;
        if (!partial && hay.includes(needle)) partial = el;
      }
      if (partial) return partial;
    }
    return null;
  }

  // ---------- React/Vue/Angular-Safe Input Typing ----------
  function setElementValueSafe(el, text, { clear = true } = {}) {
    el.focus();
    if (el.isContentEditable) {
      if (clear) {
        const sel = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(el);
        sel?.removeAllRanges();
        sel?.addRange(range);
        document.execCommand('delete', false);
      }
      document.execCommand('insertText', false, text);
      el.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
      return;
    }

    const next = clear ? text : `${el.value || ''}${text}`;
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) setter.call(el, next);
    else el.value = next;

    el.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  async function waitForCondition({ text, selector, timeoutMs = 5000 }) {
    const deadline = Date.now() + Math.min(15000, Math.max(200, Number(timeoutMs) || 5000));
    while (Date.now() < deadline) {
      if (selector && document.querySelector(selector)) return { found: true, selector };
      if (text && (document.body?.innerText || '').toLowerCase().includes(String(text).toLowerCase())) {
        return { found: true, text };
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error(`Timed out waiting for ${selector || text || 'element'}`);
  }

  // ---------- Action Executor ----------
  async function performAction(step) {
    const action = String(step?.action || '');

    if (action === 'scroll') {
      const dir = String(step.direction || 'down').toLowerCase();
      const amount = Number(step.amount) || Math.round(window.innerHeight * 0.78);
      if (dir === 'top') window.scrollTo({ top: 0, behavior: 'smooth' });
      else if (dir === 'bottom') window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
      else if (dir === 'up') window.scrollBy({ top: -amount, behavior: 'smooth' });
      else window.scrollBy({ top: amount, behavior: 'smooth' });
      showHudPill(`SCROLL ${dir.toUpperCase()}`);
      return { ok: true, scrollY: Math.round(window.scrollY) };
    }

    if (action === 'wait_for') {
      return await waitForCondition(step);
    }

    if (action === 'press_key') {
      const key = String(step.key || 'Enter');
      const target = document.activeElement || document.body;
      if (isProtectedElement(target)) {
        return { ok: false, blocked: true, error: 'Blocked by JARVIS password firewall.' };
      }
      for (const type of ['keydown', 'keypress', 'keyup']) {
        target.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true, cancelable: true }));
      }
      if (key === 'Enter' && target.form && typeof target.form.requestSubmit === 'function') {
        try { target.form.requestSubmit(); } catch {}
      }
      showHudPill(`KEY ${key}`);
      return { ok: true, key };
    }

    const el = resolveTarget(step);
    if (!el) {
      throw new Error(`Could not find target element (${step.ref ? `ref=${step.ref}` : step.text || step.selector || 'unknown'}). Call edge_read_page first to refresh element refs.`);
    }

    // Hardcoded Password Firewall: NEVER touch protected password/OTP/card inputs!
    if (isProtectedElement(el)) {
      showHudPill('PASSWORD FIELD PROTECTED', true);
      return {
        ok: false,
        blocked: true,
        error: 'Blocked by JARVIS hardcoded password firewall: password, OTP, and payment card fields are strictly off-limits.',
      };
    }

    const desc = describeElement(el);
    el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
    const rect = el.getBoundingClientRect();
    const chromeOffsetY = Math.max(0, window.outerHeight - window.innerHeight);
    const screenCenter = {
      x: Math.round(window.screenX + rect.left + rect.width / 2),
      y: Math.round(window.screenY + chromeOffsetY + rect.top + rect.height / 2),
    };

    if (action === 'locate') {
      highlightElement(el, 1000);
      return { ok: true, target: desc, screenCenter };
    }

    highlightElement(el, action === 'highlight' ? 2000 : 900);

    if (action === 'highlight') {
      showHudPill(`TARGET: ${desc.label || desc.tag}`);
      return { ok: true, target: desc, screenCenter };
    }

    if (action === 'click' || action === 'double_click') {
      if (!step.confirmed && safety.isHighImpactAction(desc.label, location.href)) {
        showHudPill(`CONFIRM REQUIRED: ${desc.label}`, true);
        return {
          ok: false,
          needsConfirmation: true,
          label: desc.label,
          url: location.href,
          error: `High-impact action "${desc.label}" requires explicit confirmation from Pradip.`,
        };
      }
      showHudPill(`CLICK ${desc.label || desc.tag}`);
      el.focus?.();
      el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      el.click();
      if (action === 'double_click') el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      return { ok: true, clicked: desc.label || desc.tag };
    }

    if (action === 'hover') {
      showHudPill(`HOVER ${desc.label || desc.tag}`);
      el.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
      el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      return { ok: true, hovered: desc.label || desc.tag };
    }

    if (action === 'type' || action === 'clear') {
      const value = action === 'clear' ? '' : String(step.value ?? '');
      showHudPill(action === 'clear' ? `CLEAR ${desc.label || desc.tag}` : `TYPE INTO ${desc.label || desc.tag}`);
      setElementValueSafe(el, value, { clear: step.clear !== false });
      if (step.submit) {
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
        el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
        if (el.form && typeof el.form.requestSubmit === 'function') {
          try { el.form.requestSubmit(); } catch {}
        }
      }
      return { ok: true, field: desc.label || desc.tag, length: value.length };
    }

    if (action === 'select') {
      if (el.tagName !== 'SELECT') throw new Error('Target is not a <select> dropdown');
      const want = String(step.value ?? '').toLowerCase();
      const opt = [...el.options].find((o) => o.value.toLowerCase() === want || o.text.trim().toLowerCase().includes(want));
      if (!opt) throw new Error(`Option "${step.value}" not found in dropdown`);
      el.value = opt.value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      showHudPill(`SELECT ${opt.text.trim()}`);
      return { ok: true, selected: opt.text.trim() };
    }

    if (action === 'check') {
      const want = step.checked !== false;
      if (!!el.checked !== want) el.click();
      showHudPill(`${want ? 'CHECK' : 'UNCHECK'} ${desc.label || desc.tag}`);
      return { ok: true, checked: !!el.checked };
    }

    throw new Error(`Unsupported DOM action: ${action}`);
  }

  // ---------- HTML5 Media Controller ----------
  function controlMedia(params = {}) {
    const media = [...document.querySelectorAll('video, audio')].filter((m) => m.readyState > 0 || m.currentSrc || m.src);
    if (!media.length) throw new Error('No active video or audio player found on this page.');
    const el = media.sort((a, b) => {
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return (rb.width * rb.height) - (ra.width * ra.height);
    })[0];

    const cmd = String(params.command || 'status');
    if (cmd === 'play') { el.play().catch(() => {}); showHudPill('MEDIA PLAY'); }
    else if (cmd === 'pause') { el.pause(); showHudPill('MEDIA PAUSE'); }
    else if (cmd === 'toggle') { if (el.paused) el.play().catch(() => {}); else el.pause(); showHudPill(el.paused ? 'MEDIA PAUSE' : 'MEDIA PLAY'); }
    else if (cmd === 'mute') { el.muted = true; showHudPill('MEDIA MUTED'); }
    else if (cmd === 'unmute') { el.muted = false; showHudPill('MEDIA UNMUTED'); }
    else if (cmd === 'set_speed') {
      const rate = Math.max(0.25, Math.min(4, Number(params.speed) || 1));
      el.playbackRate = rate;
      showHudPill(`SPEED ${rate}X`);
    } else if (cmd === 'seek') {
      if (typeof params.timeSeconds === 'number') el.currentTime = Math.max(0, params.timeSeconds);
      else if (typeof params.deltaSeconds === 'number') el.currentTime = Math.max(0, el.currentTime + params.deltaSeconds);
      showHudPill(`SEEK ${Math.round(el.currentTime)}S`);
    } else if (cmd === 'fullscreen') {
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
      else el.requestFullscreen?.().catch(() => {});
      showHudPill('FULLSCREEN TOGGLE');
    } else if (cmd === 'captions') {
      const ytBtn = document.querySelector('.ytp-subtitles-button');
      if (ytBtn) ytBtn.click();
      else if (el.textTracks?.length) {
        const track = el.textTracks[0];
        track.mode = track.mode === 'showing' ? 'hidden' : 'showing';
      }
      showHudPill('CAPTIONS TOGGLED');
    }

    return getMediaStatus();
  }

  // ---------- Message Listener from background.js ----------
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg !== 'object') return false;
    (async () => {
      if (msg.type === 'jarvis_ping') return { ok: true };
      if (msg.type === 'jarvis_read_page') return { ok: true, data: readPage(msg.params) };
      if (msg.type === 'jarvis_act') return await performAction(msg.params);
      if (msg.type === 'jarvis_media') return { ok: true, data: controlMedia(msg.params) };
      return { ok: false, error: 'Unknown content command' };
    })()
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true; // keep channel open for async response
  });
})();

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
  let domGen = 1;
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
        background: rgba(4, 14, 28, 0.95);
        border: 1px solid rgba(0, 229, 255, 0.65);
        box-shadow: 0 4px 18px rgba(0, 0, 0, 0.45);
        color: #d8fbff; font: 600 11.5px/1.2 "Segoe UI", system-ui, sans-serif;
        letter-spacing: 0.06em; text-transform: uppercase;
        transition: opacity 0.25s ease;
      }
      #jarvis-edge-pill.warn { border-color: rgba(255, 152, 0, 0.85); color: #ffe0a3; }
      #jarvis-edge-pill .dot {
        width: 7px; height: 7px; border-radius: 50%;
        background: #00e5ff;
      }
      #jarvis-edge-pill.warn .dot { background: #ff9800; }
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

  // Fast TreeWalker traversal (avoids massive querySelectorAll('*') NodeList allocations on YouTube/Moodle).
  function collectRoots(rootDoc, out = [], depth = 0) {
    if (!rootDoc || depth > 5 || out.length >= 64) return out;
    out.push(rootDoc);
    const startNode = rootDoc.body || rootDoc.documentElement || rootDoc;
    if (!startNode) return out;
    try {
      const ownerDoc = rootDoc.ownerDocument || (rootDoc.nodeType === 9 ? rootDoc : document);
      const tw = ownerDoc.createTreeWalker(startNode, NodeFilter.SHOW_ELEMENT);
      let cur;
      let visited = 0;
      while ((cur = tw.nextNode()) && visited < 8000 && out.length < 64) {
        visited++;
        if (cur.shadowRoot) {
          collectRoots(cur.shadowRoot, out, depth + 1);
        } else if (cur.tagName === 'IFRAME') {
          try {
            if (cur.contentDocument?.body) collectRoots(cur.contentDocument, out, depth + 1);
          } catch {}
        }
      }
    } catch {}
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
    ).replace(/\s+/g, ' ').trim().slice(0, 90);

    const item = {
      tag,
      role: el.getAttribute('role') || undefined,
      type: tag === 'input' ? (el.getAttribute('type') || 'text') : undefined,
      label,
    };
    if (tag === 'a' && el.href) item.href = el.href.slice(0, 140);
    if ((tag === 'input' || tag === 'textarea' || tag === 'select') && !protectedField) {
      if (el.type === 'checkbox' || el.type === 'radio') item.checked = !!el.checked;
      else if (el.value) item.value = String(el.value).slice(0, 80);
    }
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') item.disabled = true;
    return item;
  }

  function elementScreenCenter(el, rect) {
    const r = rect || el.getBoundingClientRect();
    const chromeOffsetY = Math.max(0, window.outerHeight - window.innerHeight);
    return {
      x: Math.round(window.screenX + r.left + r.width / 2),
      y: Math.round(window.screenY + chromeOffsetY + r.top + r.height / 2),
    };
  }

  // Viewport-first compact element indexing (~1.2k tokens max by default) with monotonic domGen.
  function indexInteractiveElements(maxElements = 90) {
    domGen += 1;
    refMap = new Map();
    const seen = new Set();
    const inView = [];
    const offView = [];
    const roots = collectRoots(document);
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    for (const r of roots) {
      let nodes;
      try { nodes = r.querySelectorAll(INTERACTIVE_SEL); } catch { continue; }
      for (const el of nodes) {
        if (seen.has(el) || !isVisible(el)) continue;
        seen.add(el);
        const desc = describeElement(el);
        if (!desc.label && desc.tag !== 'input' && desc.tag !== 'textarea' && desc.tag !== 'select') continue;
        const rect = el.getBoundingClientRect();
        const visibleInVp = rect.bottom >= 0 && rect.top <= vh && rect.right >= 0 && rect.left <= vw;
        const entry = {
          el,
          desc,
          inViewport: visibleInVp,
          rect: { x: Math.round(rect.left), y: Math.round(rect.top), w: Math.round(rect.width), h: Math.round(rect.height) },
          screenCenter: elementScreenCenter(el, rect),
        };
        if (visibleInVp) inView.push(entry);
        else if (offView.length < maxElements) offView.push(entry);
        if (inView.length >= maxElements) break;
      }
      if (inView.length >= maxElements) break;
    }

    const ordered = [...inView, ...offView].slice(0, maxElements);
    const elements = [];
    for (let i = 0; i < ordered.length; i++) {
      const ref = i + 1;
      const o = ordered[i];
      refMap.set(ref, o.el);
      elements.push({
        ref,
        ...o.desc,
        inViewport: o.inViewport,
        rect: o.rect,
        screenCenter: o.screenCenter,
      });
    }
    return elements;
  }

  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'TEMPLATE', 'HEAD', 'IFRAME', 'CANVAS']);
  // Zero-clone TreeWalker text extractor: O(N) single pass without cloning huge YouTube/Moodle DOMs.
  function extractCleanText(maxChars = 8000) {
    const main = document.querySelector('main, article, [role="main"]') || document.body;
    if (!main) return '';
    const chunks = [];
    let total = 0;
    try {
      const tw = document.createTreeWalker(main, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          const p = node.parentElement;
          if (!p) return NodeFilter.FILTER_REJECT;
          for (let cur = p; cur && cur !== main.parentElement; cur = cur.parentElement) {
            if (SKIP_TAGS.has(cur.tagName)) return NodeFilter.FILTER_REJECT;
            if (cur.hidden || cur.getAttribute?.('aria-hidden') === 'true') return NodeFilter.FILTER_REJECT;
            if (cur.tagName === 'INPUT' && isProtectedElement(cur)) return NodeFilter.FILTER_REJECT;
          }
          const txt = node.nodeValue?.trim();
          return txt ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
        },
      });
      let n;
      while ((n = tw.nextNode()) && total < maxChars) {
        const s = n.nodeValue.replace(/[ \t]+/g, ' ').trim();
        if (!s) continue;
        chunks.push(s);
        total += s.length + 1;
      }
    } catch {
      return (main.innerText || main.textContent || '').replace(/[ \t]+/g, ' ').trim().slice(0, maxChars);
    }
    return chunks.join('\n').replace(/\n{3,}/g, '\n\n').slice(0, maxChars);
  }

  function getMediaStatus() {
    const media = [...document.querySelectorAll('video, audio')].filter((m) => m.readyState > 0 || m.currentSrc || m.src);
    if (!media.length) return null;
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

  let snapshotRev = 0;
  let lastSnapshot = null;

  function readPage(params = {}) {
    const maxChars = Math.min(20000, Math.max(500, Number(params.maxChars) || 7500));
    const maxElements = Math.min(200, Math.max(20, Number(params.maxElements) || 90));
    const headings = [...document.querySelectorAll('h1, h2, h3')]
      .filter(isVisible)
      .map((h) => ({ level: h.tagName.toLowerCase(), text: (h.innerText || h.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120) }))
      .filter((h) => h.text)
      .slice(0, 25);

    const elements = indexInteractiveElements(maxElements);
    snapshotRev += 1;
    const rev = `r${snapshotRev}`;
    const snapKey = (e) => `${e.tag}|${e.role || ''}|${e.type || ''}|${e.label || ''}|${e.href || ''}`;
    const prev = lastSnapshot;
    const currentText = extractCleanText(maxChars);
    lastSnapshot = {
      rev,
      url: location.href,
      title: document.title,
      elements: elements.map((e) => ({ ref: e.ref, key: snapKey(e), value: e.value || '', checked: !!e.checked })),
      textLen: currentText.length,
    };

    let diff = null;
    if (params.diff === true && prev && prev.url === location.href) {
      const prevByKey = new Map(prev.elements.map((p) => [p.key, p]));
      const curKeys = new Set();
      const added = [];
      const changed = [];
      let unchangedCount = 0;
      for (const el of elements) {
        const k = snapKey(el);
        curKeys.add(k);
        const old = prevByKey.get(k);
        if (!old) added.push(el);
        else if (old.value !== (el.value || '') || old.checked !== !!el.checked) changed.push(el);
        else unchangedCount++;
      }
      const removed = prev.elements.filter((p) => !curKeys.has(p.key)).map((p) => p.key).slice(0, 30);
      diff = { fromRev: prev.rev, added, changed, removed, unchangedCount };
    }

    return {
      url: location.href,
      title: document.title,
      rev,
      domGen,
      dpr: Number((window.devicePixelRatio || 1).toFixed(2)),
      viewport: { w: window.innerWidth, h: window.innerHeight },
      selection: String(window.getSelection?.()?.toString() || '').trim().slice(0, 1000),
      scroll: {
        y: Math.round(window.scrollY),
        maxY: Math.max(0, Math.round(document.documentElement.scrollHeight - window.innerHeight)),
        viewportHeight: window.innerHeight,
      },
      headings,
      text: diff && !diff.added.length && !diff.changed.length && !diff.removed.length ? `[No DOM changes since ${diff.fromRev}]` : currentText,
      elements: diff ? [...diff.added, ...diff.changed] : elements,
      ...(diff ? { diff: { fromRev: diff.fromRev, addedCount: diff.added.length, changedCount: diff.changed.length, removedCount: diff.removed.length, unchangedCount: diff.unchangedCount } } : {}),
      media: getMediaStatus(),
    };
  }

  // ---------- Target Resolution with Stale-Ref Guard & Visible-Only Matching ----------
  function resolveTarget(step) {
    if (Number.isInteger(step.ref)) {
      const el = refMap.get(step.ref);
      if (el && el.isConnected && isVisible(el)) return el;
      // If caller passed a domGen and the page moved on, refuse blind re-index guesses!
      if (step.domGen != null && step.domGen !== domGen) {
        throw new Error(`Element ref=${step.ref} is stale (page changed from domGen ${step.domGen} to ${domGen}). Call edge_read_page again.`);
      }
      indexInteractiveElements();
      const retry = refMap.get(step.ref);
      if (retry && retry.isConnected) return retry;
    }
    if (typeof step.selector === 'string' && step.selector.trim()) {
      let hiddenFallback = null;
      for (const r of collectRoots(document)) {
        try {
          const all = r.querySelectorAll(step.selector);
          for (const candidate of all) {
            if (isVisible(candidate)) return candidate;
            if (!hiddenFallback) hiddenFallback = candidate;
          }
        } catch {}
      }
      if (hiddenFallback && step.allowHidden === true) return hiddenFallback;
    }
    if (typeof step.text === 'string' && step.text.trim()) {
      const needle = step.text.trim().toLowerCase();
      if (!refMap.size) indexInteractiveElements();
      let partial = null;
      for (const el of refMap.values()) {
        if (!el.isConnected || !isVisible(el)) continue;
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

  function dispatchEnterKey(target) {
    const opts = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true, composed: true };
    target.dispatchEvent(new KeyboardEvent('keydown', opts));
    target.dispatchEvent(new KeyboardEvent('keypress', opts));
    target.dispatchEvent(new KeyboardEvent('keyup', opts));
    if (target.form && typeof target.form.requestSubmit === 'function') {
      try { target.form.requestSubmit(); } catch {}
    }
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
      if (key === 'Enter') {
        dispatchEnterKey(target);
      } else {
        for (const type of ['keydown', 'keypress', 'keyup']) {
          target.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true, cancelable: true, composed: true }));
        }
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
    el.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' });
    const rect = el.getBoundingClientRect();
    const screenCenter = elementScreenCenter(el, rect);

    if (action === 'locate') {
      highlightElement(el, 1000);
      return { ok: true, target: desc, screenCenter, dpr: window.devicePixelRatio || 1 };
    }

    highlightElement(el, action === 'highlight' ? 2000 : 900);

    if (action === 'highlight') {
      showHudPill(`TARGET: ${desc.label || desc.tag}`);
      return { ok: true, target: desc, screenCenter, dpr: window.devicePixelRatio || 1 };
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
      const cx = Math.round(rect.left + rect.width / 2);
      const cy = Math.round(rect.top + rect.height / 2);
      const ptrOpts = { bubbles: true, cancelable: true, composed: true, clientX: cx, clientY: cy, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1 };
      const mouseOpts = { bubbles: true, cancelable: true, composed: true, clientX: cx, clientY: cy, button: 0 };
      el.focus?.();
      try {
        el.dispatchEvent(new PointerEvent('pointerover', ptrOpts));
        el.dispatchEvent(new PointerEvent('pointerdown', ptrOpts));
      } catch {}
      el.dispatchEvent(new MouseEvent('mouseover', mouseOpts));
      el.dispatchEvent(new MouseEvent('mousedown', mouseOpts));
      try { el.dispatchEvent(new PointerEvent('pointerup', { ...ptrOpts, buttons: 0 })); } catch {}
      el.dispatchEvent(new MouseEvent('mouseup', mouseOpts));
      el.click();
      if (action === 'double_click') el.dispatchEvent(new MouseEvent('dblclick', mouseOpts));
      return { ok: true, clicked: desc.label || desc.tag, screenCenter };
    }

    if (action === 'hover') {
      showHudPill(`HOVER ${desc.label || desc.tag}`);
      try { el.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true, composed: true })); } catch {}
      el.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true, composed: true }));
      el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, composed: true }));
      return { ok: true, hovered: desc.label || desc.tag, screenCenter };
    }

    if (action === 'type' || action === 'clear') {
      const value = action === 'clear' ? '' : String(step.value ?? '');
      showHudPill(action === 'clear' ? `CLEAR ${desc.label || desc.tag}` : `TYPE INTO ${desc.label || desc.tag}`);
      setElementValueSafe(el, value, { clear: step.clear !== false });
      if (step.submit) {
        dispatchEnterKey(el);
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

    if (action === 'drag') {
      const x1 = Math.round(rect.left + rect.width / 2);
      const y1 = Math.round(rect.top + rect.height / 2);
      const hasDestSpec = step.toRef != null || !!step.toSelector || !!step.toText;
      const dx = Number(step.dx) || 0;
      const dy = Number(step.dy) || 0;
      if (!hasDestSpec && dx === 0 && dy === 0) {
        throw new Error('drag requires either a destination (toRef/toSelector/toText) or non-zero dx/dy.');
      }
      let x2 = x1 + dx;
      let y2 = y1 + dy;
      let dest = null;
      if (hasDestSpec) {
        dest = resolveTarget({ ref: step.toRef, selector: step.toSelector, text: step.toText, domGen: step.domGen });
        if (!dest) throw new Error('Drag destination element not found. Call edge_read_page first to refresh refs.');
        if (isProtectedElement(dest)) {
          throw new Error('Blocked by JARVIS password/OTP firewall: cannot drop onto a protected credential field.');
        }
        try { dest.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch {}
        const dr = dest.getBoundingClientRect();
        x2 = Math.round(dr.left + dr.width / 2);
        y2 = Math.round(dr.top + dr.height / 2);
      }
      showHudPill(`DRAG ${desc.label || desc.tag}`);
      const stepsN = Math.max(6, Math.min(24, Number(step.steps) || 12));
      const basePtr = { bubbles: true, cancelable: true, composed: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1 };
      try { el.dispatchEvent(new PointerEvent('pointerdown', { ...basePtr, clientX: x1, clientY: y1 })); } catch {}
      el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, composed: true, clientX: x1, clientY: y1, button: 0, buttons: 1 }));
      const isHtml5Drag = !!(el.draggable || el.getAttribute?.('draggable') === 'true');
      const dtObj = isHtml5Drag && typeof DataTransfer !== 'undefined' ? new DataTransfer() : null;
      if (isHtml5Drag && typeof DragEvent !== 'undefined') {
        try { el.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dtObj, clientX: x1, clientY: y1 })); } catch {}
      }
      for (let i = 1; i <= stepsN; i++) {
        const u = i / stepsN;
        const cx = Math.round(x1 + (x2 - x1) * u);
        const cy = Math.round(y1 + (y2 - y1) * u);
        const moveTarget = document.elementFromPoint(cx, cy) || el;
        try { moveTarget.dispatchEvent(new PointerEvent('pointermove', { ...basePtr, clientX: cx, clientY: cy })); } catch {}
        moveTarget.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, composed: true, clientX: cx, clientY: cy, buttons: 1 }));
        if (isHtml5Drag && typeof DragEvent !== 'undefined') {
          try { moveTarget.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dtObj, clientX: cx, clientY: cy })); } catch {}
        }
        await new Promise((r) => setTimeout(r, 14));
      }
      const dropEl = document.elementFromPoint(x2, y2) || dest || el;
      if (isHtml5Drag && typeof DragEvent !== 'undefined') {
        try { dropEl.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dtObj, clientX: x2, clientY: y2 })); } catch {}
        try { dropEl.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dtObj, clientX: x2, clientY: y2 })); } catch {}
        try { dropEl.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dtObj, clientX: x2, clientY: y2 })); } catch {}
        try { el.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true, dataTransfer: dtObj, clientX: x2, clientY: y2 })); } catch {}
      }
      try { dropEl.dispatchEvent(new PointerEvent('pointerup', { ...basePtr, buttons: 0, clientX: x2, clientY: y2 })); } catch {}
      dropEl.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, composed: true, clientX: x2, clientY: y2, button: 0, buttons: 0 }));
      return { ok: true, dragged: desc.label || desc.tag, from: [x1, y1], to: [x2, y2] };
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

  function compileSafeOrRegex(raw) {
    const parts = String(raw || '')
      .split('|')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 12)
      .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    return parts.length ? new RegExp(parts.join('|'), 'i') : null;
  }

  function queryLinks(params = {}) {
    const scope = params.selector ? document.querySelector(params.selector) : (document.querySelector('main, [role="main"]') || document.body);
    if (!scope) return [];
    const exts = Array.isArray(params.extensions) ? params.extensions.map((e) => String(e).toLowerCase().replace(/^\./, '')) : [];
    const includeRe = compileSafeOrRegex(params.includeText || params.filter);
    const excludeRe = compileSafeOrRegex(params.excludeText);
    const maxLinks = Math.min(32, Math.max(1, Number(params.maxLinks) || 20));
    const seen = new Set();
    const out = [];
    for (const a of scope.querySelectorAll('a[href]')) {
      if (out.length >= maxLinks) break;
      const href = a.href || '';
      if (!/^https?:\/\//i.test(href) || seen.has(href)) continue;
      const text = (a.innerText || a.textContent || a.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 140);
      if (includeRe && !includeRe.test(text) && !includeRe.test(href)) continue;
      if (excludeRe && (excludeRe.test(text) || excludeRe.test(href))) continue;
      if (exts.length) {
        let pathLower = '';
        try { pathLower = new URL(href).pathname.toLowerCase(); } catch {}
        const matchesExt = exts.some((e) => pathLower.endsWith(`.${e}`) || href.toLowerCase().includes(`.${e}`) || text.toLowerCase().includes(e));
        if (!matchesExt) continue;
      }
      seen.add(href);
      let safeHref = href;
      try { const u = new URL(href); safeHref = `${u.origin}${u.pathname}`; } catch {}
      out.push({ text, href, safeHref });
    }
    return out;
  }

  /** Value-blind autofill check: returns ONLY booleans computed in-page (never reads or transmits password values!). */
  async function waitForAutofill(params = {}) {
    const timeoutMs = Math.min(12_000, Math.max(500, Number(params.timeoutMs) || 4500));
    const deadline = Date.now() + timeoutMs;
    const inspect = () => {
      const pw = document.querySelector('input[type="password"]');
      const user = document.querySelector('input[type="email"], input[autocomplete*="username"], input[name*="user" i], input[name*="email" i]');
      const pwPresent = !!pw;
      const pwFilled = !!(pw && (pw.value.length > 0 || pw.matches?.(':-webkit-autofill')));
      const userFilled = !!(user && (user.value.length > 0 || user.matches?.(':-webkit-autofill')));
      return { present: pwPresent, userFilled, passwordFilled: pwFilled, ready: !pwPresent || pwFilled };
    };
    let st = inspect();
    while (!st.ready && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 150));
      st = inspect();
    }
    return st;
  }

  // ---------- Message Listener from background.js ----------
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg !== 'object') return false;
    (async () => {
      if (msg.type === 'jarvis_ping') return { ok: true };
      if (msg.type === 'jarvis_read_page') return { ok: true, data: readPage(msg.params) };
      if (msg.type === 'jarvis_act') return await performAction(msg.params);
      if (msg.type === 'jarvis_media') return { ok: true, data: controlMedia(msg.params) };
      if (msg.type === 'jarvis_query_links') return { ok: true, links: queryLinks(msg.params) };
      if (msg.type === 'jarvis_wait_for_autofill') return { ok: true, ...(await waitForAutofill(msg.params)) };
      return { ok: false, error: 'Unknown content command' };
    })()
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true; // keep channel open for async response
  });
})();

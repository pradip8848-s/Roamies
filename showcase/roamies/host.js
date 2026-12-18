// Tauri host bridge. The shell calls __roamiePtr(x, y) with the real cursor each frame and
// __roamieHost(msg) with messages from the sidekick's brain (the gg-agent sidecar).
// The page answers through set_hot (click-through; set_hit_rects on Linux), set_typing (keyboard focus) and sidecar_send.
// A no-op outside Tauri.
(() => {
  const invoke = window.__TAURI__?.core?.invoke;
  if (!invoke) return;
  const send = (msg) => invoke('sidecar_send', { msg }).catch(() => {});
  const typing = (on) => invoke('set_typing', { on }).catch(() => {});
  // Drawings (ink.js) talk to the sidecar (started, waits done, buttons, closed cards) and arm the shell's click watch.
  if (Roamie.ink) { Roamie.ink.send = send; Roamie.ink.invoke = (cmd, args) => invoke(cmd, args).catch(() => {}); }
  // The agents' corner (agent-home.js): Stop, Allow, file tiles and Open folder go to the sidecar.
  if (Roamie.agentHome) Roamie.agentHome.send = send;
  if (Roamie.voiceOut) Roamie.voiceOut.onEnded = (id, reason = 'ended') => send({ type: 'speech_ended', id, reason });
  window.__roamieClick = (x, y) => Roamie.ink?.click(x, y);

  window.__roamieSafe = (s) => Roamie.setSafe?.(s);
  // macOS: the voice helper can draw the cursor-form sidekick while it just follows the cursor (agent.js nativeStep,
  // voice/buddy.swift). Not available (Windows, helper not running): the page keeps drawing it.
  let buddyOff = /Mac/.test(navigator.platform) ? 0 : Infinity;
  const buddyGone = (ms) => { buddyOff = performance.now() + ms; Roamie.buddy.onEvent?.({ state: 'gone' }); };
  Roamie.buddy = {
    onEvent: null,
    available: () => performance.now() > buddyOff,
    show: (msg) => invoke('buddy', { msg: { ...msg, on: true } }).then((ok) => { if (!ok) buddyGone(10000); }, () => buddyGone(60000)),
    hide: () => invoke('buddy', { msg: { on: false } }).catch(() => {}),
  };
  window.__roamieBuddy = (m) => { Roamie.wake?.(); Roamie.buddy.onEvent?.(m); };
  // handsBusy: Roamies is acting in another app (it may take the real cursor), so clicks always go through.
  let hot = null, cursor = null, handsBusy = false;
  // A pinned Roamie: the request last applied, so a screen size or scale change puts it back on the right corner.
  let pinAsk = null;
  // Linux ("x11" or "wayland", set by the shell): clicks are let through by region instead (below).
  const LINUX = !!window.ROAMIE_LINUX;
  const setHot = (h) => { if (!LINUX && h !== hot) { hot = h; invoke('set_hot', { hot: h }).catch(() => { hot = null; }); } };
  window.__roamiePtr = (x, y, t) => {
    if (!window.Roamie?.ptr) return;
    cursor = [x, y];
    Roamie.ink?.ptr(x, y);
    Roamie.askBar?.ptr(x, y);
    const h = Roamie.ptr(x, y, t);
    setHot(h && !handsBusy && !Roamie.game);
  };
  // The shell only sends the cursor when it moves, but what's under a resting cursor can change (an Allow button
  // grows into place there while a reply is spoken): look again a few times a second, or a click on it goes to the
  // app below until the mouse moves. Linux sends its click areas on a timer of its own (below).
  if (!LINUX) setInterval(() => { if (!document.hidden && (monActive || hot) && cursor && window.Roamie?.ptr) setHot(Roamie.ptr(cursor[0], cursor[1]) && !handsBusy && !Roamie.game); }, 120);
  // macOS: a fullscreen game is in front (fullscreen.rs). It holds the cursor, so every click is its own and the
  // Sidekick stops following the cursor (agent.js).
  window.__roamieGame = (on) => { if (!window.Roamie) return; Roamie.game = !!on; if (on) setHot(false); };

  // Linux: click-through by region. On Wayland the cursor can't be followed over other apps, so instead of flipping
  // the whole window as the cursor comes and goes, the page says which rectangles take clicks (the Roamie, its
  // bubbles, cards and buttons) and the shell makes them the window's input shape. X11 sessions work the same way.
  if (LINUX) {
    let sent = '', sentAt = 0;
    setInterval(() => {
      if (!window.Roamie?.hitTest) return;
      // Acting in another app: let every click through (the pet can sit where the click lands).
      if (handsBusy) {
        if (sent !== '') {
          sent = ''; sentAt = performance.now();
          invoke('set_hit_rects', { rects: [] }).catch(() => { sent = null; });
        }
        return;
      }
      const rects = [];
      const grown = (r) => rects.push(Math.floor(r[0]) - 8, Math.floor(r[1]) - 8, Math.ceil(r[2]) + 16, Math.ceil(r[3]) + 16);
      for (const r of Roamie.inkRects?.() ?? []) grown(r);
      const card = Roamie.panelRect?.();
      if (card) grown(card);
      const bar = Roamie.askBarRect?.();
      if (bar) grown(bar);
      for (const r of Roamie.homeRects?.() ?? []) grown(r);
      const capsule = Roamie.notchTakes?.() ? Roamie.notchRect?.() : null;
      if (capsule) grown(capsule);
      // Sampled a little past the canvas: hit areas can reach beyond what's drawn.
      const box = Roamie.hitBox();
      if (box) rects.push(...Roamie.hitRects(Roamie.hitTest, [box[0] - 48, box[1] - 48, box[2] + 96, box[3] + 96]));
      const key = rects.join(','), now = performance.now();
      // Sent when it changes, and again every couple of seconds in case the window's shape was reset under it.
      if (key === sent && now - sentAt < 2000) return;
      sent = key; sentAt = now;
      invoke('set_hit_rects', { rects }).catch(() => { sent = ''; });
    }, 120);
  }

  let agent = null;
  const getAgent = () => (agent ??= Roamie.tiles?.find((t) => t.creature?.agent)?.creature.agent ?? null);

  // ---------- typing: an input bubble, or the field beside the cursor ----------
  // The bubble (API keys, Allow/Decline, the area follow-up): a real (invisible) input collects keys, so paste, IME
  // and key repeat all just work. Type to ask (m.bar) shows its own field beside the cursor instead (ask-bar.js).
  const field = document.createElement('input');
  Object.assign(field.style, { position: 'fixed', left: '0', top: '0', width: '1px', height: '1px', opacity: '0', pointerEvents: 'none' });
  // Its name is its look's (the sidecar's LOOKS).
  const NAMES = { classic: 'Roamie', jarvis: 'JARVIS', glayos: 'GlayOS', ultren: 'Ultren', anime: 'Anime Girl', sarah: 'Sarah', adrian: 'Adrian', rita: 'Rita X' };
  field.setAttribute('aria-label', 'Message for Roamie');
  field.autocomplete = 'off'; field.spellcheck = false;
  document.addEventListener('DOMContentLoaded', () => document.body.appendChild(field));
  if (document.body) document.body.appendChild(field);

  let ask = null;
  const bar = Roamie.askBar;
  const focusField = () => { typing(true); setTimeout(() => (ask?.bar ? bar.focus() : field.focus()), 30); ask?.h.focus(true); };
  // Enter sends and Esc closes, in the bubble's hidden input and in the field (where Shift+Enter adds a line).
  const askKey = (e, text, lines = false) => {
    if (e.key === 'Enter' && !e.isComposing && !(lines && e.shiftKey)) { e.preventDefault(); finishAsk(text); }
    else if (e.key === 'Escape') { e.preventDefault(); finishAsk(null); }
  };
  const finishAsk = (text) => {
    if (!ask) return;
    const { id, h, label } = ask;
    const ask0 = ask;
    ask = null;
    if (label != null) field.setAttribute('aria-label', label);
    field.blur(); field.value = '';
    typing(false);
    h.close();
    if (id) send({ type: 'answer', id, text });
    // A typed request: the capsule comes out now, not when the brain gets round to starting the turn.
    if (id && text && ask0?.bar && notchOn()) N().begin();
  };
  const openAsk = (m) => {
    const a = getAgent();
    if (!a) return;
    if (ask) finishAsk(null);
    if (m.bar && bar && !m.mask && !m.choices) {
      // What it's saying stays up while you type: only what's sent interrupts it.
      ask = { id: m.id, bar: true, h: { close: () => bar.close(), focus() {} }, choices: null, sel: -1, label: null };
      bar.open({
        placeholder: m.prompt || m.placeholder || '', value: m.value || '', label: field.getAttribute('aria-label'), cursor,
        onKey: (e) => askKey(e, bar.value, true), onPress: focusField, onLeft: () => finishAsk(null),
      });
      focusField();
      return;
    }
    endTalk();
    field.value = '';
    field.type = m.mask ? 'password' : 'text';
    // The question goes in the placeholder, so the bubble reads "Paste your API key…" until you type.
    const question = m.prompt || m.placeholder || '';
    // A yes/no: Allow answers yes, any other button no. The field only takes keys then (Y, N, Tab, arrows, Enter).
    const choices = Array.isArray(m.choices) && m.choices.length ? m.choices.map(String) : null;
    const h = capR() && choices && !m.mask
      ? N().prompt(question, choices, (i) => finishAsk(i === 0 ? 'yes' : null))
      : a.prompt({ placeholder: question, mask: m.mask, onPress: focusField, choices, onChoose: (i) => finishAsk(i === 0 ? 'yes' : null) });
    ask = { id: m.id, h, choices, sel: -1, label: null };
    if (choices) { ask.label = field.getAttribute('aria-label'); field.setAttribute('aria-label', `${question} Press Y to allow or N to decline.`); }
    focusField();
  };
  // The bubble draws the caret where the field has it, so moving back to fix a word shows where typing goes.
  const syncField = () => ask && !ask.bar && !ask.choices && ask.h.set(field.value, field.selectionDirection === 'backward' ? field.selectionStart : field.selectionEnd);
  field.addEventListener('input', syncField);
  field.addEventListener('select', syncField);
  field.addEventListener('keyup', syncField);
  field.addEventListener('keydown', (e) => {
    if (!ask || ask.bar) return;
    if (ask.choices) {
      if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
      e.preventDefault();
      const n = ask.choices.length, key = e.key.toLowerCase();
      if (key === 'y') finishAsk('yes');
      else if (key === 'n' || key === 'escape') finishAsk(null);
      else if (key === 'tab' || key === 'arrowright' || key === 'arrowleft') {
        const back = key === 'arrowleft' || (key === 'tab' && e.shiftKey);
        ask.sel = ask.sel < 0 ? (back ? n - 1 : 0) : (ask.sel + (back ? n - 1 : 1)) % n;
        ask.h.select(ask.sel);
      } else if ((key === 'enter' || key === ' ') && ask.sel >= 0) finishAsk(ask.sel === 0 ? 'yes' : null);
      return;
    }
    setTimeout(syncField, 0); // arrows, Home and End move the caret without an input event
    askKey(e, field.value);
  });
  field.addEventListener('blur', () => ask?.h.focus(false));

  // ---------- Always-on Dual-Line Caption & Voice Status Bar ----------
  // Shows live "You:" transcript, "JARVIS:" response caption, and clear voice state
  // (Listening / Transcribing / Thinking / Speaking / Ready) without ever getting wiped by think() or ghosted in live mode.
  const captionBar = (() => {
    let wrap = null, youRow = null, youTxt = null, botRow = null, botTxt = null, pill = null, hideTimer = null;
    let stateText = '', youText = '', botText = '', active = false;
    function ensure() {
      if (wrap || !document.body) return wrap;
      const style = document.createElement('style');
      style.textContent = `
        #jarvis-cap {
          position: fixed; left: 50%; bottom: 26px; transform: translateX(-50%);
          max-width: min(680px, 84vw); min-width: 240px; padding: 10px 16px;
          border-radius: 14px; background: rgba(7, 11, 20, 0.88);
          border: 1px solid rgba(0, 229, 255, 0.34); color: #e8f1ff;
          font: 500 13px/1.45 "Segoe UI Variable", "Segoe UI", system-ui, sans-serif;
          pointer-events: none; z-index: 2147483000; opacity: 0;
          transition: opacity 140ms ease; box-shadow: 0 10px 28px rgba(0, 0, 0, 0.45);
          display: flex; flex-direction: column; gap: 4px;
        }
        #jarvis-cap.show { opacity: 1; }
        #jarvis-cap .jc-head { display: flex; align-items: center; gap: 8px; font-size: 11px; letter-spacing: 0.06em; text-transform: uppercase; color: #7eeeff; }
        #jarvis-cap .jc-dot { width: 7px; height: 7px; border-radius: 50%; background: #00e5ff; flex: 0 0 auto; }
        #jarvis-cap.listening .jc-dot { background: #22d3ee; box-shadow: 0 0 8px #00e5ff; }
        #jarvis-cap.speaking .jc-dot { background: #ff9f1c; }
        #jarvis-cap.thinking .jc-dot { background: #a78bfa; }
        #jarvis-cap .jc-row { display: none; gap: 6px; word-break: break-word; }
        #jarvis-cap .jc-row.vis { display: flex; }
        #jarvis-cap .jc-lbl { font-weight: 700; flex: 0 0 auto; font-size: 12px; }
        #jarvis-cap .jc-you .jc-lbl { color: #7dd3fc; }
        #jarvis-cap .jc-bot .jc-lbl { color: #fbbf24; }
        #jarvis-cap .jc-txt { color: #f1f5f9; }
      `;
      document.head?.appendChild(style);
      wrap = document.createElement('div');
      wrap.id = 'jarvis-cap';
      wrap.innerHTML =
        '<div class="jc-head"><span class="jc-dot"></span><span class="jc-pill"></span></div>' +
        '<div class="jc-row jc-you"><span class="jc-lbl">You:</span><span class="jc-txt"></span></div>' +
        '<div class="jc-row jc-bot"><span class="jc-lbl">JARVIS:</span><span class="jc-txt"></span></div>';
      document.body.appendChild(wrap);
      pill = wrap.querySelector('.jc-pill');
      youRow = wrap.querySelector('.jc-you');
      youTxt = youRow.querySelector('.jc-txt');
      botRow = wrap.querySelector('.jc-bot');
      botTxt = botRow.querySelector('.jc-txt');
      return wrap;
    }
    const clamp = (s, n = 220) => {
      const t = String(s || '').replace(/\s+/g, ' ').trim();
      return t.length > n ? `…${t.slice(-(n - 1))}` : t;
    };
    function render(mode = '') {
      if (!ensure()) return;
      wrap.classList.remove('listening', 'speaking', 'thinking');
      if (mode) wrap.classList.add(mode);
      pill.textContent = stateText || 'JARVIS';
      youTxt.textContent = clamp(youText, 180);
      youRow.classList.toggle('vis', !!youText);
      botTxt.textContent = clamp(botText, 240);
      botRow.classList.toggle('vis', !!botText);
      const visible = active && (!!stateText || !!youText || !!botText);
      wrap.classList.toggle('show', visible);
    }
    function scheduleHide(ms = 6500) {
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => { active = false; render(); }, ms);
    }
    return {
      setState(label, mode = '', autoHideMs = 0) {
        clearTimeout(hideTimer);
        stateText = label;
        active = true;
        render(mode);
        if (autoHideMs > 0) scheduleHide(autoHideMs);
      },
      setYou(text, keepOpen = true) {
        clearTimeout(hideTimer);
        youText = String(text || '').trim();
        if (keepOpen && youText) active = true;
        render();
      },
      clearYou() {
        youText = '';
        render();
      },
      setBot(text, mode = 'speaking') {
        clearTimeout(hideTimer);
        botText = String(text || '').trim();
        if (botText) active = true;
        render(mode);
      },
      appendBot(chunk) {
        clearTimeout(hideTimer);
        botText = (botText + String(chunk || '')).trimStart();
        if (botText) active = true;
        render('speaking');
      },
      resetTurn() {
        clearTimeout(hideTimer);
        botText = '';
      },
      done(nextLabel = 'Ready — say "Hey JARVIS"') {
        stateText = nextLabel;
        active = true;
        render();
        scheduleHide(7000);
      },
      hide() {
        clearTimeout(hideTimer);
        active = false;
        render();
      },
    };
  })();

  let externalSpeaking = false;
  let lastVoiceSeq = 0;
  let monActive = window.ROAMIE_MON_ACTIVE !== false;
  Roamie.monActive = monActive;

  // ---------- agent events -> body language ----------
  let speech = null, thought = null, nextMood = null, listen = null, heard = null, responding = false, cancelled = false;
  // waveTurn: a spoken question whose "thinking" shows as dots beside the cursor (macOS), so the Sidekick
  // shows no thought cloud of its own. research: this turn's answer broke down into points, so it goes on the card.
  let hearing = false; // a voice take is open (the mic is on), so Esc can cancel it
  let waveTurn = false, research = false, heardText = false, spoken = '', fromWeb = false, listenTake = 0;
  // agentish: they asked for an agent, so the agents' corner hatches one instead of the thought cloud.
  let agentish = false;
  // An answer that turns into points (or cites sources) reads better on the card than in a bubble.
  const LISTY = /\n\s*(?:[-*•]|\d+[.)])\s+\S|\n\s*sources?\s*:/i;
  const panel = () => {
    const p = Roamie.panel;
    if (p && !p.onLink) p.onLink = (url) => send({ type: 'open_link', url });
    return p;
  };
  // The card opens just past the cursor and the Sidekick beside it.
  const near = () => (cursor ? { cursor, buddy: getAgent()?.pos } : null);
  const webStatus = (anim) => (anim.variant === 'fetch' && anim.detail ? `Reading ${anim.detail}` : 'Searching the web');
  const jobs = [];
  let current = null;
  const MOODS = { hype: 'happy', wave: 'happy', upset: 'annoyed', remind: 'concerned', motivate: 'determined' };
  // Notch mode (notch.js): the turn plays in the capsule at the notch instead of beside the cursor.
  const notchOn = () => !!Roamie.notch?.enabled;
  // One place per setting: in notch mode everything (state and replies) is in the capsule.
  const capR = notchOn;
  const N = () => Roamie.notch;
  // With the capsule on, a Roamie still out by the cursor from before goes, so the two never show together (#165).
  const sendRoamieAway = () => { const a = getAgent(); if (a?.visible && !responding) a.hide(); };
  if (Roamie.notch) Roamie.notch._busy = () => responding;
  const toolWords = (anim) => {
    if (anim.tool === 'web') return webStatus(anim);
    const w = [anim.label, anim.detail].filter(Boolean).join(' ');
    return w ? w[0].toUpperCase() + w.slice(1) : 'Working';
  };
  const endTalk = () => { speech?.end(); thought?.end(); speech = thought = null; };
  // Auto-listen: pure renderer reporter. Once the bubble has typed out and any active ink drawing finishes,
  // report readiness to sidekick.mjs; the sidecar Voice-Turn FSM gates mic opening on speech_ended (never externalSpeaking).
  let autoListen = null;
  const dropAutoListen = () => { if (autoListen) { clearInterval(autoListen.t); autoListen = null; } };
  function waitThenListen(l) {
    dropAutoListen();
    const t0 = Date.now(), me = { quietAt: 0 };
    me.t = setInterval(() => {
      if (autoListen !== me) return;
      if (Date.now() - t0 > 90_000 || ask) return dropAutoListen();
      // externalSpeaking is display-only: sidekick.mjs Voice-Turn FSM owns speech completion and queues pendingAutoListen!
      const voiceDone = !l.speech || !Roamie.voiceOut || Roamie.voiceOut.finished(l.speech);
      const done = !Roamie.ink?.playing && !getAgent()?.typing() && voiceDone;
      if (!done) { me.quietAt = 0; return; }
      me.quietAt ||= Date.now();
      if (Date.now() - me.quietAt < 350) return;
      dropAutoListen();
      if (monActive && !externalSpeaking) captionBar.setState('Listening…', 'listening');
      send({ type: 'auto_listen', turn: l.turn });
    }, 100);
    autoListen = me;
  }

  // Wake word: report once UI typing/drawing finishes; sidecar Voice-Turn FSM gates wake release on audio end.
  let saidWatch = null;
  function reportSaid(rid) {
    clearInterval(saidWatch);
    const t0 = Date.now();
    saidWatch = setInterval(() => {
      const voiceDone = !rid || !Roamie.voiceOut || Roamie.voiceOut.finished(rid);
      const done = !Roamie.ink?.playing && !getAgent()?.typing() && voiceDone;
      if (!done && Date.now() - t0 < 90_000) return;
      clearInterval(saidWatch); saidWatch = null;
      send({ type: 'reply_said' });
    }, 200);
  }

  async function playTools() {
    if (current) return;
    while (jobs.length) {
      // Falling behind (lots of quick parallel calls): skip ones that already finished.
      while (jobs.length > 2 && jobs[0].result !== undefined) jobs.shift();
      const job = jobs.shift(), a = getAgent();
      if (!a) break;
      current = job;
      job.h = a.tool(job.anim.tool, { variant: job.anim.variant, label: job.anim.label, detail: job.anim.detail, live: true, rect: job.target, rectName: job.targetName });
      if (job.image) job.h.state.image = job.image;
      if (job.result !== undefined) job.h.done(!job.result);
      await job.h.closed;
      current = null;
    }
    // Every queued tool has finished but the turn is still going: keep a quiet thinking tag up until the next thing.
    if (responding && !cancelled && !notchOn() && !speech && !thought && !listen?.open && !research && !agentish && !Roamie.ink?.playing) {
      thought = getAgent()?.think('', { stream: true, quiet: true }) ?? null;
    }
  }
  const settle = (id, isError) => {
    const job = current?.id === id ? current : jobs.find((j) => j.id === id);
    if (!job) return;
    job.result = isError;
    job.h?.done(!isError);
  };

  // While a drawing plays, the rest of the answer (its last line, the end of the turn) waits for it, so the reply's
  // bubble doesn't ride along on the drawing cursor. Drawings themselves, and a new request or an error, never wait.
  let deferred = null;
  const PASS = new Set(['draw', 'ink_clear', 'ink_stale', 'start', 'error', 'tool_target', 'tool_image', 'list_items']);
  function onAgent(e) {
    if (e.type === 'start' || e.type === 'error') flushDeferred();
    // Notch mode: the words and the end of the turn go to the capsule, never held behind a drawing.
    if (capR() && (e.type === 'text' || e.type === 'done') && !deferred) { agentEvent(e); return; }
    if (deferred && !PASS.has(e.type)) { deferred.push(e); return; }
    if (!PASS.has(e.type) && ['text', 'done', 'emote', 'trail'].includes(e.type) && Roamie.ink?.playing) {
      deferred = [e];
      // Never held for good, even if a drawing gets stuck.
      Promise.race([Roamie.ink.whenIdle(), new Promise((r) => setTimeout(r, 150_000))]).then(flushDeferred);
      return;
    }
    agentEvent(e);
  }
  function flushDeferred() { const q = deferred; deferred = null; for (const e of q ?? []) agentEvent(e); }
  function agentEvent(e) {
    const a = getAgent();
    if (!a) return;
    switch (e.type) {
      case 'start':
        cancelled = false;
        dropAutoListen();
        // A new request: no tool of an earlier one is still running, whatever was missed (a cut-off call). Its tag
        // ends instead of staying up, with this request's tags queued behind it.
        for (const j of [current, ...jobs]) if (j && j.result === undefined) { j.result = false; j.h?.done(true); }
        // Nor is it still working in another app, even if that work's end was missed.
        a.hand?.end();
        responding = true;
        a.working?.(true);
        Roamie.voiceOut?.warm?.();
        // Preserve "You:" caption across think() so user always sees what was transcribed!
        captionBar.resetTurn();
        if (monActive) captionBar.setState('Thinking…', 'thinking');
        heard = null;
        research = false; fromWeb = false; spoken = '';
        agentish = !!e.agentish;
        if (agentish) {
          const p = a.visible ? [a.pos.x, a.pos.y - a.pos.r - 28] : cursor ? [cursor[0] + 30, cursor[1] + 26] : [innerWidth / 2, innerHeight / 3];
          Roamie.agentHome?.hatch(p);
        } else if (notchOn()) N().begin();
        else if (!listen?.open && !waveTurn) thought = a.think('', { stream: true });
        break;
      case 'thinking':
        if (cancelled) break;
        if (notchOn()) { if (!research && !agentish) N().think(e.text); break; }
        if (speech || listen?.open || research || agentish || (waveTurn && !a.visible)) break;
        if (!thought) thought = a.think('', { stream: true, quiet: true });
        thought.append(e.text);
        break;
      case 'text': {
        if (cancelled || listen?.open) break;
        if (monActive) {
          captionBar.setState('JARVIS speaking…', 'speaking');
          captionBar.appendBot(e.text);
        }
        if (research) {
          if (research === 'looking') { research = 'writing'; panel()?.status('Writing it up'); }
          panel()?.append(e.text);
          break;
        }
        if (capR()) {
          // An answer that turns into points moves to the card, as it does from the bubble.
          if (LISTY.test(spoken + e.text)) {
            const so = (spoken + e.text).replace(/^\s+/, '');
            spoken = ''; research = 'writing';
            N().reset(); N().tool('Writing it up');
            panel()?.open({ status: 'Writing it up', near: near() }).append(so);
            break;
          }
          nextMood = null;
          spoken += e.text;
          N().text(e.text);
          break;
        }
        if (speech && LISTY.test(spoken + e.text)) {
          // Move what's been said so far onto the card and carry on there.
          const so = (spoken + e.text).replace(/^\s+/, '');
          speech.end(); a.hush(); speech = null; spoken = '';
          research = 'writing';
          panel()?.open({ status: 'Writing it up', near: near() }).append(so);
          break;
        }
        let text = e.text;
        if (!speech) {
          // A fresh bubble never starts with the space that joins a follow-up turn.
          text = text.replace(/^\s+/, '');
          if (!text) break;
          // say() morphs an open thought cloud into the speech bubble, so drop the thought handle.
          thought = null;
          speech = a.say('', { stream: true, mood: nextMood, ghost: !!Roamie.liveSpoken });
          nextMood = null;
        }
        speech.append(text);
        spoken += text;
        break;
      }
      case 'tool':
        if (cancelled || listen?.open) break;
        // Tools with nothing to show (listing commitments) don't interrupt the bubble.
        if (!e.anim) break;
        if (monActive) captionBar.setState(toolWords(e.anim), 'thinking');
        if (notchOn()) {
          if (e.anim.tool === 'web') { fromWeb = true; if (research) { research = 'looking'; panel()?.status(webStatus(e.anim)); break; } }
          N().tool(toolWords(e.anim));
          break;
        }
        endTalk();
        // The web: just the task tag ("searching the web"), and the answer is said in the bubble. The card is for an
        // answer that breaks down into points (LISTY), not every lookup; one already open this turn says what it checks.
        if (e.anim.tool === 'web') {
          fromWeb = true;
          if (research) { research = 'looking'; panel()?.status(webStatus(e.anim)); break; }
        }
        jobs.push({ id: e.id, anim: e.anim }); playTools();
        break;
      case 'tool_end':
        settle(e.id, e.isError);
        break;
      // A drawing's next segment (beats with their places already on screen), or clearing what's drawn.
      case 'draw':
        endTalk();
        if (monActive) captionBar.setState('Illustrating on screen…', 'speaking');
        if (notchOn()) N().yieldTo('Showing you');
        Roamie.ink?.play(e);
        break;
      case 'ink_clear': Roamie.ink?.clear(e); break;
      case 'ink_stale': Roamie.ink?.stale(); break;
      // A drawn list's items after the user added or edited one on the card.
      case 'list_items': Roamie.ink?.listItems?.(e.part, e.items); break;
      case 'tool_target': {
        // The real window being captured, in global screen points (or exact physical px when boundsPx is provided) → this overlay's coordinates.
        const job = current?.id === e.id ? current : jobs.find((j) => j.id === e.id);
        if (!job || (!e.window?.bounds && !e.window?.boundsPx)) break;
        let rect;
        const mon = window.ROAMIE_MON;
        if (mon && Array.isArray(e.window.boundsPx) && e.window.boundsPx.length === 4) {
          const [px, py, pw, ph] = e.window.boundsPx;
          const sc = mon.scale || window.devicePixelRatio || 1;
          rect = [(px - mon.leftPx) / sc, (py - mon.topPx) / sc, (px + pw - mon.leftPx) / sc, (py + ph - mon.topPx) / sc];
        } else {
          const [x, y, w, h] = e.window.bounds, o = Roamie.origin ?? { x: 0, y: 0 };
          rect = [x - o.x, y - o.y, x - o.x + w, y - o.y + h];
        }
        job.target = rect; job.targetName = e.window.app;
        job.h?.target(rect, e.window.app);
        break;
      }
      case 'tool_image': {
        // The shot it actually took: the screenshot prints it into its frame and onto the photo it carries back.
        const job = current?.id === e.id ? current : jobs.find((j) => j.id === e.id);
        if (!job || !e.src) break;
        const img = new Image();
        img.onload = () => { job.image = img; if (job.h?.state) job.h.state.image = img; };
        img.src = e.src;
        break;
      }
      // The parts of a "do this, then that" request, ticking off.
      case 'trail': a.cards?.trail(e); break;
      case 'emote':
        if (cancelled) break;
        nextMood = MOODS[e.action] ?? null;
        if (!capR()) a.act(e.action);
        break;
      case 'done':
        if (cancelled) {
          cancelled = false; responding = false; research = waveTurn = false;
          a.working?.(false);
          if (agentish) { agentish = false; Roamie.agentHome?.hatchOff(); }
          endTalk();
          if (!hearing) reportSaid(e.speech);
          break;
        }
        responding = false;
        a.working?.(false);
        if (agentish) { agentish = false; Roamie.agentHome?.hatchOff(); }
        if (research) panel()?.end(fromWeb ? 'From the web' : 'Answer');
        research = waveTurn = false;
        endTalk();
        if (monActive) {
          if (externalSpeaking) captionBar.setState('Speaking… (say "Jarvis" to interrupt)', 'speaking');
          else if (e.listen) captionBar.setState('Will listen next…', 'listening');
          else captionBar.done('Done — Ready ("Hey JARVIS")');
        }
        // A request that did something can be rated: Good or Wrong under the reply (the sidecar learns from it).
        if (notchOn()) N().done({ speech: e.speech, ...(e.rate ? { rate: (good) => send({ type: 'feedback', good }) } : {}) });
        if (e.listen) waitThenListen(e.listen);
        reportSaid(e.speech);
        break;
      case 'error':
        if (cancelled) {
          cancelled = false; responding = false; externalSpeaking = false; research = waveTurn = false;
          a.working?.(false);
          if (agentish) { agentish = false; Roamie.agentHome?.hatchOff(); }
          endTalk();
          if (!hearing) reportSaid(e.speech);
          break;
        }
        dropAutoListen();
        responding = false;
        externalSpeaking = false;
        a.working?.(false);
        if (agentish) { agentish = false; Roamie.agentHome?.hatchOff(); }
        if (research) panel()?.fail(e.message);
        research = waveTurn = false;
        endTalk();
        if (monActive) {
          captionBar.setBot(e.message || 'Something went wrong.');
          captionBar.done('Ready');
        }
        reportSaid(e.speech);
        for (const j of [current, ...jobs]) if (j && j.result === undefined) settle(j.id, true);
        if (capR()) N().fail(e.message);
        else if (notchOn()) N().close();
        else a.say(e.message, { mood: 'concerned' });
        break;
    }
  }

  // ---------- voice (⌃⌥) ----------
  function onVoice(m) {
    // Windows: the pen trail while the talk keys are held (pen.js).
    if (m.type === 'ink') { Roamie.pen?.(m); return; }
    // Handle voice audio playback & stop frames if sent on kind: 'voice'
    if (m.stop || m.audio || m.pcm || m.end || 'feel' in m) {
      Roamie.voiceOut?.handle(m);
      return;
    }
    if (m.type === 'barge_in') {
      // The old reply may still have deferred drawing events and a pending reply_said.
      cancelled = true;
      responding = externalSpeaking = research = waveTurn = false;
      hearing = true;
      deferred = null;
      clearInterval(saidWatch); saidWatch = null;
      dropAutoListen();
      jobs.length = 0;
      if (current && current.result === undefined) settle(current.id, true);
      getAgent()?.working?.(false);
      if (agentish) { agentish = false; Roamie.agentHome?.hatchOff(); }
      Roamie.voiceOut?.stop();
      Roamie.jarvisHolo?.clearTrail?.();
      Roamie.pen?.({ ev: 'fade' });
      endTalk();
      if (monActive) {
        captionBar.resetTurn();
        captionBar.setState('Interrupted — Listening…', 'listening');
      }
      Roamie.sfx?.play('listen');
      return;
    }
    if (m.type === 'wake_state') {
      if (monActive && !hearing && !responding && !externalSpeaking) {
        if (m.state === 'listening') captionBar.setState('Ready — Listening for "Hey JARVIS"', 'listening', 2600);
        else if (m.state === 'mic_denied') captionBar.setState('Mic blocked — check Windows privacy', '', 5000);
        else if (m.state === 'backoff') captionBar.setState('Reconnecting mic…', '', 3000);
      }
      return;
    }
    const a = getAgent();
    if (!a) return;
    if ((m.type === 'state' && m.state !== 'listening') || m.type === 'final') hearing = false;
    if (m.type === 'state' && m.state === 'listening') {
      hearing = true;
      dropAutoListen();
      if (ask) finishAsk(null);
      endTalk();
      heard = null;
      if (monActive) {
        captionBar.resetTurn();
        captionBar.clearYou();
        captionBar.setState(
          m.mode === 'barge_in' ? 'Interrupted — Listening…' : m.mode === 'wake' ? 'Heard you — Listening…' : 'Listening…',
          'listening',
        );
      }
      // Kept up (#199): talking again, or Auto-listen opening the mic, leaves the card to read.
      if (!Roamie.keepReplies) panel()?.close();
      listenTake++;
      // Notch mode: the capsule listens (the cursor pill is switched off then, voice/wave.swift).
      if (notchOn()) {
        waveTurn = false;
        thought?.end(); thought = null;
        if (a.visible) a.hide();
        N().listen();
        Roamie.sfx?.play('listen');
        return;
      }
      // macOS: the listening shows as voice bars beside the cursor, so the sidekick steps away until it answers.
      if (m.wave) {
        waveTurn = true;
        thought?.end(); thought = null;
        if (a.visible) a.hide();
        Roamie.sfx?.play('listen');
        return;
      }
      listen = a.listen({ placeholder: m.mode === 'handsfree' ? 'Listening… tap again to send' : 'Listening…' });
    // Always show spoken captions so the user can verify what was heard (including during live wake & Cloud STT).
    } else if (m.type === 'partial') {
      listen?.set(m.text);
      if (notchOn()) N().heard(m.text);
      if (monActive && m.text) captionBar.setYou(m.text);
    }
    else if (m.type === 'level') { listen?.level(m.v); if (notchOn()) N().level(m.v); }
    else if (m.type === 'state' && m.state === 'processing') {
      listen?.processing();
      if (monActive) captionBar.setState('Transcribing…', 'thinking');
    }
    else if (m.type === 'final') {
      heardText = true;
      const shown = m.text ? String(m.text) : 'Transcribing…';
      if (monActive) {
        if (m.text) captionBar.setYou(m.text);
        else captionBar.setState('Transcribing…', 'thinking');
      }
      if (notchOn()) { N().heard(shown); N().think(); }
      // Keep what was heard on screen until the agent starts thinking (or updated by voice_caption from Cloud STT).
      if (listen) { listen.set(shown).processing(); heard = listen; listen = null; }
      Roamie.sfx?.play('heard');
    } else if (m.type === 'state' && m.state === 'idle') {
      // Nothing was heard (or it was cancelled): no answer is coming for that talk.
      if (m.cancelled || !heardText) {
        waveTurn = false;
        if (notchOn() && !responding && !ask) N().close();
        if (monActive && !responding && !externalSpeaking) captionBar.setState('Ready — Listening for "Hey JARVIS"', 'listening', 2400);
      }
      // Heard, but no turn ever started (or it never ended): don't leave 'Thinking' up for good.
      // Only for this take: a newer one (talking again within the 20 s) keeps its capsule.
      else if (notchOn()) { const take = listenTake; setTimeout(() => { if (take === listenTake && !responding && !ask && Roamie.notch?.active) N().close(); }, 20000); }
      heardText = false;
      listen?.close(); listen = null;
      if (heard) { const h = heard; setTimeout(() => { if (heard === h) { h.close(); heard = null; } }, 4500); }
    }
  }

  // Moved to the screen the cursor is on: drop the sidekick from its old spot and hold messages until
  // the page has its new size and the cursor's new position, so it appears right beside the cursor.
  let held = null;
  const flush = () => {
    if (!held) return;
    const q = held.q; clearTimeout(held.t); held = null;
    dispatchEvent(new Event('resize')); // the screen's scale may differ even when its size doesn't
    for (const m of q) window.__roamieHost(m);
  };
  let pinFrame = 0, moveFrame = 0;
  const repin = () => {
    if (!document.hidden && pinAsk && !pinFrame) pinFrame = requestAnimationFrame(() => {
      pinFrame = 0;
      if (pinAsk) pinAt(pinAsk);
    });
  };
  addEventListener('resize', repin);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (pinFrame) cancelAnimationFrame(pinFrame);
      if (moveFrame) cancelAnimationFrame(moveFrame);
      pinFrame = moveFrame = 0;
      Roamie.jarvisHolo?.clearTrail?.();
      setHot(false);
    } else {
      repin();
      if (monActive || Roamie.ink?.playing || handsBusy) Roamie.wake?.();
    }
  });

  window.__roamieMoved = () => {
    Roamie.jarvisHolo?.clearTrail?.();
    // NEVER call dropAutoListen() here: moving across monitors must never cancel pending auto-listen!
    const a = getAgent();
    if (ask) finishAsk(null);
    endTalk(); listen?.close(); listen = null;
    if (a?.visible) a.hide({ instant: true });
    Roamie.notch?.close();
    if (held) return;
    held = { q: [], t: setTimeout(flush, 150) };
    const pending = held;
    addEventListener('resize', () => {
      if (document.hidden || held !== pending) return;
      moveFrame = requestAnimationFrame(() => {
        moveFrame = requestAnimationFrame(() => {
          moveFrame = 0;
          if (held === pending) flush();
        });
      });
    }, { once: true });
  };

  // Stationary 1-Overlay-Per-Monitor handoff: instantly activate/sleep this monitor's avatar with zero window moves!
  window.__roamieMonActive = (on, x, y, show) => {
    monActive = !!on;
    Roamie.monActive = monActive;
    const a = getAgent();
    if (!handsBusy && !a?.pen?.held) Roamie.jarvisHolo?.clearTrail?.();
    if (!monActive) {
      setHot(false);
      captionBar.hide();
      if (a?.visible) a.hide({ instant: true });
      return;
    }
    Roamie.wake?.();
    if (handsBusy || a?.pen?.held) {
      if (Number.isFinite(x) && Number.isFinite(y)) window.__roamiePtr?.(x, y, performance.now());
      return;
    }
    if (pinAsk) {
      pinAt(pinAsk);
      if (show && !a?.visible) a?.show?.();
      if (Number.isFinite(x) && Number.isFinite(y)) window.__roamiePtr?.(x, y, performance.now());
      return;
    }
    if (Number.isFinite(x) && Number.isFinite(y)) {
      a?.teleport?.(x, y, !!show);
      window.__roamiePtr?.(x, y, performance.now());
    }
  };

  // Seamless 3-monitor cursor handoff: keeps JARVIS visible and active as the pointer moves across screens.
  window.__roamieScreenFollow = (x, y) => {
    Roamie.jarvisHolo?.clearTrail?.();
    if (Number.isFinite(x) && Number.isFinite(y)) {
      window.__roamiePtr?.(x, y, performance.now());
    }
  };

  // Visible JARVIS cursor click shockwave ripple triggered when JARVIS glides to & clicks a target.
  window.__jarvisClickRipple = (x, y) => {
    if (Number.isFinite(x) && Number.isFinite(y)) {
      Roamie.jarvisHolo?.triggerClickRipple?.(x, y);
      window.__roamiePtr?.(x, y, performance.now());
    }
  };

  // Pin the Roamie: a corner (top-right, bottom-left, ...) or screen px, kept clear of the work area edges.
  const pinAt = (m) => {
    const a = getAgent();
    if (!a) return null;
    pinAsk = m.release ? null : m;
    if (m.release) { a.unpin?.(); return null; }
    const S = Roamie.safe ?? {};
    const r = a.pos?.r ?? 36;
    const pad = Number.isFinite(m.margin) ? Math.max(0, m.margin) : 14;
    const c = String(m.corner || '').toLowerCase();
    // Its whole drawing, not just the body: the same room agent.js keeps (spotOK), with the bubble above it.
    const side = r * 1.6, top = r * 1.8, low = r * 1.5;
    const L = (S.left || 0) + side, Rt = innerWidth - (S.right || 0) - side, T = (S.top || 0) + top, B = innerHeight - (S.bottom || 0) - low;
    let x = Number.isFinite(m.x) ? m.x : /right/.test(c) ? Rt - pad : /left/.test(c) ? L + pad : innerWidth / 2;
    let y = Number.isFinite(m.y) ? m.y : /bottom/.test(c) ? B - pad : /top/.test(c) ? T + pad : innerHeight / 2;
    x = Math.max(L, Math.min(Rt, x));
    y = Math.max(T, Math.min(B, y));
    a.pin?.(Math.round(x), Math.round(y));
    return { x: Math.round(x), y: Math.round(y) };
  };

  window.__roamieHost = (m) => {
    if (!document.hidden && (monActive || m.kind === 'hands' || (m.kind === 'agent' && m.e?.type === 'draw'))) Roamie.wake?.(); // inactive monitors stay asleep on passive broadcasts
    if (m.kind === 'speech') { Roamie.voiceOut?.handle(m); return; } // plays on dedicated audio overlay, even while cursor changes screens
    if (m.kind === 'beat_go') { Roamie.ink?.beatGo?.(m); return; }
    if (m.kind === 'volume') { Roamie.voiceOut?.setVolume(m.v); if (Roamie.sfx) Roamie.sfx.volume = m.v; return; }
    if (m.kind === 'voice_state') {
      if (Number.isFinite(m.seq) && m.seq < lastVoiceSeq) return;
      if (Number.isFinite(m.seq)) lastVoiceSeq = m.seq;
      externalSpeaking = !!m.speaking;
      if (monActive) {
        if (externalSpeaking) captionBar.setState('JARVIS speaking… (Esc to interrupt)', 'speaking');
        else if (!responding && !hearing) captionBar.done('Ready — Listening for "Hey JARVIS"');
      }
      return;
    }
    if (m.kind === 'tts_state') {
      externalSpeaking = !!m.speaking;
      if (monActive) {
        if (externalSpeaking) captionBar.setState('JARVIS speaking… (Esc to interrupt)', 'speaking');
        else if (!responding && !hearing) captionBar.done('Ready — Listening for "Hey JARVIS"');
      }
      return;
    }
    if (held) { held.q.push(m); return; }
    if (m.kind === 'notch') { if (Roamie.notch) { Roamie.notch.enabled = !!m.on; if (m.style) Roamie.notch.style = m.style; if (!m.on) Roamie.notch.close(); else sendRoamieAway(); } return; }
    if (m.kind === 'sound') { if (Roamie.sfx) Roamie.sfx.enabled = m.on; return; }
    if (m.kind === 'keep_replies') { Roamie.keepReplies = !!m.on; return; }
    if (m.kind === 'classic_dither') { Roamie.classicDither = !!m.on; return; }
    if (m.kind === 'size') { for (const t of Roamie.tiles ?? []) t.creature.setForm?.(m.size); return; }
    if (m.kind === 'look') {
      for (const t of Roamie.tiles ?? []) t.creature.setLook?.(m.look);
      field.setAttribute('aria-label', `Message for ${NAMES[m.look] ?? NAMES.classic}`);
      if (Roamie.notch) { Roamie.notch.name = NAMES[m.look] ?? NAMES.classic; Roamie.notch.look = m.look; }
      return;
    }
    if (!getAgent()) return;
    if (m.kind === 'avatar_pin') { pinAt(m); return; }
    if (m.kind === 'agents') {
      // A launch flies out of the visible Roamie (or from the cursor); the hatch, when there is one, wins.
      const a = getAgent();
      Roamie.agentHome?.event(m.e, { from: a.visible ? [a.pos.x, a.pos.y] : cursor });
      return;
    }
    if (m.kind === 'command_palette' || m.kind === 'palette_toggle') {
      if (monActive) toggleCommandPalette(m.action || 'toggle');
      return;
    }
    if (m.kind === 'hands') {
      // on/off: it is acting in another app. In between: where each step lands (global screen points) and when a
      // step takes the real cursor; the Sidekick hops there in its cursor form instead of chasing the cursor.
      const hand = getAgent().hand;
      if (m.step) {
        let px, py, rw = 28, rh = 28;
        const mon = window.ROAMIE_MON;
        if (mon && Array.isArray(m.step.boundsPx) && m.step.boundsPx.length === 4) {
          const [bx, by, bw, bh] = m.step.boundsPx, sc = mon.scale || window.devicePixelRatio || 1;
          px = (bx + bw / 2 - mon.leftPx) / sc;
          py = (by + bh / 2 - mon.topPx) / sc;
          rw = Math.max(18, bw / sc);
          rh = Math.max(18, bh / sc);
        } else {
          const [x, y, w, h] = m.step.bounds, o = Roamie.origin ?? { x: 0, y: 0 };
          px = x + w / 2 - o.x;
          py = y + h / 2 - o.y;
          rw = Math.max(18, w);
          rh = Math.max(18, h);
        }
        // A spot on another display isn't this overlay's to show.
        if (px >= 0 && py >= 0 && px <= innerWidth && py <= innerHeight) {
          hand?.begin();
          hand?.at(px, py, { tap: !m.step.hover });
          Roamie.jarvisHolo?.setReticle?.(px, py, rw, rh, m.step.label || m.step.do || '', m.step.hover ? 'hover' : 'lock');
        }
      } else if (m.borrow) hand?.begin();
      else { handsBusy = !!m.on; if (handsBusy) setHot(false); else hand?.end(); }
      return;
    }
    // Launch (and the relaunch after an update): the capsule says hi when it's on, else the Roamie waves by the cursor.
    if (m.kind === 'greet') { if (!monActive) return; if (notchOn()) N().hello(); else getAgent().act('wave'); return; }
    if (m.kind === 'intro') { if (!monActive) return; if (capR()) N().say(m.text); else getAgent().intro(m.x, m.text); return; }
    if (m.kind === 'esc') { onEsc(); return; }
    if (m.kind === 'summon') {
      // ⌃⌥S / Ctrl+Shift+S toggles; the menu's Show Sidekick only ever shows. With the capsule on, it's the capsule that comes out.
      if (notchOn()) {
        sendRoamieAway();
        if (!monActive) { N().close(); return; }
        if (!N().active) N().hello();
        else if (!m.show) {
          if (responding || externalSpeaking || Roamie.voiceOut?.playing()) { if (responding) cancelled = true; send({ type: 'menu', id: 'stop', via: 'hide' }); Roamie.voiceOut?.stop(); }
          N().close();
        }
        return;
      }
      const a = getAgent();
      if (!monActive) {
        if (a.visible) a.hide({ instant: true });
        Roamie.agentHome?.hide?.();
        return;
      }
      if (m.show || !a.visible) {
        if (a.show({ summoned: true })) a.act('wave');
        Roamie.agentHome?.show?.();
        visUp = true;
        invoke('set_avatar_visible', { on: true }).catch(() => {});
      } else {
        // Sent away mid-answer: it stops talking too, like Esc (#108).
        if (responding || externalSpeaking || Roamie.voiceOut?.playing()) { if (responding) cancelled = true; send({ type: 'menu', id: 'stop', via: 'hide' }); Roamie.voiceOut?.stop(); }
        a.hide();
        // The agents' corner is part of the same summon: it leaves too, and comes back with the next one.
        Roamie.agentHome?.hide?.();
        visUp = false;
        invoke('set_avatar_visible', { on: false }).catch(() => {});
      }
      return;
    }
    if (m.kind === 'say') {
      if (!monActive) return;
      if (m.text) captionBar.setBot(m.text);
      if (!ask || ask.bar) { if (capR()) N().say(m.text); else getAgent().say(m.text, { mood: m.mood ?? null }); }
    } // the field leaves the bubble free
    else if (m.kind === 'ask') openAsk(m);
    else if (m.kind === 'cancel_ask') { if (ask?.id === m.id) { ask.id = null; finishAsk(null); } }
    else if (m.kind === 'agent') onAgent(m.e);
    else if (m.kind === 'voice') onVoice(m);
    else if (m.kind === 'voice_caption') {
      if (m.clear) {
        if (heard) { heard.close(); heard = null; }
        if (listen) { listen.close(); listen = null; }
        if (monActive) {
          captionBar.clearYou();
          captionBar.setState(m.status || 'Didn’t catch that — Ready', '', 2800);
        }
      } else if (m.text) {
        if (monActive) captionBar.setYou(m.text);
        if (notchOn()) N().heard(m.text);
        if (heard) { heard.set(m.text); }
        else if (listen) { listen.set(m.text); }
        else {
          const a = getAgent();
          if (a?.listen) {
            const cap = a.listen({ placeholder: '' });
            cap.set(m.text).processing();
            heard = cap;
            setTimeout(() => { if (heard === cap) { cap.close(); heard = null; } }, 4500);
          }
        }
      }
    }
    else if (m.kind === 'list') Roamie.ink?.reminders(m);
    // A live conversation started or ended (sidecar live.mjs): replies are heard, not captioned (agent.js), meanwhile.
    // liveSpoken: replies are said out loud, so their bubbles can go (with replies as text only, they stay).
    else if (m.kind === 'live') { Roamie.live = !!m.on; Roamie.liveSpoken = !!m.on && !!m.spoken; Roamie.sfx?.play(m.on ? 'listen' : 'tick'); }
    else if (m.kind === 'front_window') Roamie.sidebar?.front(m);
  };

  // ---------- Build #10: Global Command Palette (Ctrl+Shift+Space, 0 extra WebView2 processes) ----------
  let paletteOpen = false;
  const PALETTE_ACTIONS = [
    { label: 'KOI Study Workspace', hint: 'Moodle + Word split', cmd: 'start koi study workspace' },
    { label: 'Coding Workspace', hint: 'VS Code + Terminal split', cmd: 'start coding workspace' },
    { label: 'Sydney Cleaning Ops Workspace', hint: 'Calendar + Excel split', cmd: 'start cleaning ops workspace' },
    { label: 'Morning Briefing ($0 Local)', hint: 'Time, PC, deadlines, bills', cmd: 'morning briefing' },
    { label: 'Snap Window Left', hint: 'Mixed-DPI DWM exact', cmd: 'snap left' },
    { label: 'Snap Window Right', hint: 'Mixed-DPI DWM exact', cmd: 'snap right' },
    { label: 'Pin Active Window Always-On-Top', hint: 'Toggle Win32 topmost', cmd: 'pin active window on top' },
    { label: 'Move Window to Monitor 1', hint: 'Left display', cmd: 'move window to monitor 1' },
    { label: 'Move Window to Monitor 2', hint: 'Center 4K display', cmd: 'move window to monitor 2' },
    { label: 'Move Window to Monitor 3', hint: 'Right display', cmd: 'move window to monitor 3' },
    { label: 'Open Workplace HUD', hint: 'Full-screen Stark HUD', cmd: 'open workplace hud' },
    { label: 'Open Control Center', hint: 'All 14 JARVIS sections', cmd: 'open control center' },
    { label: 'Barge-In: Wake Word Only', hint: 'No false noise interrupts', cmd: 'set barge in to wake only' },
    { label: 'Enable Low-RAM Mode', hint: 'Unload Parakeet, keep OWW wake', cmd: 'enable low ram mode' },
    { label: 'Clear Screen Drawings', hint: 'Wipe ink annotations', cmd: 'clear drawings' },
    { label: 'Fresh Chat Session', hint: 'Reset conversation context', cmd: 'new chat' },
  ];
  let paletteEl = null, paletteInput = null, paletteList = null, paletteIdx = 0, paletteMatches = PALETTE_ACTIONS;
  function ensurePalette() {
    if (paletteEl) return paletteEl;
    const style = document.createElement('style');
    style.textContent = '#jarvis-palette{position:fixed;left:50%;top:18%;transform:translateX(-50%);width:min(540px,90vw);background:rgba(7,17,24,0.96);border:1px solid rgba(0,229,255,0.45);border-radius:10px;padding:10px;z-index:99999;font-family:"Martian Mono",ui-monospace,monospace;color:#dcfff6;box-shadow:0 16px 40px rgba(0,0,0,0.65);display:none}#jarvis-palette.open{display:block}#jarvis-palette input{width:100%;box-sizing:border-box;background:rgba(0,229,255,0.08);border:1px solid rgba(0,229,255,0.3);border-radius:6px;padding:9px 11px;color:#e6fffa;font:600 12px "Martian Mono",ui-monospace,monospace;outline:none}#jarvis-palette ul{list-style:none;margin:8px 0 0;padding:0;max-height:290px;overflow-y:auto}#jarvis-palette li{display:flex;justify-content:space-between;align-items:center;padding:7px 9px;border-radius:6px;cursor:pointer;font-size:11px}#jarvis-palette li.sel,#jarvis-palette li:hover{background:rgba(0,229,255,0.18);color:#fff}#jarvis-palette li small{color:#8ab8b0;font-size:10px}';
    document.head.appendChild(style);
    paletteEl = document.createElement('div');
    paletteEl.id = 'jarvis-palette';
    paletteEl.innerHTML = '<input type="text" placeholder="JARVIS Command Palette — type a command or prompt (Enter)…"><ul></ul>';
    paletteInput = paletteEl.querySelector('input');
    paletteList = paletteEl.querySelector('ul');
    const renderItems = () => {
      const q = paletteInput.value.trim().toLowerCase();
      paletteMatches = q ? PALETTE_ACTIONS.filter((a) => a.label.toLowerCase().includes(q) || a.hint.toLowerCase().includes(q) || a.cmd.includes(q)) : PALETTE_ACTIONS;
      paletteIdx = Math.min(paletteIdx, Math.max(0, paletteMatches.length - 1));
      paletteList.innerHTML = '';
      for (let i = 0; i < paletteMatches.length; i++) {
        const it = paletteMatches[i];
        const li = document.createElement('li');
        if (i === paletteIdx) li.className = 'sel';
        li.innerHTML = `<span>${it.label}</span><small>${it.hint}</small>`;
        li.addEventListener('mousedown', (ev) => { ev.preventDefault(); runPaletteCmd(it.cmd); });
        paletteList.appendChild(li);
      }
      if (!paletteMatches.length && q) {
        const li = document.createElement('li');
        li.className = 'sel';
        li.innerHTML = `<span>Ask JARVIS: “${paletteInput.value.trim().replace(/</g, '&lt;')}”</span><small>Enter</small>`;
        li.addEventListener('mousedown', (ev) => { ev.preventDefault(); runPaletteCmd(paletteInput.value.trim()); });
        paletteList.appendChild(li);
      }
    };
    const runPaletteCmd = (cmd) => {
      toggleCommandPalette('close');
      if (cmd) send({ type: 'ask', text: cmd });
    };
    paletteInput.addEventListener('input', () => { paletteIdx = 0; renderItems(); });
    paletteInput.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') { ev.preventDefault(); toggleCommandPalette('close'); return; }
      if (ev.key === 'ArrowDown') { ev.preventDefault(); paletteIdx = Math.min(Math.max(0, paletteMatches.length - 1), paletteIdx + 1); renderItems(); return; }
      if (ev.key === 'ArrowUp') { ev.preventDefault(); paletteIdx = Math.max(0, paletteIdx - 1); renderItems(); return; }
      if (ev.key === 'Enter') {
        ev.preventDefault();
        const pick = paletteMatches[paletteIdx];
        runPaletteCmd(pick ? pick.cmd : paletteInput.value.trim());
      }
    });
    paletteEl._render = renderItems;
    document.body.appendChild(paletteEl);
    return paletteEl;
  }
  function toggleCommandPalette(action = 'toggle') {
    const el = ensurePalette();
    const want = action === 'open' ? true : action === 'close' ? false : !paletteOpen;
    paletteOpen = want;
    el.classList.toggle('open', want);
    if (want) {
      setHot(true);
      typing(true);
      paletteInput.value = '';
      paletteIdx = 0;
      el._render();
      setTimeout(() => paletteInput?.focus(), 35);
    } else {
      paletteInput?.blur();
      typing(false);
      setHot(false);
    }
  }
  window.addEventListener?.('keydown', (e) => {
    if (monActive && e.altKey && e.code === 'Space' && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      toggleCommandPalette('toggle');
    }
  });

  // ---------- Esc (never hijacks global Esc while passive orb sits idle!) ----------
  const up = () => !!(
    (monActive && (paletteOpen || responding || externalSpeaking || Roamie.notch?.active || ask || Roamie.panel?.isOpen || hearing || waveTurn))
    || Roamie.ink?.playing || Roamie.ink?.loose || Roamie.ink?.reminding || Roamie.voiceOut?.playing()
  );
  function onEsc() {
    dropAutoListen();
    if (paletteOpen) { toggleCommandPalette('close'); return; }
    const a = getAgent();
    if (!monActive) {
      if (responding) cancelled = true;
      externalSpeaking = false;
      Roamie.voiceOut?.stop();
      if (Roamie.ink?.busy) Roamie.ink.clear({ all: true });
      return;
    }
    if (!a || !up()) return;
    if (ask) { finishAsk(null); return; }
    if (hearing) { hearing = false; send({ type: 'listen_cancel' }); return; }
    if (responding || externalSpeaking || Roamie.voiceOut?.playing()) {
      if (responding) cancelled = true;
      externalSpeaking = false;
      send({ type: 'menu', id: 'stop', via: 'esc' });
      Roamie.voiceOut?.stop();
      captionBar.setState('Stopped — Ready', '', 2000);
      return;
    }
    // A drawing on screen: Esc takes it all away (and the sidecar forgets its parts).
    if (Roamie.ink?.busy) { Roamie.ink.clear({ all: true }); send({ type: 'ink_cleared' }); return; }
    if (Roamie.panel?.isOpen) Roamie.panel.close();
    endTalk(); listen?.close(); listen = null;
    Roamie.notch?.close();
    captionBar.hide();
  }
  let escUp = null;
  let visUp = null;
  setInterval(() => {
    if (!monActive && !escUp) return;
    const on = up();
    if (on !== escUp) { escUp = on; invoke('esc_watch', { on }).catch(() => { escUp = null; }); }
    if (monActive) {
      const vis = !!getAgent()?.visible;
      if (vis !== visUp) { visUp = vis; invoke('set_avatar_visible', { on: vis }).catch(() => { visUp = null; }); }
    }
  }, 150);

  // Start hidden in auto mode and tell the brain we're listening. It replies with the sound setting,
  // and a greeting wave unless the setup guide is about to open.
  const ready = () => {
    const a = getAgent();
    if (!a) return setTimeout(ready, 150);
    // Give core.js a reusable frame signature only for a stationary, passive hologram.
    // Its existing gone/nap path owns sleep. Never slow a drag, voice, handoff or drawing.
    const avatar = Roamie.tiles?.find(t => t.creature?.agent === a)?.creature;
    if (avatar?.prepare && Roamie.jarvisHolo) {
      const prepare = avatar.prepare;
      let quietSince = null, lastX, lastY;
      avatar.prepare = function (env) {
        const rect = prepare.call(this, env);
        const { x, y, dragging, speed } = this.mover;
        const moved = x !== lastX || y !== lastY;
        lastX = x; lastY = y;
        if (!rect || this.look !== 'jarvis' || a.presence !== 'shown' || a.busy || a.pen?.held
            || !Roamie.jarvisHolo.passive || moved || dragging || speed > 1 || responding || hearing || externalSpeaking
            || handsBusy || Roamie.ink?.playing || ask || paletteOpen) {
          quietSince = null;
          return rect;
        }
        const t = performance.now();
        quietSince ??= t;
        if (t - quietSince > 600) rect.sig = 'standby-' + (env.reduced ? 0 : Math.floor(t / 64));
        return rect;
      };
    }
    a.setAuto(true);
    a.hide({ instant: true });
    send({ type: 'ui_ready', secondary: !monActive });
  };
  ready();
})();

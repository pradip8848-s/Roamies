// Pradip JARVIS — Edge Side Panel Controller.
(() => {
  const $ = (id) => document.getElementById(id);
  let state = null;
  let forceShowPair = false;

  function fmtTime(ms) {
    const d = new Date(ms || Date.now());
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  function render(s) {
    state = s;
    if (!s) return;

    const dot = $('reactor-dot');
    const sub = $('status-sub');
    dot.className = 'reactor' + (s.paused ? ' paused' : s.connected ? ' online' : '');
    if (s.paused) sub.textContent = 'PAUSED — KILL SWITCH ACTIVE';
    else if (s.connected) sub.textContent = `ONLINE • ${s.tabCount} TAB${s.tabCount === 1 ? '' : 'S'} LINKED`;
    else if (s.paired) sub.textContent = 'RECONNECTING TO JARVIS…';
    else sub.textContent = 'PAIRING REQUIRED';

    const pauseBtn = $('btn-pause');
    pauseBtn.textContent = s.paused ? 'RESUME' : 'PAUSE';
    pauseBtn.className = 'kill-btn' + (s.paused ? ' resume' : '');

    // Auto-collapse pairing card once connected unless user clicked SETTINGS
    const showPair = !s.connected || forceShowPair;
    $('pair-card').classList.toggle('hidden', !showPair);
    $('paired-bar').classList.toggle('hidden', showPair);
    $('btn-toggle-pair').classList.toggle('hidden', !s.connected);
    $('paired-info').textContent = `127.0.0.1:${s.port} • ${s.tokenMasked || 'PAIRED'}`;
    if (!$('inp-port').matches(':focus')) $('inp-port').value = String(s.port || 47321);

    $('tab-count-tag').textContent = `${s.tabCount || 0} TABS`;
    $('active-tab-title').textContent = s.activeTab?.title || 'No active web tab';
    $('active-tab-host').textContent = s.currentHost
      ? `${s.currentHost}${s.currentAccess?.reason ? ` • ${s.currentAccess.reason}` : ''}`
      : (s.activeTab?.url || '—');

    const effectiveRule = s.currentAccess?.mode === 'blocked' ? 'block' : (s.currentRule || 'full');
    const hardBlocked = s.currentAccess?.mode === 'blocked' && s.currentRule !== 'block';
    document.querySelectorAll('#shield-row .seg').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.rule === effectiveRule);
      btn.disabled = !s.currentHost || hardBlocked;
    });

    const replyBox = $('jarvis-reply');
    if (s.lastNote?.text) {
      replyBox.textContent = s.lastNote.text;
      replyBox.classList.remove('hidden');
    } else {
      replyBox.classList.add('hidden');
    }

    const list = $('log-list');
    list.innerHTML = '';
    const logs = s.actionLog || [];
    if (!logs.length) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = 'Waiting for JARVIS browser commands…';
      list.appendChild(empty);
    } else {
      for (const item of logs) {
        const row = document.createElement('div');
        row.className = 'log-item' + (item.ok ? '' : ' bad');
        const t = document.createElement('span');
        t.className = 'log-time';
        t.textContent = fmtTime(item.at);
        const msg = document.createElement('span');
        msg.textContent = item.summary;
        row.append(t, msg);
        list.appendChild(row);
      }
    }
  }

  function send(msg) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(msg, (res) => resolve(res || {}));
    });
  }

  $('btn-connect').addEventListener('click', async () => {
    const token = $('inp-token').value.trim();
    const port = Number($('inp-port').value) || 47321;
    if (!token) {
      $('inp-token').focus();
      return;
    }
    forceShowPair = false;
    const res = await send({ type: 'panel_save_config', token, port });
    $('inp-token').value = '';
    if (res.state) render(res.state);
  });

  $('btn-edit-pair').addEventListener('click', () => {
    forceShowPair = true;
    render(state);
  });

  $('btn-toggle-pair').addEventListener('click', () => {
    forceShowPair = false;
    render(state);
  });

  $('btn-pause').addEventListener('click', async () => {
    const res = await send({ type: 'panel_toggle_pause' });
    if (res.state) render(res.state);
  });

  document.querySelectorAll('#shield-row .seg').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!state?.currentHost) return;
      const res = await send({ type: 'panel_set_site_rule', host: state.currentHost, rule: btn.dataset.rule });
      if (res.state) render(res.state);
    });
  });

  $('cmd-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const inp = $('cmd-input');
    const text = inp.value.trim();
    if (!text) return;
    inp.value = '';
    const res = await send({ type: 'panel_send_prompt', text });
    if (!res.ok && res.error) {
      const box = $('jarvis-reply');
      box.textContent = res.error;
      box.classList.remove('hidden');
    }
  });

  document.querySelectorAll('[data-quick]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const res = await send({ type: 'panel_quick_action', action: btn.dataset.quick });
      if (res.state) render(res.state);
    });
  });

  $('btn-clear-log').addEventListener('click', async () => {
    const res = await send({ type: 'panel_clear_log' });
    if (res.state) render(res.state);
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'panel_state' && msg.state) render(msg.state);
  });

  send({ type: 'panel_get_state' }).then((res) => {
    if (res.state) render(res.state);
  });
})();

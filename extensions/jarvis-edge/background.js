// Pradip JARVIS — Microsoft Edge MV3 Background Service Worker.
// Maintains a resilient localhost WebSocket link to the JARVIS sidecar with MV3 keepalive,
// routes browser/tab/tabGroup/DOM/media/history/bookmark/download RPCs, enforces the
// hardcoded password & sensitive-site firewall, and syncs live state to the Edge Side Panel.
importScripts('safety.js');

const EXT_VERSION = '2.0.0';
const DEFAULT_PORT = 47321;
const KEEPALIVE_ALARM = 'jarvis-edge-keepalive';

const safety = globalThis.__jarvisEdgeSafety;

let ws = null;
let connected = false;
let reconnectTimer = null;
let heartbeatTimer = null;
let reconnectAttempt = 0;
const injectedTabs = new Set();

let cfg = {
  token: '',
  port: DEFAULT_PORT,
  paused: false,
  siteRules: {}, // host -> 'full' | 'readonly' | 'block'
};
let actionLog = []; // newest first, max 60
let lastNote = null;

// ---------- Storage & State Sync ----------
async function loadConfig() {
  const stored = await chrome.storage.local.get(['jarvisConfig', 'jarvisActionLog']);
  if (stored.jarvisConfig && typeof stored.jarvisConfig === 'object') {
    cfg = {
      token: String(stored.jarvisConfig.token || '').trim(),
      port: Number(stored.jarvisConfig.port) || DEFAULT_PORT,
      paused: !!stored.jarvisConfig.paused,
      siteRules: stored.jarvisConfig.siteRules && typeof stored.jarvisConfig.siteRules === 'object'
        ? stored.jarvisConfig.siteRules
        : {},
    };
  }
  if (Array.isArray(stored.jarvisActionLog)) {
    actionLog = stored.jarvisActionLog.slice(0, 60);
  }
  updateBadge();
}

async function saveConfig() {
  await chrome.storage.local.set({ jarvisConfig: cfg });
  updateBadge();
  broadcastToPanel();
}

function addLog(method, summary, ok = true) {
  const entry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    at: Date.now(),
    method,
    summary: String(summary || method).slice(0, 140),
    ok: !!ok,
  };
  actionLog = [entry, ...actionLog].slice(0, 60);
  chrome.storage.local.set({ jarvisActionLog: actionLog }).catch(() => {});
  wsSend({ type: 'action_log', entry });
  broadcastToPanel();
}

function updateBadge() {
  try {
    if (cfg.paused) {
      chrome.action.setBadgeText({ text: 'II' });
      chrome.action.setBadgeBackgroundColor({ color: '#d97706' });
    } else if (connected) {
      chrome.action.setBadgeText({ text: 'ON' });
      chrome.action.setBadgeBackgroundColor({ color: '#0097a7' });
    } else {
      chrome.action.setBadgeText({ text: 'OFF' });
      chrome.action.setBadgeBackgroundColor({ color: '#475569' });
    }
  } catch {}
}

async function getActiveTabSummary() {
  try {
    const [tabs, focusedActive] = await Promise.all([
      chrome.tabs.query({}),
      chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []),
    ]);
    const active = focusedActive[0]
      || tabs.find((t) => t.active)
      || null;
    return {
      tabCount: tabs.length,
      activeTab: active ? {
        id: active.id,
        windowId: active.windowId,
        title: active.title || '',
        url: active.url || '',
        audible: !!active.audible,
        muted: !!active.mutedInfo?.muted,
      } : null,
    };
  } catch {
    return { tabCount: 0, activeTab: null };
  }
}

async function buildPanelState() {
  const summary = await getActiveTabSummary();
  let currentHost = '';
  let currentAccess = { allowed: false, mode: 'blocked', reason: '' };
  if (summary.activeTab?.url) {
    try { currentHost = new URL(summary.activeTab.url).hostname.toLowerCase(); } catch {}
    currentAccess = safety.checkUrlAccess(summary.activeTab.url, cfg.siteRules);
  }
  return {
    connected,
    paused: cfg.paused,
    paired: !!cfg.token,
    port: cfg.port,
    tokenMasked: cfg.token ? `${cfg.token.slice(0, 6)}••••${cfg.token.slice(-4)}` : '',
    tabCount: summary.tabCount,
    activeTab: summary.activeTab,
    currentHost,
    currentRule: cfg.siteRules[currentHost] || 'full',
    currentAccess,
    actionLog: actionLog.slice(0, 35),
    lastNote,
  };
}

function broadcastToPanel() {
  buildPanelState().then((state) => {
    chrome.runtime.sendMessage({ type: 'panel_state', state }).catch(() => {});
  });
}

// ---------- WebSocket Bridge Client with MV3 Keepalive ----------
function wsSend(obj) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return false;
  try {
    ws.send(JSON.stringify(obj));
    return true;
  } catch {
    return false;
  }
}

async function pushBridgeStatus(type = 'status') {
  const summary = await getActiveTabSummary();
  wsSend({
    type,
    version: EXT_VERSION,
    paused: cfg.paused,
    tabCount: summary.tabCount,
    activeTab: summary.activeTab,
  });
}

function scheduleReconnect() {
  if (reconnectTimer || !cfg.token) return;
  const delay = Math.min(15000, 1000 * Math.pow(1.8, Math.min(reconnectAttempt, 5)));
  reconnectAttempt++;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectBridge();
  }, delay);
}

async function connectBridge(force = false) {
  if (!cfg.token) await loadConfig();
  if (!cfg.token) {
    connected = false;
    updateBadge();
    return;
  }
  if (!force && ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }
  if (ws) {
    try { ws.close(); } catch {}
    ws = null;
  }

  const url = `ws://127.0.0.1:${cfg.port}/?token=${encodeURIComponent(cfg.token)}`;
  try {
    const sock = new WebSocket(url);
    ws = sock;

    sock.onopen = () => {
      if (ws !== sock) return;
      connected = true;
      reconnectAttempt = 0;
      updateBadge();
      pushBridgeStatus('hello');
      broadcastToPanel();
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      heartbeatTimer = setInterval(() => {
        if (ws && ws.readyState === WebSocket.OPEN) {
          wsSend({ type: 'ping', t: Date.now() });
        }
      }, 15000);
    };

    sock.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(String(ev.data || '')); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'ping') {
        wsSend({ type: 'pong', t: Date.now() });
        return;
      }
      if (msg.type === 'pong') return;
      if (msg.type === 'welcome') {
        pushBridgeStatus('status');
        return;
      }
      if (msg.type === 'jarvis_note') {
        lastNote = { text: msg.text, kind: msg.kind || 'reply', at: msg.at || Date.now() };
        broadcastToPanel();
        return;
      }
      if (msg.type === 'rpc_req' && msg.id != null) {
        handleRpc(msg.method, msg.params || {})
          .then((result) => wsSend({ type: 'rpc_res', id: msg.id, ok: true, result }))
          .catch((err) => wsSend({ type: 'rpc_res', id: msg.id, ok: false, error: err?.message || String(err) }));
      }
    };

    sock.onclose = () => {
      if (ws === sock) ws = null;
      connected = false;
      if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
      updateBadge();
      broadcastToPanel();
      scheduleReconnect();
    };

    sock.onerror = () => {
      // onclose handles cleanup & backoff
    };
  } catch {
    connected = false;
    updateBadge();
    scheduleReconnect();
  }
}

// ---------- Content Script On-Demand Injection Helper ----------
async function injectContentScript(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['safety.js', 'content.js'],
  });
  injectedTabs.add(tabId);
}

async function resolveTab(tabId) {
  if (Number.isInteger(tabId)) {
    return await chrome.tabs.get(tabId);
  }
  const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (active) return active;
  const all = await chrome.tabs.query({ active: true });
  if (all[0]) return all[0];
  throw new Error('No active Edge tab found.');
}

async function waitTabReady(tab, maxMs = 800) {
  if (!tab || tab.status === 'complete') return tab;
  const deadline = Date.now() + maxMs;
  let cur = tab;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 80));
    try {
      cur = await chrome.tabs.get(tab.id);
      if (cur.status === 'complete') return cur;
    } catch {
      break;
    }
  }
  return cur;
}

async function sendToTabContent(tab, msg, { write = false } = {}) {
  const readyTab = await waitTabReady(tab, 800);
  const access = safety.checkUrlAccess(readyTab.url || '', cfg.siteRules);
  if (!access.allowed) throw new Error(access.reason);
  if (write && access.mode === 'readonly') throw new Error(access.reason);

  // Fast path: send directly without pre-ping RTT; inject on demand only if receiver doesn't exist yet.
  try {
    const res = await chrome.tabs.sendMessage(readyTab.id, msg);
    injectedTabs.add(readyTab.id);
    if (!res) throw new Error('No response from page content script.');
    return res;
  } catch {
    injectedTabs.delete(readyTab.id);
    await injectContentScript(readyTab.id);
    const res = await chrome.tabs.sendMessage(readyTab.id, msg);
    if (!res) throw new Error('No response from page content script.');
    return res;
  }
}

// ---------- RPC Command Handlers ----------
async function handleRpc(method, params) {
  if (cfg.paused && method !== 'get_status') {
    throw new Error('JARVIS Edge control is paused. Click Resume in the Edge sidebar.');
  }

  if (method === 'get_status') {
    return await buildPanelState();
  }

  if (method === 'list_tabs') {
    const [windows, groups] = await Promise.all([
      chrome.windows.getAll({ populate: true }),
      chrome.tabGroups?.query ? chrome.tabGroups.query({}).catch(() => []) : Promise.resolve([]),
    ]);
    const groupMap = new Map(groups.map((g) => [g.id, { id: g.id, title: g.title || '', color: g.color, collapsed: !!g.collapsed }]));
    const out = windows.map((w, idx) => ({
      windowId: w.id,
      windowIndex: idx + 1,
      focused: !!w.focused,
      left: w.left,
      top: w.top,
      width: w.width,
      height: w.height,
      tabs: (w.tabs || []).map((t) => ({
        id: t.id,
        index: t.index,
        title: t.title || '',
        url: t.url || '',
        active: !!t.active,
        pinned: !!t.pinned,
        audible: !!t.audible,
        muted: !!t.mutedInfo?.muted,
        group: t.groupId >= 0 ? (groupMap.get(t.groupId) || null) : null,
      })),
    }));
    const totalTabs = out.reduce((s, w) => s + w.tabs.length, 0);
    addLog('list_tabs', `Listed ${totalTabs} tabs across ${out.length} window(s)`);
    return { totalTabs, windowCount: out.length, windows: out };
  }

  if (method === 'manage_tabs') {
    return await handleManageTabs(params);
  }

  if (method === 'read_page') {
    const tab = await resolveTab(params.tabId);
    const res = await sendToTabContent(tab, { type: 'jarvis_read_page', params }, { write: false });
    if (!res.ok) throw new Error(res.error || 'Failed to read page');
    addLog('read_page', `Read "${tab.title || tab.url}" (${res.data.elements?.length || 0} controls)`);
    return { tabId: tab.id, ...res.data };
  }

  if (method === 'act') {
    const tab = await resolveTab(params.tabId);
    const action = String(params.action || '');
    if (action === 'navigate') {
      const targetUrl = String(params.url || '').trim();
      if (!/^https?:\/\//i.test(targetUrl)) throw new Error('Only http:// and https:// URLs are allowed.');
      const check = safety.checkUrlAccess(targetUrl, cfg.siteRules);
      if (!check.allowed) throw new Error(check.reason);
      await chrome.tabs.update(tab.id, { url: targetUrl });
      addLog('navigate', `Navigated tab to ${targetUrl}`);
      return { ok: true, tabId: tab.id, url: targetUrl };
    }
    if (action === 'go_back') {
      await chrome.tabs.goBack(tab.id);
      addLog('go_back', `Went back in "${tab.title}"`);
      return { ok: true, tabId: tab.id };
    }
    if (action === 'go_forward') {
      await chrome.tabs.goForward(tab.id);
      addLog('go_forward', `Went forward in "${tab.title}"`);
      return { ok: true, tabId: tab.id };
    }
    const isReadOnlyAct = action === 'scroll' || action === 'highlight' || action === 'wait_for' || action === 'locate';
    const res = await sendToTabContent(tab, { type: 'jarvis_act', params }, { write: !isReadOnlyAct });
    if (action !== 'locate') {
      addLog(action, res.ok ? `${action} on "${tab.title}"` : (res.error || `${action} blocked`), !!res.ok);
    }
    return { tabId: tab.id, ...res };
  }

  if (method === 'media') {
    let tab = null;
    if (Number.isInteger(params.tabId)) {
      tab = await chrome.tabs.get(params.tabId);
    } else {
      // Prefer active tab if it has audible media or is a media site, else any audible tab in Edge!
      const active = await resolveTab(null);
      const all = await chrome.tabs.query({});
      const audible = all.find((t) => t.audible);
      tab = active.audible || /youtube\.com|spotify\.com|vimeo\.com|echo360|panopto|moodle/i.test(active.url || '')
        ? active
        : (audible || active);
    }
    const res = await sendToTabContent(tab, { type: 'jarvis_media', params }, { write: false });
    if (!res.ok) throw new Error(res.error || 'Media control failed');
    addLog('media', `${params.command || 'status'} on "${tab.title}"`);
    return { tabId: tab.id, title: tab.title, media: res.data };
  }

  if (method === 'history') {
    const items = await chrome.history.search({
      text: String(params.query || ''),
      maxResults: Math.min(50, Math.max(1, Number(params.maxResults) || 15)),
      startTime: typeof params.days === 'number' ? Date.now() - params.days * 86400_000 : Date.now() - 14 * 86400_000,
    });
    addLog('history', `Searched history "${params.query || '*'}" (${items.length} hits)`);
    return {
      count: items.length,
      items: items.map((i) => ({ title: i.title || '', url: i.url || '', lastVisitTime: i.lastVisitTime, visitCount: i.visitCount })),
    };
  }

  if (method === 'bookmarks') {
    const op = String(params.op || 'search');
    if (op === 'add') {
      const tab = await resolveTab(params.tabId);
      const title = String(params.title || tab.title || 'Bookmark');
      const url = String(params.url || tab.url || '');
      if (!/^https?:\/\//i.test(url)) throw new Error('Cannot bookmark non-web URL.');
      const bm = await chrome.bookmarks.create({ title, url });
      addLog('bookmarks', `Bookmarked "${bm.title}"`);
      return { ok: true, bookmark: { id: bm.id, title: bm.title, url: bm.url } };
    }
    const items = params.query
      ? await chrome.bookmarks.search(String(params.query))
      : await chrome.bookmarks.getRecent(Math.min(30, Number(params.maxResults) || 15));
    const filtered = items.filter((b) => b.url).slice(0, Number(params.maxResults) || 20);
    addLog('bookmarks', `Listed ${filtered.length} bookmark(s)`);
    return { count: filtered.length, items: filtered.map((b) => ({ id: b.id, title: b.title, url: b.url })) };
  }

  if (method === 'downloads') {
    const items = await chrome.downloads.search({
      limit: Math.min(25, Math.max(1, Number(params.limit) || 10)),
      orderBy: ['-startTime'],
    });
    addLog('downloads', `Checked ${items.length} recent download(s)`);
    return {
      count: items.length,
      items: items.map((d) => ({
        id: d.id,
        filename: d.filename,
        url: d.finalUrl || d.url,
        state: d.state,
        bytesReceived: d.bytesReceived,
        totalBytes: d.totalBytes,
        startTime: d.startTime,
      })),
    };
  }

  if (method === 'screenshot') {
    const tab = await resolveTab(params.tabId);
    const check = safety.checkUrlAccess(tab.url || '', cfg.siteRules);
    if (!check.allowed) throw new Error(check.reason);
    if (!tab.active) {
      await chrome.tabs.update(tab.id, { active: true });
      await new Promise((r) => setTimeout(r, 70));
    }
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 75 });
    addLog('screenshot', `Captured "${tab.title}"`);
    return { tabId: tab.id, title: tab.title, url: tab.url, dataUrl };
  }

  throw new Error(`Unknown RPC method: ${method}`);
}

async function handleManageTabs(params = {}) {
  const op = String(params.op || '');

  if (op === 'open') {
    const url = params.url ? String(params.url).trim() : undefined;
    if (url && !/^https?:\/\//i.test(url)) throw new Error('Only http:// and https:// URLs can be opened.');
    const created = await chrome.tabs.create({
      url,
      active: params.active !== false,
      ...(Number.isInteger(params.windowId) ? { windowId: params.windowId } : {}),
    });
    if (params.active !== false && Number.isInteger(created?.windowId)) {
      await chrome.windows.update(created.windowId, { focused: true }).catch(() => {});
    }
    addLog('tab_open', `Opened ${url || 'New Tab'}`);
    return { ok: true, tab: { id: created.id, title: created.title || '', url: created.pendingUrl || created.url || '' } };
  }

  if (op === 'reopen_closed') {
    const restored = await chrome.sessions.restore();
    const t = restored?.tab;
    addLog('tab_reopen', `Reopened ${t?.title || 'last closed tab'}`);
    return { ok: true, tab: t ? { id: t.id, title: t.title, url: t.url } : null };
  }

  if (op === 'switch') {
    let target = null;
    if (Number.isInteger(params.tabId)) {
      target = await chrome.tabs.get(params.tabId);
    } else if (typeof params.query === 'string' && params.query.trim()) {
      const q = params.query.trim().toLowerCase();
      const all = await chrome.tabs.query({});
      target = all.find((t) => (t.title || '').toLowerCase().includes(q) || (t.url || '').toLowerCase().includes(q));
      if (!target) throw new Error(`No open tab matching "${params.query}".`);
    } else {
      throw new Error('Specify tabId or query to switch tabs.');
    }
    await chrome.tabs.update(target.id, { active: true });
    await chrome.windows.update(target.windowId, { focused: true });
    addLog('tab_switch', `Switched to "${target.title}"`);
    return { ok: true, tab: { id: target.id, title: target.title, url: target.url } };
  }

  if (op === 'next' || op === 'prev') {
    const active = await resolveTab(null);
    const tabs = await chrome.tabs.query({ windowId: active.windowId });
    if (!tabs.length) return { ok: false };
    const idx = tabs.findIndex((t) => t.id === active.id);
    const nextIdx = op === 'next' ? (idx + 1) % tabs.length : (idx - 1 + tabs.length) % tabs.length;
    const nextTab = tabs[nextIdx];
    await chrome.tabs.update(nextTab.id, { active: true });
    addLog(`tab_${op}`, `Switched to "${nextTab.title}"`);
    return { ok: true, tab: { id: nextTab.id, title: nextTab.title, url: nextTab.url } };
  }

  if (op === 'close') {
    if (Array.isArray(params.tabIds) && params.tabIds.length) {
      await chrome.tabs.remove(params.tabIds);
      addLog('tab_close', `Closed ${params.tabIds.length} tab(s)`);
      return { ok: true, closed: params.tabIds.length };
    }
    const tab = await resolveTab(params.tabId);
    await chrome.tabs.remove(tab.id);
    addLog('tab_close', `Closed "${tab.title}"`);
    return { ok: true, closed: 1, title: tab.title };
  }

  if (op === 'reload') {
    const tab = await resolveTab(params.tabId);
    await chrome.tabs.reload(tab.id, { bypassCache: !!params.bypassCache });
    addLog('tab_reload', `Reloaded "${tab.title}"`);
    return { ok: true, tabId: tab.id };
  }

  if (op === 'duplicate') {
    const tab = await resolveTab(params.tabId);
    const dup = await chrome.tabs.duplicate(tab.id);
    addLog('tab_duplicate', `Duplicated "${tab.title}"`);
    return { ok: true, tabId: dup?.id };
  }

  if (op === 'pin' || op === 'unpin') {
    const tab = await resolveTab(params.tabId);
    await chrome.tabs.update(tab.id, { pinned: op === 'pin' });
    addLog(`tab_${op}`, `${op === 'pin' ? 'Pinned' : 'Unpinned'} "${tab.title}"`);
    return { ok: true, tabId: tab.id, pinned: op === 'pin' };
  }

  if (op === 'mute' || op === 'unmute') {
    const tab = await resolveTab(params.tabId);
    await chrome.tabs.update(tab.id, { muted: op === 'mute' });
    addLog(`tab_${op}`, `${op === 'mute' ? 'Muted' : 'Unmuted'} "${tab.title}"`);
    return { ok: true, tabId: tab.id, muted: op === 'mute' };
  }

  if (op === 'move_to_window') {
    const tab = await resolveTab(params.tabId);
    if (!Number.isInteger(params.windowId)) throw new Error('windowId is required to move a tab to another window.');
    await chrome.tabs.move(tab.id, { windowId: params.windowId, index: -1 });
    await chrome.tabs.update(tab.id, { active: true });
    addLog('tab_move', `Moved "${tab.title}" to window ${params.windowId}`);
    return { ok: true, tabId: tab.id, windowId: params.windowId };
  }

  if (op === 'group') {
    let tabIds = Array.isArray(params.tabIds) ? params.tabIds.filter(Number.isInteger) : [];
    if (!tabIds.length && typeof params.query === 'string' && params.query.trim()) {
      const q = params.query.trim().toLowerCase();
      const all = await chrome.tabs.query({ currentWindow: true });
      tabIds = all.filter((t) => (t.title || '').toLowerCase().includes(q) || (t.url || '').toLowerCase().includes(q)).map((t) => t.id);
    }
    if (!tabIds.length) {
      // Auto-group tabs in the current window by domain if no specific list/query given
      const all = await chrome.tabs.query({ currentWindow: true });
      const byHost = new Map();
      for (const t of all) {
        if (!t.url || !/^https?:/i.test(t.url) || t.pinned) continue;
        const host = new URL(t.url).hostname.replace(/^www\./, '');
        if (!byHost.has(host)) byHost.set(host, []);
        byHost.get(host).push(t.id);
      }
      let created = 0;
      const colors = ['cyan', 'blue', 'purple', 'green', 'orange', 'yellow', 'pink'];
      for (const [host, ids] of byHost) {
        if (ids.length < 2) continue;
        const gid = await chrome.tabs.group({ tabIds: ids });
        await chrome.tabGroups.update(gid, { title: host.split('.')[0].toUpperCase(), color: colors[created % colors.length] });
        created++;
      }
      addLog('tab_group', created ? `Auto-grouped ${created} domain group(s)` : 'No duplicate-domain tabs to auto-group');
      return { ok: true, groupsCreated: created };
    }
    const gid = await chrome.tabs.group({ tabIds });
    const validColors = new Set(['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange']);
    const updateOpts = {};
    if (params.title) updateOpts.title = String(params.title).slice(0, 32);
    if (params.color && validColors.has(params.color)) updateOpts.color = params.color;
    if (typeof params.collapsed === 'boolean') updateOpts.collapsed = params.collapsed;
    if (Object.keys(updateOpts).length) await chrome.tabGroups.update(gid, updateOpts);
    addLog('tab_group', `Grouped ${tabIds.length} tab(s)${updateOpts.title ? ` into "${updateOpts.title}"` : ''}`);
    return { ok: true, groupId: gid, count: tabIds.length };
  }

  if (op === 'ungroup') {
    const tabIds = Array.isArray(params.tabIds) && params.tabIds.length
      ? params.tabIds
      : [(await resolveTab(params.tabId)).id];
    await chrome.tabs.ungroup(tabIds);
    addLog('tab_ungroup', `Ungrouped ${tabIds.length} tab(s)`);
    return { ok: true, count: tabIds.length };
  }

  throw new Error(`Unsupported manage_tabs op: ${op}`);
}

// ---------- Side Panel & Content Script Internal Messages ----------
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return false;
  (async () => {
    if (msg.type === 'panel_get_state') {
      return { ok: true, state: await buildPanelState() };
    }
    if (msg.type === 'panel_save_config') {
      cfg.token = String(msg.token || '').trim();
      cfg.port = Math.max(1024, Math.min(65535, Number(msg.port) || DEFAULT_PORT));
      await saveConfig();
      reconnectAttempt = 0;
      connectBridge(true);
      return { ok: true, state: await buildPanelState() };
    }
    if (msg.type === 'panel_toggle_pause' || msg.type === 'emergency_pause') {
      cfg.paused = msg.type === 'emergency_pause' ? true : !cfg.paused;
      await saveConfig();
      pushBridgeStatus('status');
      addLog('control', cfg.paused ? 'Edge control PAUSED' : 'Edge control RESUMED', !cfg.paused);
      return { ok: true, state: await buildPanelState() };
    }
    if (msg.type === 'panel_set_site_rule') {
      const host = String(msg.host || '').toLowerCase().trim();
      const rule = ['full', 'readonly', 'block'].includes(msg.rule) ? msg.rule : 'full';
      if (host) {
        if (rule === 'full') delete cfg.siteRules[host];
        else cfg.siteRules[host] = rule;
        await saveConfig();
        addLog('shield', `${host} → ${rule.toUpperCase()}`);
      }
      return { ok: true, state: await buildPanelState() };
    }
    if (msg.type === 'panel_send_prompt' && typeof msg.text === 'string' && msg.text.trim()) {
      const summary = await getActiveTabSummary();
      const sent = wsSend({ type: 'user_prompt', text: msg.text.trim(), activeTab: summary.activeTab });
      if (!sent) return { ok: false, error: 'Not connected to Pradip JARVIS desktop app.' };
      addLog('prompt', `Sent: "${msg.text.trim()}"`);
      return { ok: true };
    }
    if (msg.type === 'panel_quick_action') {
      const act = String(msg.action || '');
      if (act === 'group_tabs') await handleManageTabs({ op: 'group' });
      else if (act === 'reopen_closed') await handleManageTabs({ op: 'reopen_closed' });
      else if (act === 'mute_active') {
        const tab = await resolveTab(null);
        await handleManageTabs({ op: tab.mutedInfo?.muted ? 'unmute' : 'mute', tabId: tab.id });
      } else if (act === 'find_audio') {
        const audible = (await chrome.tabs.query({ audible: true }))[0];
        if (audible) await handleManageTabs({ op: 'switch', tabId: audible.id });
        else addLog('find_audio', 'No audible tabs playing right now', false);
      } else if (act === 'summarize') {
        const summary = await getActiveTabSummary();
        wsSend({ type: 'user_prompt', text: 'Read my current Edge tab and give me a concise summary.', activeTab: summary.activeTab });
        addLog('prompt', 'Requested page summary from JARVIS');
      }
      return { ok: true, state: await buildPanelState() };
    }
    if (msg.type === 'panel_clear_log') {
      actionLog = [];
      await chrome.storage.local.set({ jarvisActionLog: [] });
      broadcastToPanel();
      return { ok: true, state: await buildPanelState() };
    }
    return { ok: false };
  })()
    .then((r) => sendResponse(r))
    .catch((e) => sendResponse({ ok: false, error: e?.message || String(e) }));
  return true;
});

// ---------- MV3 Lifecycle & Keepalive Hooks ----------
function ensureKeepaliveAlarm() {
  chrome.alarms?.create(KEEPALIVE_ALARM, { periodInMinutes: 0.5 });
}

chrome.runtime.onInstalled.addListener(async () => {
  ensureKeepaliveAlarm();
  try { await chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }); } catch {}
  await loadConfig();
  connectBridge(true);
});

chrome.runtime.onStartup.addListener(async () => {
  ensureKeepaliveAlarm();
  await loadConfig();
  connectBridge(true);
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === KEEPALIVE_ALARM) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      wsSend({ type: 'pong', t: Date.now() });
    } else {
      connectBridge();
    }
  }
});

// Keep JARVIS informed of tab count & active tab seamlessly across all 3 monitors.
let tabPushTimer = null;
function scheduleTabPush() {
  clearTimeout(tabPushTimer);
  tabPushTimer = setTimeout(() => {
    if (connected) pushBridgeStatus('status');
    else connectBridge();
    broadcastToPanel();
  }, 180);
}
chrome.tabs.onActivated.addListener(scheduleTabPush);
chrome.tabs.onCreated.addListener(scheduleTabPush);
chrome.tabs.onRemoved.addListener((tabId) => {
  injectedTabs.delete(tabId);
  scheduleTabPush();
});
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status === 'loading' || info.url) injectedTabs.delete(tabId);
  if (info.title || info.url || info.audible !== undefined || info.mutedInfo) scheduleTabPush();
});

// Boot immediately when the service worker wakes up.
ensureKeepaliveAlarm();
try { chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }); } catch {}
loadConfig().then(() => connectBridge());

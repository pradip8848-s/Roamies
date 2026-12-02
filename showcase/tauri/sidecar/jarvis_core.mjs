// Pradip JARVIS v2 — Modular Core Backbone (Event Bus, Performance/Token Tracker, Unified Approval Queue).
// Designed as the clean foundation for desktop HUD, Edge bridge, voice STT/TTS, and upcoming
// iPhone 16 Pro Max remote approvals & 24/7 Cleaning Company operations.
import crypto from 'node:crypto';

export function createJarvisCore() {
  const listeners = new Map(); // event -> Set<fn>
  const approvals = new Map(); // id -> { id, title, summary, channel, createdAt, resolve, timer }

  const metrics = {
    startedAt: Date.now(),
    sttEngine: 'local',
    lastSttMs: 0,
    lastReplyMs: 0,
    turnCount: 0,
    fastPathCount: 0,
    sessionInTokens: 0,
    sessionOutTokens: 0,
    sessionCacheRead: 0,
    tokenSaver: true,
    lowRamVoice: false,
    visibleCursor: true,
  };

  function on(event, fn) {
    if (typeof fn !== 'function') return () => {};
    let set = listeners.get(event);
    if (!set) { set = new Set(); listeners.set(event, set); }
    set.add(fn);
    return () => { set.delete(fn); };
  }

  function emit(event, payload) {
    const set = listeners.get(event);
    if (!set) return;
    for (const fn of [...set]) {
      try { fn(payload); } catch {}
    }
  }

  function setConfig(patch = {}) {
    if (typeof patch.sttEngine === 'string') metrics.sttEngine = patch.sttEngine;
    if (typeof patch.tokenSaver === 'boolean') metrics.tokenSaver = patch.tokenSaver;
    if (typeof patch.lowRamVoice === 'boolean') metrics.lowRamVoice = patch.lowRamVoice;
    if (typeof patch.visibleCursor === 'boolean') metrics.visibleCursor = patch.visibleCursor;
    emit('health', snapshot());
  }

  function recordStt({ engine, ms }) {
    if (typeof engine === 'string') metrics.sttEngine = engine;
    if (Number.isFinite(ms)) metrics.lastSttMs = Math.max(0, Math.round(ms));
    emit('health', snapshot());
  }

  function recordFastPath() {
    metrics.fastPathCount++;
    metrics.lastReplyMs = 50;
    emit('health', snapshot());
  }

  function recordTurn({ inTokens = 0, outTokens = 0, cacheRead = 0, ms = 0 } = {}) {
    metrics.turnCount++;
    metrics.sessionInTokens += Math.max(0, Number(inTokens) || 0);
    metrics.sessionOutTokens += Math.max(0, Number(outTokens) || 0);
    metrics.sessionCacheRead += Math.max(0, Number(cacheRead) || 0);
    metrics.lastReplyMs = Math.max(0, Math.round(Number(ms) || 0));
    emit('health', snapshot());
  }

  function snapshot() {
    const rssMb = Math.round((process.memoryUsage?.().rss || 0) / 1048576);
    return {
      ...metrics,
      sidecarRssMb: rssMb,
      pendingApprovals: approvals.size,
      uptimeSec: Math.floor((Date.now() - metrics.startedAt) / 1000),
    };
  }

  /**
   * Unified human-in-the-loop approval pipeline.
   * Desktop HUD, overlay bubbles, and future iPhone Telegram buttons can all subscribe to
   * `approval_requested` and call `resolveApproval(id, true|false)`.
   */
  function requestApproval({ title, summary, channel = 'desktop', timeoutMs = 120_000, meta = null } = {}) {
    const id = crypto.randomBytes(6).toString('hex');
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (!approvals.has(id)) return;
        approvals.delete(id);
        emit('approval_resolved', { id, approved: false, reason: 'timeout' });
        resolve({ approved: false, reason: 'timeout', id });
      }, Math.max(1000, Number(timeoutMs) || 120_000));
      timer.unref?.();

      const item = {
        id,
        title: String(title || 'Approval Required'),
        summary: String(summary || ''),
        channel: String(channel || 'desktop'),
        meta,
        createdAt: Date.now(),
        resolve,
        timer,
      };
      approvals.set(id, item);
      emit('approval_requested', { id, title: item.title, summary: item.summary, channel: item.channel, meta, createdAt: item.createdAt });
      emit('health', snapshot());
    });
  }

  function resolveApproval(id, approved, note = '') {
    const item = approvals.get(id);
    if (!item) return false;
    clearTimeout(item.timer);
    approvals.delete(id);
    const result = { approved: !!approved, note: String(note || ''), id };
    emit('approval_resolved', result);
    emit('health', snapshot());
    item.resolve(result);
    return true;
  }

  function listPendingApprovals() {
    return [...approvals.values()].map(({ id, title, summary, channel, meta, createdAt }) => ({
      id, title, summary, channel, meta, createdAt,
    }));
  }

  function dispose() {
    for (const [id, item] of approvals) {
      clearTimeout(item.timer);
      item.resolve({ approved: false, reason: 'shutdown', id });
    }
    approvals.clear();
    listeners.clear();
  }

  return {
    on,
    emit,
    setConfig,
    recordStt,
    recordFastPath,
    recordTurn,
    snapshot,
    requestApproval,
    resolveApproval,
    listPendingApprovals,
    dispose,
  };
}

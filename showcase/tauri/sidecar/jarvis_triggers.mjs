// JARVIS $0-Idle Local Proactive Triggers + Hard Daily Budget Kill-Switch ([0-New-Dep]).
// Watches ~/Downloads for new KOI lecture/assignment PDFs/DOCXs (auto-indexes locally into jarvisRag),
// checks upcoming deadlines/bills every 60s locally at $0 tokens, and enforces hard daily token caps.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const KOI_FILE_RE = /(?:ICT\d{3}|BUS\d{3}|KOI|lecture|tutorial|assignment|week[\s_-]*\d+|rubric).*\.(?:pdf|docx|pptx)$/i;

export function createJarvisTriggers({
  jarvisRag = null,
  jarvisMemory = null,
  jarvisFinance = null,
  usage = null,
  getDailyCap = () => 0,
  downloadsDir = path.join(os.homedir(), 'Downloads'),
  onAlert = () => {},
  notifyToast = null,
  pollIntervalMs = 60_000,
  enabledMap = null,
} = {}) {
  let watcher = null;
  let timer = null;
  let stopped = false;
  const alerted = new Set();
  const pendingIndex = new Map();
  const enabled = {
    budget_cap: enabledMap?.budget_cap !== false,
    bill_due: enabledMap?.bill_due !== false,
    deadline_soon: enabledMap?.deadline_soon !== false,
    rag_watch: enabledMap?.rag_watch !== false,
  };
  const firedCounts = { budget_cap: 0, bill_due: 0, deadline_soon: 0, rag_watch: 0 };
  const recentAlerts = [];

  function emit(alert) {
    const k = alert.kind === 'rag_indexed' ? 'rag_watch' : alert.kind;
    if (k in firedCounts) firedCounts[k]++;
    recentAlerts.unshift({ ...alert, at: Date.now() });
    if (recentAlerts.length > 20) recentAlerts.length = 20;
    try { onAlert(alert); } catch {}
    try { notifyToast?.(alert); } catch {}
  }

  function evaluateBudgetKillSwitch() {
    const cap = Number(getDailyCap?.() || 0);
    if (!cap || !usage?.checkCap) return { cap: 0, exceeded: false, percent: 0 };
    const status = usage.checkCap(cap);
    if (enabled.budget_cap && status.exceeded && !alerted.has('budget_cap')) {
      alerted.add('budget_cap');
      emit({
        kind: 'budget_cap',
        priority: 'high',
        title: 'Daily Token Cap Reached',
        body: `Today's token cap (${cap.toLocaleString()}) has been reached. New cloud AI turns are paused until midnight; $0 offline commands (and local Ollama, if selected) keep working. Raise or switch off the cap in Control Center → AI Router & Budget.`,
      });
    }
    return status;
  }

  function checkLocalAlerts() {
    if (stopped) return;
    evaluateBudgetKillSwitch();
    if (enabled.bill_due) {
      try {
        const bills = jarvisFinance?.upcomingBills?.(3) || [];
        for (const b of bills) {
          const k = `bill:${b.id || b.title}:${b.dueDate || ''}`;
          if (alerted.has(k)) continue;
          alerted.add(k);
          emit({
            kind: 'bill_due',
            priority: 'medium',
            title: `Upcoming Bill: ${b.title}`,
            body: `${b.title}${b.amount ? ` ($${b.amount} AUD)` : ''} due ${b.dueDate}.`,
          });
        }
      } catch { /* ignore */ }
    }
    if (enabled.deadline_soon) {
      try {
        const deadlines = jarvisMemory?.list?.({ category: 'assignments_deadlines', limit: 6 }) || [];
        const now = Date.now();
        for (const d of deadlines) {
          const m = /\b(20\d{2}-\d{2}-\d{2})\b/.exec(d.content);
          if (!m) continue;
          const ts = Date.parse(`${m[1]}T23:59:00+10:00`);
          if (!Number.isFinite(ts)) continue;
          const hrs = (ts - now) / 3_600_000;
          if (hrs > 0 && hrs <= 48) {
            const k = `deadline:${d.id}:${m[1]}`;
            if (alerted.has(k)) continue;
            alerted.add(k);
            emit({
              kind: 'deadline_soon',
              priority: 'high',
              title: `KOI Deadline in ${Math.max(1, Math.round(hrs))}h`,
              body: `${d.key ? `${d.key}: ` : ''}${d.content}`,
            });
          }
        }
      } catch { /* ignore */ }
    }
  }

  function scheduleIndex(filePath) {
    if (stopped || !jarvisRag || !enabled.rag_watch) return;
    clearTimeout(pendingIndex.get(filePath));
    const t = setTimeout(async () => {
      pendingIndex.delete(filePath);
      if (stopped || !enabled.rag_watch || !fs.existsSync(filePath)) return;
      try {
        const res = await jarvisRag.indexFile(filePath);
        if (res?.ok && !res.skipped) {
          emit({
            kind: 'rag_indexed',
            priority: 'low',
            title: 'KOI Study File Indexed ($0 Local)',
            body: `Indexed ${res.title} (${res.subject}, ${res.chunks} chunks) for instant offline search.`,
          });
        }
      } catch { /* ignore partial download */ }
    }, 1500);
    t.unref?.();
    pendingIndex.set(filePath, t);
  }

  function start() {
    if (stopped) return;
    if (jarvisRag && downloadsDir && fs.existsSync(downloadsDir)) {
      try {
        watcher = fs.watch(downloadsDir, { persistent: false }, (_ev, filename) => {
          if (!enabled.rag_watch || !filename || !KOI_FILE_RE.test(String(filename))) return;
          scheduleIndex(path.join(downloadsDir, String(filename)));
        });
        watcher.on('error', () => {});
      } catch { watcher = null; }
    }
    if (pollIntervalMs > 0) {
      timer = setInterval(checkLocalAlerts, pollIntervalMs);
      timer.unref?.();
    }
    checkLocalAlerts();
  }

  function stop() {
    stopped = true;
    if (timer) { clearInterval(timer); timer = null; }
    if (watcher) { try { watcher.close(); } catch {} watcher = null; }
    for (const t of pendingIndex.values()) clearTimeout(t);
    pendingIndex.clear();
  }

  function setTriggerEnabled(id, on) {
    if (id in enabled) enabled[id] = !!on;
    return getStatus();
  }

  function getStatus() {
    return {
      running: !stopped,
      watchingDownloads: !!watcher,
      triggers: [
        { id: 'rag_watch', label: 'KOI Downloads Auto-Indexer ($0)', desc: 'Auto-indexes ICT/KOI PDFs & DOCXs dropped in ~/Downloads', enabled: enabled.rag_watch, fired: firedCounts.rag_watch },
        { id: 'deadline_soon', label: 'KOI 48h Deadline Watch ($0)', desc: 'Alerts locally when an assignment due date is within 48 hours', enabled: enabled.deadline_soon, fired: firedCounts.deadline_soon },
        { id: 'bill_due', label: 'AUD Bill Due Watch ($0)', desc: 'Alerts locally for upcoming bills within 3 days', enabled: enabled.bill_due, fired: firedCounts.bill_due },
        { id: 'budget_cap', label: 'Daily Token Hard Kill-Switch', desc: 'Pauses paid cloud turns at midnight cap while keeping $0 commands alive', enabled: enabled.budget_cap, fired: firedCounts.budget_cap },
      ],
      recentAlerts: recentAlerts.slice(0, 8),
    };
  }

  return { start, stop, checkLocalAlerts, evaluateBudgetKillSwitch, setTriggerEnabled, getStatus };
}

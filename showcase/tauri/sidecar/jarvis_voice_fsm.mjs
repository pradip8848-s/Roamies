// Pradip JARVIS v3.1 (Super Build #8) — Pure Single-Source-of-Truth Voice-Turn FSM.
// Owns turn identity (monotonic turnId + seq), watchdog-backed transitions, idempotent (turnId, rid)
// speech completion deduplication, active-only 1000 ms overlay reconciliation heartbeat, and a
// 25-entry transition ring buffer for Copy Diagnostics. Pure & zero-I/O for deterministic unit testing.

export const VOICE_STATES = Object.freeze({
  IDLE: 'IDLE',
  WAKE: 'WAKE',
  CAPTURE: 'CAPTURE',
  THINK: 'THINK',
  SPEAK: 'SPEAK',
  DRAW_SPEAK: 'DRAW_SPEAK',
  COOLDOWN: 'COOLDOWN',
});

const VALID_STATES = new Set(Object.values(VOICE_STATES));

export function speechWatchdogMs(chars = 80) {
  const n = Number.isFinite(Number(chars)) ? Math.max(0, Number(chars)) : 80;
  return Math.max(12_000, Math.min(48_000, Math.round(n * 140 + 6_000)));
}

export function createVoiceTurnFsm({
  now = () => Date.now(),
  heartbeatMs = 1000,
  cooldownMs = 1800,
  captureTimeoutMs = 20_000,
  thinkTimeoutMs = 125_000,
  onState = () => {},
  onWatchdog = () => {},
  onHeartbeat = () => {},
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
} = {}) {
  let state = VOICE_STATES.IDLE;
  let turnId = 0;
  let seq = 0;
  let activeRid = null;
  let activeDrawBeat = null; // { id, beat }
  let watchdogTimer = null;
  let heartbeatTimer = null;
  const endedRids = new Set();
  const ring = [];
  const RING_MAX = 25;

  const isSpeakingState = (st = state) => st === VOICE_STATES.SPEAK || st === VOICE_STATES.DRAW_SPEAK;

  function record(from, to, reason, rid = activeRid) {
    ring.push({
      at: new Date(now()).toISOString(),
      from,
      to,
      reason: String(reason || ''),
      turnId,
      seq,
      ...(rid ? { rid } : {}),
    });
    if (ring.length > RING_MAX) ring.shift();
  }

  function snapshot() {
    return {
      turnId,
      seq,
      state,
      speaking: isSpeakingState(),
      rid: activeRid,
      drawBeat: activeDrawBeat ? { ...activeDrawBeat } : null,
    };
  }

  function clearWatchdog() {
    if (watchdogTimer != null) {
      clearTimeoutFn(watchdogTimer);
      watchdogTimer = null;
    }
  }

  function stopHeartbeat() {
    if (heartbeatTimer != null) {
      clearIntervalFn(heartbeatTimer);
      heartbeatTimer = null;
    }
  }

  function syncHeartbeat() {
    const needsBeat = state === VOICE_STATES.SPEAK || state === VOICE_STATES.DRAW_SPEAK || state === VOICE_STATES.COOLDOWN;
    if (needsBeat && heartbeatTimer == null && heartbeatMs > 0) {
      heartbeatTimer = setIntervalFn(() => {
        try { onHeartbeat(snapshot()); } catch {}
      }, heartbeatMs);
      heartbeatTimer?.unref?.();
    } else if (!needsBeat && heartbeatTimer != null) {
      stopHeartbeat();
    }
  }

  function armWatchdog(ms, expectSeq) {
    clearWatchdog();
    if (!Number.isFinite(ms) || ms <= 0) return;
    watchdogTimer = setTimeoutFn(() => {
      if (seq !== expectSeq) return;
      watchdogTimer = null;
      const timedOutState = state;
      const timedOutRid = activeRid;
      const timedOutTurn = turnId;
      record(timedOutState, timedOutState, `watchdog:${timedOutState}`, timedOutRid);
      try {
        onWatchdog({
          state: timedOutState,
          turnId: timedOutTurn,
          seq: expectSeq,
          rid: timedOutRid,
          drawBeat: activeDrawBeat ? { ...activeDrawBeat } : null,
        });
      } catch {}
    }, ms);
    watchdogTimer?.unref?.();
  }

  function rememberEndedRid(rid) {
    if (!rid) return;
    endedRids.add(rid);
    if (endedRids.size > 32) {
      endedRids.delete(endedRids.values().next().value);
    }
  }

  /**
   * Transition to a new Voice-Turn state with monotonic seq, watchdog management, and overlay payload emit.
   */
  function transition(nextState, {
    reason = '',
    newTurn = false,
    rid = undefined,
    drawBeat = undefined,
    chars = 80,
    watchdogMs = undefined,
  } = {}) {
    if (!VALID_STATES.has(nextState)) {
      throw new Error(`Invalid voice FSM state: ${nextState}`);
    }
    const prev = state;
    if (newTurn || (turnId === 0 && nextState !== VOICE_STATES.IDLE && nextState !== VOICE_STATES.WAKE)) {
      turnId++;
    }
    seq++;
    state = nextState;

    if (rid !== undefined) {
      activeRid = rid || null;
    } else if (!isSpeakingState(nextState)) {
      activeRid = null;
    }

    if (drawBeat !== undefined) {
      activeDrawBeat = drawBeat ? { id: String(drawBeat.id), beat: Number(drawBeat.beat) } : null;
    } else if (nextState !== VOICE_STATES.DRAW_SPEAK) {
      activeDrawBeat = null;
    }

    record(prev, nextState, reason, activeRid);

    // Every non-IDLE / non-WAKE state is watchdog-backed so a dropped message can never deadlock the mic.
    let wMs = watchdogMs;
    if (wMs === undefined) {
      if (nextState === VOICE_STATES.SPEAK || nextState === VOICE_STATES.DRAW_SPEAK) {
        wMs = speechWatchdogMs(chars);
      } else if (nextState === VOICE_STATES.COOLDOWN) {
        wMs = cooldownMs;
      } else if (nextState === VOICE_STATES.CAPTURE) {
        wMs = captureTimeoutMs;
      } else if (nextState === VOICE_STATES.THINK) {
        wMs = thinkTimeoutMs;
      } else {
        wMs = 0;
      }
    }
    if (wMs > 0) armWatchdog(wMs, seq);
    else clearWatchdog();

    syncHeartbeat();
    const snap = snapshot();
    try { onState(snap); } catch {}
    return snap;
  }

  /** Update active speech rid & re-arm speech watchdog when streaming download finishes and WebAudio continues playing. */
  function attachSpeechId(rid, chars = 80) {
    if (!isSpeakingState()) return false;
    if (rid) activeRid = rid;
    armWatchdog(speechWatchdogMs(chars), seq);
    return true;
  }

  /**
   * Idempotently accept a speech_ended event for `rid` (and optional `msgTurnId`).
   * Returns `{ accepted, drawBeat }` so callers know whether to trigger completion / beat_go without double-firing!
   */
  function completeSpeech({ rid = null, turnId: msgTurnId = null, reason = 'speech_ended' } = {}) {
    if (msgTurnId != null && msgTurnId !== turnId) {
      return { accepted: false, stale: true, drawBeat: null };
    }
    if (rid && endedRids.has(rid)) {
      return { accepted: false, duplicate: true, drawBeat: null };
    }
    if (!isSpeakingState()) {
      if (rid) rememberEndedRid(rid);
      return { accepted: false, duplicate: true, drawBeat: null };
    }
    if (activeRid && rid && activeRid !== rid) {
      return { accepted: false, mismatched: true, drawBeat: null };
    }
    const finishedRid = rid || activeRid;
    const finishedBeat = activeDrawBeat ? { ...activeDrawBeat } : null;
    if (finishedRid) rememberEndedRid(finishedRid);
    return {
      accepted: true,
      rid: finishedRid,
      reason,
      drawBeat: finishedBeat,
    };
  }

  function dispose() {
    clearWatchdog();
    stopHeartbeat();
  }

  return {
    transition,
    attachSpeechId,
    completeSpeech,
    snapshot,
    history: (limit = 20) => ring.slice(-Math.max(1, limit)),
    dispose,
    get state() { return state; },
    get turnId() { return turnId; },
    get seq() { return seq; },
    get speaking() { return isSpeakingState(); },
    get activeRid() { return activeRid; },
    get activeDrawBeat() { return activeDrawBeat ? { ...activeDrawBeat } : null; },
  };
}

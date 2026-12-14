// Pradip JARVIS v3.1 (Super Build #8) — Deterministic Unit Tests for Single-Source Voice-Turn FSM.
import assert from 'node:assert/strict';
import { createVoiceTurnFsm, speechWatchdogMs, VOICE_STATES } from '../jarvis_voice_fsm.mjs';

// Fake clock & timers so watchdog + heartbeat tests run deterministically in <5ms.
function fakeTimers() {
  let clock = 1_700_000_000_000;
  let nextId = 1;
  const timeouts = new Map();
  const intervals = new Map();
  return {
    now: () => clock,
    setTimeoutFn: (fn, ms) => {
      const id = nextId++;
      timeouts.set(id, { fn, at: clock + ms });
      return id;
    },
    clearTimeoutFn: (id) => { timeouts.delete(id); },
    setIntervalFn: (fn, ms) => {
      const id = nextId++;
      intervals.set(id, { fn, every: ms, nextAt: clock + ms });
      return id;
    },
    clearIntervalFn: (id) => { intervals.delete(id); },
    advance(ms) {
      clock += ms;
      for (const [id, t] of [...timeouts.entries()]) {
        if (t.at <= clock) {
          timeouts.delete(id);
          t.fn();
        }
      }
      for (const it of [...intervals.values()]) {
        while (it.nextAt <= clock) {
          it.nextAt += it.every;
          it.fn();
        }
      }
    },
    activeTimers: () => ({ timeouts: timeouts.size, intervals: intervals.size }),
  };
}

// 1. Full turn lifecycle + monotonic turnId / seq + active-only heartbeat
{
  const t = fakeTimers();
  const states = [];
  const heartbeats = [];
  const watchdogs = [];
  const fsm = createVoiceTurnFsm({
    now: t.now,
    heartbeatMs: 1000,
    cooldownMs: 1800,
    onState: (s) => states.push(s),
    onHeartbeat: (s) => heartbeats.push(s),
    onWatchdog: (w) => watchdogs.push(w),
    setTimeoutFn: t.setTimeoutFn,
    clearTimeoutFn: t.clearTimeoutFn,
    setIntervalFn: t.setIntervalFn,
    clearIntervalFn: t.clearIntervalFn,
  });

  assert.equal(fsm.state, VOICE_STATES.IDLE);
  assert.equal(t.activeTimers().intervals, 0, 'No heartbeat timer while IDLE');

  fsm.transition(VOICE_STATES.WAKE, { reason: 'boot' });
  assert.equal(fsm.seq, 1);
  assert.equal(t.activeTimers().intervals, 0, 'No heartbeat timer while WAKE (0% idle CPU)');

  fsm.transition(VOICE_STATES.CAPTURE, { newTurn: true, reason: 'wake_hit' });
  assert.equal(fsm.turnId, 1);
  assert.equal(fsm.seq, 2);

  fsm.transition(VOICE_STATES.THINK, { reason: 'transcript_ready' });
  assert.equal(fsm.turnId, 1);
  assert.equal(fsm.seq, 3);

  const sp = fsm.transition(VOICE_STATES.SPEAK, { reason: 'tts_start', rid: 'edge-1', chars: 50 });
  assert.equal(sp.speaking, true);
  assert.equal(t.activeTimers().intervals, 1, 'Heartbeat active during SPEAK');

  t.advance(2100);
  assert.equal(heartbeats.length, 2, '1000ms reconciliation heartbeat emitted twice over 2.1s');
  assert.equal(heartbeats[0].seq, sp.seq);

  // Idempotent speech_ended acceptance
  const c1 = fsm.completeSpeech({ rid: 'edge-1', turnId: 1 });
  assert.equal(c1.accepted, true);
  // Duplicate speech_ended must be rejected so auto_listen never double-fires!
  const c2 = fsm.completeSpeech({ rid: 'edge-1', turnId: 1 });
  assert.equal(c2.accepted, false);
  assert.equal(c2.duplicate, true);
  // Stale turnId must be rejected
  const c3 = fsm.completeSpeech({ rid: 'edge-99', turnId: 0 });
  assert.equal(c3.accepted, false);
  assert.equal(c3.stale, true);

  fsm.transition(VOICE_STATES.WAKE, { reason: 'reply_done' });
  assert.equal(fsm.speaking, false);
  assert.equal(t.activeTimers().intervals, 0, 'Heartbeat stops cleanly upon returning to WAKE');
  assert.equal(watchdogs.length, 0);
  fsm.dispose();
}

// 2. Dropped speech_ended triggers DRAW_SPEAK watchdog with drawBeat payload intact
{
  const t = fakeTimers();
  const watchdogs = [];
  const fsm = createVoiceTurnFsm({
    now: t.now,
    onWatchdog: (w) => watchdogs.push(w),
    setTimeoutFn: t.setTimeoutFn,
    clearTimeoutFn: t.clearTimeoutFn,
    setIntervalFn: t.setIntervalFn,
    clearIntervalFn: t.clearIntervalFn,
  });

  fsm.transition(VOICE_STATES.DRAW_SPEAK, {
    newTurn: true,
    reason: 'draw_beat',
    rid: 'edge-42',
    drawBeat: { id: 'draw-7', beat: 2 },
    chars: 30,
  });
  const waitMs = speechWatchdogMs(30);
  assert.equal(waitMs, 12_000, 'Minimum speech watchdog is 12s');
  t.advance(waitMs + 10);
  assert.equal(watchdogs.length, 1, 'Watchdog fired when speech_ended never arrived');
  assert.equal(watchdogs[0].state, VOICE_STATES.DRAW_SPEAK);
  assert.equal(watchdogs[0].rid, 'edge-42');
  assert.deepEqual(watchdogs[0].drawBeat, { id: 'draw-7', beat: 2 });
  fsm.dispose();
}

// 3. COOLDOWN self-healing watchdog fires at 1.8s if overlay never sends auto_listen
{
  const t = fakeTimers();
  const watchdogs = [];
  const fsm = createVoiceTurnFsm({
    now: t.now,
    cooldownMs: 1800,
    onWatchdog: (w) => watchdogs.push(w),
    setTimeoutFn: t.setTimeoutFn,
    clearTimeoutFn: t.clearTimeoutFn,
    setIntervalFn: t.setIntervalFn,
    clearIntervalFn: t.clearIntervalFn,
  });
  fsm.transition(VOICE_STATES.COOLDOWN, { newTurn: true, reason: 'await_auto_listen' });
  t.advance(1850);
  assert.equal(watchdogs.length, 1);
  assert.equal(watchdogs[0].state, VOICE_STATES.COOLDOWN);
  fsm.dispose();
}

// 4. Transition history ring buffer stays bounded at 25 entries
{
  const fsm = createVoiceTurnFsm({ heartbeatMs: 0 });
  for (let i = 0; i < 40; i++) {
    fsm.transition(i % 2 === 0 ? VOICE_STATES.WAKE : VOICE_STATES.IDLE, { reason: `step_${i}` });
  }
  assert.equal(fsm.history(50).length, 25, 'Ring buffer bounded to last 25 transitions');
  assert.equal(fsm.history(10).length, 10);
  assert.equal(fsm.history(1)[0].reason, 'step_39');
  fsm.dispose();
}

console.log('jarvis voice FSM tests: passed');
process.exit(0);

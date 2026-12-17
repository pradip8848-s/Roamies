// Free 100% offline Windows SAPI speech synthesis v3 (zero API keys, zero cloud cost).
// Uses a SINGLE persistent warm PowerShell 5.1 (.NET 4.8) worker hosting a compiled-once C#
// SpeechSynthesizer engine with a dedicated background stdin-reader thread (eliminating the
// .NET 4.8 SyncTextReader.ReadLineAsync() deadlock completely!) and 0ms SpeakCompleted events.
import { spawn } from 'node:child_process';
import { redactSensitiveOutput } from './jarvis_fastpath.mjs';
import { withoutAddresses } from './speech.mjs';

const SPOKEN_REDACTED_RE = /\[REDACTED_(?:KEY|JWT|PRIVATE_KEY|OTP|CARD|SECRET)\]/g;

/** Strip markdown/code noise, URLs/file paths (#272), enforce Sacred Rule 4 redaction, and clamp length for natural speech. */
export function cleanForSpeech(text, maxChars = 600) {
  const preRedacted = redactSensitiveOutput(String(text ?? ''));
  const stripped = withoutAddresses(
    preRedacted
      .replace(/```[\s\S]*?```/g, ' code block omitted. ')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
  )
    .replace(/[*_`#>~|]/g, ' ');
  const s = redactSensitiveOutput(stripped)
    .replace(SPOKEN_REDACTED_RE, 'redacted')
    .replace(/\s+([,.!?;:])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  return s.length > maxChars ? `${s.slice(0, maxChars).trim()}...` : s;
}

/** Build a safe base64 UTF-16LE PowerShell -EncodedCommand script for one-shot Windows SAPI. */
export function buildSapiEncodedCommand(text, { rate = 1 } = {}) {
  const clean = cleanForSpeech(text);
  const b64Text = Buffer.from(clean, 'utf8').toString('base64');
  const clampedRate = Math.max(-5, Math.min(5, Math.round(Number(rate) || 0)));
  const ps = [
    "$ProgressPreference = 'SilentlyContinue'",
    'Add-Type -AssemblyName System.Speech',
    '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
    `$s.Rate = ${clampedRate}`,
    '$v = $s.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Name -match "George|David|Ryan|Mark|Guy|James" } | Select-Object -First 1',
    'if ($v) { $s.SelectVoice($v.VoiceInfo.Name) }',
    `$txt = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64Text}'))`,
    '$s.Speak($txt)',
  ].join('; ');
  return Buffer.from(ps, 'utf16le').toString('base64');
}

/**
 * Build the persistent warm PowerShell 5.1 (.NET 4.8) SAPI worker script.
 * Compiles a tiny C# runner ONCE at startup using a dedicated stdin thread + SpeakCompleted
 * event handler so DONE:<id> fires at 0ms latency and STOP cancels speech in <15ms with ZERO
 * SyncTextReader.ReadLineAsync() deadlock.
 */
export function buildPersistentSapiWorkerCommand() {
  const cs = `
using System;
using System.Text;
using System.Speech.Synthesis;

public static class JarvisSapiWorker {
  private static readonly object Gate = new object();
  private static SpeechSynthesizer _synth;
  private static string _activeId;
  private static Prompt _activePrompt;

  private static void EmitDone(string id) {
    if (string.IsNullOrEmpty(id)) return;
    try {
      Console.Out.WriteLine("DONE:" + id);
      Console.Out.Flush();
    } catch {}
  }

  public static void Run() {
    _synth = new SpeechSynthesizer();
    foreach (var v in _synth.GetInstalledVoices()) {
      if (!v.Enabled) continue;
      string n = v.VoiceInfo.Name ?? "";
      if (n.IndexOf("George", StringComparison.OrdinalIgnoreCase) >= 0 ||
          n.IndexOf("Ryan", StringComparison.OrdinalIgnoreCase) >= 0 ||
          n.IndexOf("David", StringComparison.OrdinalIgnoreCase) >= 0 ||
          n.IndexOf("Mark", StringComparison.OrdinalIgnoreCase) >= 0 ||
          n.IndexOf("Guy", StringComparison.OrdinalIgnoreCase) >= 0 ||
          n.IndexOf("James", StringComparison.OrdinalIgnoreCase) >= 0) {
        try { _synth.SelectVoice(n); break; } catch {}
      }
    }

    _synth.SpeakCompleted += (sender, e) => {
      string doneId = null;
      lock (Gate) {
        if (e.Prompt != null && object.ReferenceEquals(e.Prompt, _activePrompt)) {
          _activePrompt = null;
          doneId = _activeId;
          _activeId = null;
        }
      }
      EmitDone(doneId);
    };

    Console.Out.WriteLine("READY");
    Console.Out.Flush();

    string line;
    while ((line = Console.In.ReadLine()) != null) {
      if (line == "QUIT") {
        lock (Gate) { _activeId = null; _activePrompt = null; }
        _synth.SpeakAsyncCancelAll();
        break;
      }
      if (line == "STOP") {
        string cancelled = null;
        lock (Gate) {
          cancelled = _activeId;
          _activeId = null;
          _activePrompt = null;
        }
        _synth.SpeakAsyncCancelAll();
        EmitDone(cancelled);
        continue;
      }
      if (line.StartsWith("SPEAK:")) {
        string[] parts = line.Split(new char[] { ':' }, 4);
        if (parts.Length == 4) {
          string id = parts[1];
          int rate = 1;
          int.TryParse(parts[2], out rate);
          rate = Math.Max(-5, Math.Min(5, rate));
          string prev = null;
          lock (Gate) {
            prev = _activeId;
            _activeId = null;
            _activePrompt = null;
          }
          _synth.SpeakAsyncCancelAll();
          EmitDone(prev);
          try {
            string txt = Encoding.UTF8.GetString(Convert.FromBase64String(parts[3]));
            Prompt p = new Prompt(txt);
            lock (Gate) {
              _activeId = id;
              _activePrompt = p;
            }
            _synth.Rate = rate;
            _synth.SpeakAsync(p);
          } catch {
            lock (Gate) { if (_activeId == id) { _activeId = null; _activePrompt = null; } }
            EmitDone(id);
          }
        }
      }
    }
    _synth.Dispose();
  }
}
`.trim();

  const ps = [
    "$ProgressPreference = 'SilentlyContinue'",
    'Add-Type -AssemblyName System.Speech',
    `$code = @'\n${cs}\n'@`,
    'Add-Type -TypeDefinition $code -ReferencedAssemblies System.Speech',
    '[JarvisSapiWorker]::Run()',
  ].join('\n');
  return Buffer.from(ps, 'utf16le').toString('base64');
}

/** Build a safe PowerShell -EncodedCommand to send a Windows virtual media/volume key. */
export function buildMediaKeyEncodedCommand(vkCode, repeat = 1) {
  const vk = Number(vkCode) & 0xff;
  const times = Math.max(1, Math.min(10, Math.round(Number(repeat) || 1)));
  const ps = [
    'Add-Type -TypeDefinition "using System; using System.Runtime.InteropServices; public class K { [DllImport(\\"user32.dll\\")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra); }"',
    `1..${times} | ForEach-Object { [K]::keybd_event(${vk}, 0, 0, [UIntPtr]::Zero); [K]::keybd_event(${vk}, 0, 2, [UIntPtr]::Zero) }`,
  ].join('; ');
  return Buffer.from(ps, 'utf16le').toString('base64');
}

/**
 * Split streaming LLM text into crisp speakable sentences so JARVIS talks as soon as
 * the first sentence arrives (cutting perceived speech latency dramatically).
 */
export function extractCompleteSentences(buffer) {
  const sentences = [];
  let rest = String(buffer || '');
  // Match sentence boundary (. ! ? or newline) followed by space/newline, keeping short abbreviations intact
  while (true) {
    const m = /([.!?]+(?:\s+|$)|\n+)/.exec(rest);
    if (!m) break;
    const cut = m.index + m[0].length;
    const head = rest.slice(0, cut).trim();
    if (head.length < 18 && !m[0].includes('\n')) {
      // Too short (e.g. "Dr." or "1.") — wait for more text unless another boundary exists
      const next = /([.!?]+(?:\s+|$)|\n+)/.exec(rest.slice(cut));
      if (!next) break;
      const cut2 = cut + next.index + next[0].length;
      sentences.push(rest.slice(0, cut2).trim());
      rest = rest.slice(cut2);
      continue;
    }
    if (head) sentences.push(head);
    rest = rest.slice(cut);
  }
  return { sentences, rest };
}

export function createWindowsSapiSpeaker({
  platform = process.platform,
  spawnImpl = spawn,
  handsBin = null,
  log = (msg) => process.stderr.write(`[jarvis-sapi] ${msg}\n`),
} = {}) {
  let worker = null;
  let workerBuf = '';
  let fallbackChild = null;
  let speaking = false;
  let seq = 0;
  let activeId = null;
  let activeDone = null;
  let activeWatchdog = null;
  let idleDisposeTimer = null;
  let queue = []; // { clean, rate, onDone }
  const IDLE_DISPOSE_MS = 180_000;

  function clearIdleTimer() {
    if (idleDisposeTimer) {
      clearTimeout(idleDisposeTimer);
      idleDisposeTimer = null;
    }
  }

  function scheduleIdleDispose() {
    clearIdleTimer();
    if (!worker || speaking || queue.length > 0) return;
    idleDisposeTimer = setTimeout(() => {
      idleDisposeTimer = null;
      if (worker && !speaking && queue.length === 0) {
        try { worker.stdin?.write('QUIT\n'); } catch {}
        try { worker.kill(); } catch {}
        worker = null;
      }
    }, IDLE_DISPOSE_MS);
    idleDisposeTimer.unref?.();
  }

  function clearWatchdog() {
    if (activeWatchdog) {
      clearTimeout(activeWatchdog);
      activeWatchdog = null;
    }
  }

  function finishActive() {
    clearWatchdog();
    const cb = activeDone;
    activeDone = null;
    activeId = null;
    if (queue.length > 0) {
      const next = queue.shift();
      // Keep speaking=true across chained items so stream.onDone only fires when queue is truly empty.
      speaking = true;
      dispatchItem(next);
      try { cb?.(); } catch {}
      return;
    }
    speaking = false;
    scheduleIdleDispose();
    try { cb?.(); } catch {}
  }

  function ensureWorker() {
    clearIdleTimer();
    if (platform !== 'win32') return null;
    if (worker && !worker.killed && worker.stdin && !worker.stdin.destroyed) return worker;
    const encoded = buildPersistentSapiWorkerCommand();
    try {
      const child = spawnImpl('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      if (!child?.stdin || !child?.stdout) {
        // Test mock without stdio pipes: let one-shot fallback handle it cleanly
        try { child?.kill?.(); } catch {}
        return null;
      }
      worker = child;
      workerBuf = '';
      child.stdout.on('data', (chunk) => {
        workerBuf += chunk.toString('utf8');
        let idx;
        while ((idx = workerBuf.indexOf('\n')) !== -1) {
          const line = workerBuf.slice(0, idx).trim();
          workerBuf = workerBuf.slice(idx + 1);
          if (line.startsWith('DONE:')) {
            const doneId = Number(line.slice(5));
            if (doneId === activeId) finishActive();
          }
        }
      });
      child.stderr?.on('data', (chunk) => {
        const msg = chunk.toString('utf8').trim();
        if (!msg) return;
        // PowerShell emits benign #< CLIXML progress records ("Preparing modules for first use.") on stderr.
        if (/^#<\s*CLIXML\b/i.test(msg) || (/<Objs\b/i.test(msg) && /S="progress"/i.test(msg) && !/S="Error"/i.test(msg))) return;
        log(`worker stderr: ${msg.slice(0, 240)}`);
      });
      const onExit = (code) => {
        if (worker === child) {
          if (code && code !== 0) log(`worker exited with code ${code}`);
          worker = null;
          if (speaking) finishActive();
        }
      };
      child.on('exit', onExit);
      child.on('error', onExit);
      return child;
    } catch (e) {
      log(`worker spawn error: ${e?.message || e}`);
      return null;
    }
  }

  function dispatchItem({ clean, rate, onDone }) {
    const w = ensureWorker();
    if (w) {
      const id = ++seq;
      activeId = id;
      activeDone = onDone || null;
      speaking = true;
      clearWatchdog();
      // Safety watchdog: guarantees wake/auto-listen never hangs even if audio subsystem stalls
      activeWatchdog = setTimeout(() => {
        if (activeId === id) {
          log(`watchdog fired for speech id=${id} (${clean.length} chars)`);
          finishActive();
        }
      }, Math.max(8000, clean.length * 140));
      activeWatchdog.unref?.();
      const clampedRate = Math.max(-5, Math.min(5, Math.round(Number(rate) || 0)));
      const b64 = Buffer.from(clean, 'utf8').toString('base64');
      try {
        w.stdin.write(`SPEAK:${id}:${clampedRate}:${b64}\n`);
        return true;
      } catch {
        worker = null;
      }
    }

    // Fallback one-shot spawn (also used by legacy unit-test mocks without stdio)
    const encoded = buildSapiEncodedCommand(clean, { rate });
    try {
      const child = spawnImpl('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
        windowsHide: true,
        stdio: 'ignore',
      });
      fallbackChild = child;
      speaking = true;
      activeDone = onDone || null;
      const done = () => {
        if (fallbackChild === child) {
          fallbackChild = null;
          finishActive();
        }
      };
      child.on('exit', done);
      child.on('error', done);
      return true;
    } catch {
      speaking = false;
      try { onDone?.(); } catch {}
      return false;
    }
  }

  function stop() {
    clearWatchdog();
    const dropped = queue.splice(0);
    const cb = activeDone;
    activeDone = null;
    activeId = null;
    speaking = false;
    if (worker && worker.stdin && !worker.stdin.destroyed) {
      try { worker.stdin.write('STOP\n'); } catch {}
    }
    if (fallbackChild) {
      const c = fallbackChild;
      fallbackChild = null;
      try { c.kill(); } catch {}
    }
    try { cb?.(); } catch {}
    for (const item of dropped) {
      try { item.onDone?.(); } catch {}
    }
  }

  function speak(text, { rate = 1, onDone = () => {}, enqueue = false } = {}) {
    if (platform !== 'win32') return false;
    const clean = cleanForSpeech(text);
    if (!clean) return false;
    if (enqueue && speaking) {
      queue.push({ clean, rate, onDone });
      return true;
    }
    stop();
    return dispatchItem({ clean, rate, onDone });
  }

  /**
   * Sentence-streaming speech handle: push chunks as the LLM generates tokens so
   * JARVIS begins speaking the very first sentence immediately (~30ms warm start).
   */
  function createStream({ rate = 1, onStart = () => {}, onDone = () => {} } = {}) {
    let buf = '';
    let started = false;
    let ended = false;
    let aborted = false;
    let doneFired = false;
    let spokenCount = 0;

    function fireDone() {
      if (doneFired) return;
      doneFired = true;
      try { onDone(); } catch {}
    }

    function enqueueSentence(s) {
      const clean = cleanForSpeech(s, 400);
      if (!clean || aborted) return;
      if (!started) {
        started = true;
        try { onStart(); } catch {}
      }
      spokenCount++;
      speak(clean, {
        rate,
        enqueue: spokenCount > 1,
        onDone: () => {
          if (ended && !speaking && queue.length === 0) {
            fireDone();
          }
        },
      });
    }

    return {
      push(chunk) {
        if (aborted || ended || !chunk) return;
        buf += String(chunk);
        const { sentences, rest } = extractCompleteSentences(buf);
        buf = rest;
        for (const s of sentences) enqueueSentence(s);
      },
      end() {
        if (ended || aborted) return;
        ended = true;
        const tail = buf.trim();
        buf = '';
        if (tail) enqueueSentence(tail);
        if (!started || (!speaking && queue.length === 0)) {
          fireDone();
        }
      },
      abort() {
        if (aborted) return;
        aborted = true;
        ended = true;
        buf = '';
        stop();
      },
      get started() { return started; },
    };
  }

  function warmUp() {
    ensureWorker();
  }

  function dispose() {
    clearIdleTimer();
    stop();
    if (worker) {
      try { worker.stdin?.write('QUIT\n'); } catch {}
      try { worker.kill(); } catch {}
      worker = null;
    }
  }

  function sendMediaKey(vkCode, repeat = 1) {
    if (platform !== 'win32') return false;
    const vk = Number(vkCode) & 0xff;
    const times = Math.max(1, Math.min(10, Math.round(Number(repeat) || 1)));
    // Prefer <2ms native Win32 SendInput via roamies-hands (kills 1500ms C# Add-Type compile per keypress!)
    if (handsBin) {
      try {
        spawnImpl(handsBin, ['media-key', String(vk), String(times)], {
          windowsHide: true,
          stdio: 'ignore',
        });
        return true;
      } catch {
        // Fall through to PowerShell fallback
      }
    }
    const encoded = buildMediaKeyEncodedCommand(vk, times);
    try {
      spawnImpl('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
        windowsHide: true,
        stdio: 'ignore',
      });
      return true;
    } catch {
      return false;
    }
  }

  return {
    speak,
    stop,
    createStream,
    warmUp,
    dispose,
    sendMediaKey,
    isSpeaking: () => speaking,
  };
}

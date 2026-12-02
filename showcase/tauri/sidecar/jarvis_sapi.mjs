// Free 100% offline Windows SAPI speech synthesis v2 (zero API keys, zero cloud cost).
// Uses a SINGLE persistent warm PowerShell SAPI worker (eliminates ~800ms cold PowerShell start &
// repeated ~80MB RAM spikes), supports sentence-by-sentence streaming, and signals exact DONE
// completion so JARVIS never opens the microphone while still speaking out loud.
import { spawn } from 'node:child_process';

/** Strip markdown/code noise and clamp length so spoken replies stay crisp and natural. */
export function cleanForSpeech(text, maxChars = 600) {
  const s = String(text ?? '')
    .replace(/```[\s\S]*?```/g, ' code block omitted. ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_`#>~|]/g, ' ')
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

/** Build the persistent warm PowerShell SAPI worker script (stays alive reading stdin commands). */
export function buildPersistentSapiWorkerCommand() {
  const ps = [
    'Add-Type -AssemblyName System.Speech',
    '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
    '$v = $s.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Name -match "George|David|Ryan|Mark|Guy|James" } | Select-Object -First 1',
    'if ($v) { $s.SelectVoice($v.VoiceInfo.Name) }',
    '[Console]::Out.WriteLine("READY")',
    '[Console]::Out.Flush()',
    'while (($line = [Console]::In.ReadLine()) -ne $null) {',
    '  if ($line -eq "QUIT") { $s.SpeakAsyncCancelAll(); break }',
    '  if ($line -eq "STOP") { $s.SpeakAsyncCancelAll(); [Console]::Out.WriteLine("STOPPED"); [Console]::Out.Flush(); continue }',
    '  if ($line.StartsWith("SPEAK:")) {',
    '    $parts = $line.Split(":", 4)',
    '    if ($parts.Length -eq 4) {',
    '      $id = $parts[1]; $r = [int]$parts[2]; $b64 = $parts[3]',
    '      $s.SpeakAsyncCancelAll()',
    '      $s.Rate = [Math]::Max(-5, [Math]::Min(5, $r))',
    '      try {',
    '        $txt = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($b64))',
    '        $s.Speak($txt)',
    '      } catch {}',
    '      [Console]::Out.WriteLine("DONE:" + $id)',
    '      [Console]::Out.Flush()',
    '    }',
    '  }',
    '}',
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

export function createWindowsSapiSpeaker({ platform = process.platform, spawnImpl = spawn } = {}) {
  let worker = null;
  let workerBuf = '';
  let fallbackChild = null;
  let speaking = false;
  let seq = 0;
  let activeId = null;
  let activeDone = null;
  let queue = []; // { text, rate, onDone }

  function finishActive() {
    const cb = activeDone;
    activeDone = null;
    activeId = null;
    speaking = false;
    if (queue.length > 0) {
      const next = queue.shift();
      dispatchItem(next);
      return;
    }
    try { cb?.(); } catch {}
  }

  function ensureWorker() {
    if (platform !== 'win32') return null;
    if (worker && !worker.killed && worker.stdin && !worker.stdin.destroyed) return worker;
    const encoded = buildPersistentSapiWorkerCommand();
    try {
      const child = spawnImpl('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore'],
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
      const onExit = () => {
        if (worker === child) {
          worker = null;
          if (speaking) finishActive();
        }
      };
      child.on('exit', onExit);
      child.on('error', onExit);
      return child;
    } catch {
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
    queue = [];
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
  }

  function speak(text, { rate = 1, onDone = () => {}, enqueue = false } = {}) {
    if (platform !== 'win32') return false;
    const clean = cleanForSpeech(text);
    if (!clean) return false;
    if (enqueue && speaking) {
      // Chain completion callback to the tail of the stream
      const prevCb = activeDone;
      activeDone = null;
      queue.push({ clean, rate, onDone: () => { try { prevCb?.(); } catch {} try { onDone?.(); } catch {} } });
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
    stop();
    if (worker) {
      try { worker.stdin?.write('QUIT\n'); } catch {}
      try { worker.kill(); } catch {}
      worker = null;
    }
  }

  function sendMediaKey(vkCode, repeat = 1) {
    if (platform !== 'win32') return false;
    const encoded = buildMediaKeyEncodedCommand(vkCode, repeat);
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

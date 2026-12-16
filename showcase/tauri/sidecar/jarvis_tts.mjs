// Pradip JARVIS v3 — Tier-1 Streaming Microsoft Edge Neural TTS (en-GB-RyanNeural, $0, 0 MB download)
// over zero-dependency RFC 6455 TLS WebSocket -> streams crisp MP3 audio chunks straight through
// voice-out.js WebAudio (full lip-sync, volume slider, <40ms fade-stop on Esc/barge-in),
// with automatic <1.2s TTFA failover to the deadlock-free offline Windows SAPI worker.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import tls from 'node:tls';
import { cleanForSpeech, extractCompleteSentences } from './jarvis_sapi.mjs';

const EDGE_HOST = 'speech.platform.bing.com';
const EDGE_PORT = 443;
const TRUSTED_CLIENT_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
export const DEFAULT_CHROMIUM_VERSION = '130.0.2849.68';
export function resolveChromiumVersion(override = null) {
  const candidate = String(override || process.env.JARVIS_EDGE_TTS_VERSION || '').trim();
  return /^\d+\.\d+\.\d+\.\d+$/.test(candidate) ? candidate : DEFAULT_CHROMIUM_VERSION;
}
const WIN_EPOCH_SEC = 11644473600;
export const DEFAULT_EDGE_VOICE = 'en-GB-RyanNeural';
const OUTPUT_FORMAT = 'audio-24khz-48kbitrate-mono-mp3';

/** Compute Microsoft Edge TTS Sec-MS-GEC token (SHA-256 of 5-min-quantized Windows FileTime ticks + token). */
export function computeSecMsGec(nowMs = Date.now()) {
  let secs = Math.floor(nowMs / 1000) + WIN_EPOCH_SEC;
  secs -= secs % 300;
  const ticks = BigInt(secs) * 10_000_000n;
  return crypto.createHash('sha256').update(`${ticks}${TRUSTED_CLIENT_TOKEN}`, 'ascii').digest('hex').toUpperCase();
}

/** Escape XML entities safely for SSML synthesis. */
export function escapeSsml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Build SSML payload with British JARVIS neural voice & configurable rate/pitch. */
export function buildEdgeSsml(text, { voice = DEFAULT_EDGE_VOICE, rate = '+6%', pitch = '-2Hz' } = {}) {
  const safeVoice = /^[a-zA-Z0-9-]+$/.test(String(voice || '')) ? voice : DEFAULT_EDGE_VOICE;
  const safeRate = /^[+-]?\d{1,3}%$/.test(String(rate || '')) ? rate : '+6%';
  const safePitch = /^[+-]?\d{1,3}(?:Hz|%)$/.test(String(pitch || '')) ? pitch : '-2Hz';
  const clean = escapeSsml(cleanForSpeech(text, 600));
  return [
    `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-GB'>`,
    `<voice name='${safeVoice}'>`,
    `<prosody pitch='${safePitch}' rate='${safeRate}' volume='+0%'>${clean}</prosody>`,
    `</voice></speak>`,
  ].join('');
}

/** Encode a client-to-server masked RFC 6455 WebSocket frame (opcode 1 = text, 8 = close, 10 = pong). */
export function encodeWsFrame(payload, opcode = 0x1) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8');
  const len = data.length;
  const mask = crypto.randomBytes(4);
  let headerLen = 2 + 4;
  if (len >= 126 && len < 65536) headerLen += 2;
  else if (len >= 65536) headerLen += 8;

  const frame = Buffer.allocUnsafe(headerLen + len);
  frame[0] = 0x80 | (opcode & 0x0f);
  let offset = 2;
  if (len < 126) {
    frame[1] = 0x80 | len;
  } else if (len < 65536) {
    frame[1] = 0x80 | 126;
    frame.writeUInt16BE(len, 2);
    offset = 4;
  } else {
    frame[1] = 0x80 | 127;
    frame.writeBigUInt64BE(BigInt(len), 2);
    offset = 10;
  }
  mask.copy(frame, offset);
  offset += 4;
  for (let i = 0; i < len; i++) {
    frame[offset + i] = data[i] ^ mask[i & 3];
  }
  return frame;
}

/** Parse one Edge TTS binary WebSocket message into { headers, audio }. */
export function parseEdgeBinaryMessage(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 2) return { headers: '', audio: Buffer.alloc(0) };
  const headerLen = buf.readUInt16BE(0);
  const start = 2 + headerLen;
  if (start > buf.length) return { headers: '', audio: Buffer.alloc(0) };
  return {
    headers: buf.subarray(2, start).toString('utf8'),
    audio: buf.subarray(start),
  };
}

/**
 * Synthesize one sentence via Microsoft Edge Neural TTS into a Buffer of MP3 bytes.
 * Enforces a hard TTFA timeout (default 1,200 ms) and total timeout (default 8,000 ms).
 */
export function synthesizeEdgeSentence(text, {
  voice = DEFAULT_EDGE_VOICE,
  rate = '+6%',
  pitch = '-2Hz',
  ttfaTimeoutMs = 1200,
  totalTimeoutMs = 8000,
  chromiumVersion = null,
  signal = null,
  connectImpl = tls.connect,
} = {}) {
  const clean = cleanForSpeech(text, 500);
  if (!clean) return Promise.resolve(Buffer.alloc(0));

  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('aborted'));
    const connId = crypto.randomBytes(16).toString('hex');
    const reqId = crypto.randomBytes(16).toString('hex');
    const secKey = crypto.randomBytes(16).toString('base64');
    const gec = computeSecMsGec();
    const ver = resolveChromiumVersion(chromiumVersion);
    const major = ver.split('.')[0] || '130';
    const wsPath = `/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}&Sec-MS-GEC=${gec}&Sec-MS-GEC-Version=1-${ver}&ConnectionId=${connId}`;

    let settled = false;
    let upgraded = false;
    let gotFirstAudio = false;
    let rxBuf = Buffer.alloc(0);
    const audioChunks = [];
    let fragOpcode = 0;
    let fragParts = [];

    const sock = connectImpl({
      host: EDGE_HOST,
      port: EDGE_PORT,
      servername: EDGE_HOST,
    });

    const cleanup = () => {
      clearTimeout(ttfaTimer);
      clearTimeout(totalTimer);
      signal?.removeEventListener?.('abort', onAbort);
      try { sock.destroy(); } catch {}
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    const finish = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(Buffer.concat(audioChunks));
    };

    const onAbort = () => fail(new Error('aborted'));
    signal?.addEventListener?.('abort', onAbort, { once: true });

    const ttfaTimer = setTimeout(() => {
      if (!gotFirstAudio) fail(new Error(`edge_tts_ttfa_timeout_${ttfaTimeoutMs}ms`));
    }, ttfaTimeoutMs);
    ttfaTimer.unref?.();

    const totalTimer = setTimeout(() => {
      fail(new Error(`edge_tts_total_timeout_${totalTimeoutMs}ms`));
    }, totalTimeoutMs);
    totalTimer.unref?.();

    const sendSpeechRequest = () => {
      const ts = new Date().toUTCString();
      const cfgMsg = [
        `X-Timestamp:${ts}`,
        'Content-Type:application/json; charset=utf-8',
        'Path:speech.config',
        '',
        JSON.stringify({
          context: {
            synthesis: {
              audio: {
                metadataoptions: { sentenceBoundaryEnabled: 'false', wordBoundaryEnabled: 'false' },
                outputFormat: OUTPUT_FORMAT,
              },
            },
          },
        }),
      ].join('\r\n');
      const ssml = buildEdgeSsml(clean, { voice, rate, pitch });
      const ssmlMsg = [
        `X-RequestId:${reqId}`,
        'Content-Type:application/ssml+xml',
        `X-Timestamp:${ts}Z`,
        'Path:ssml',
        '',
        ssml,
      ].join('\r\n');
      sock.write(encodeWsFrame(cfgMsg, 0x1));
      sock.write(encodeWsFrame(ssmlMsg, 0x1));
    };

    const handleWsMessage = (opcode, payload) => {
      if (opcode === 0x8) {
        // Server close
        if (audioChunks.length > 0) finish();
        else fail(new Error('edge_tts_closed_empty'));
        return;
      }
      if (opcode === 0x9) {
        try { sock.write(encodeWsFrame(payload, 0xa)); } catch {}
        return;
      }
      if (opcode === 0x1) {
        const txt = payload.toString('utf8');
        if (txt.includes('Path:turn.end')) {
          finish();
        }
        return;
      }
      if (opcode === 0x2) {
        const { headers, audio } = parseEdgeBinaryMessage(payload);
        if (headers.includes('Path:audio') && audio.length > 0) {
          if (!gotFirstAudio) {
            gotFirstAudio = true;
            clearTimeout(ttfaTimer);
          }
          audioChunks.push(audio);
        }
      }
    };

    const drainFrames = () => {
      while (rxBuf.length >= 2) {
        const b0 = rxBuf[0];
        const b1 = rxBuf[1];
        const fin = (b0 & 0x80) !== 0;
        const opcode = b0 & 0x0f;
        const masked = (b1 & 0x80) !== 0;
        let len = b1 & 0x7f;
        let off = 2;
        if (len === 126) {
          if (rxBuf.length < 4) return;
          len = rxBuf.readUInt16BE(2);
          off = 4;
        } else if (len === 127) {
          if (rxBuf.length < 10) return;
          len = Number(rxBuf.readBigUInt64BE(2));
          off = 10;
        }
        const maskLen = masked ? 4 : 0;
        if (rxBuf.length < off + maskLen + len) return;
        let payload = rxBuf.subarray(off + maskLen, off + maskLen + len);
        if (masked) {
          const mask = rxBuf.subarray(off, off + 4);
          const unmasked = Buffer.allocUnsafe(len);
          for (let i = 0; i < len; i++) unmasked[i] = payload[i] ^ mask[i & 3];
          payload = unmasked;
        } else {
          payload = Buffer.from(payload);
        }
        rxBuf = rxBuf.subarray(off + maskLen + len);

        if (opcode >= 0x8) {
          handleWsMessage(opcode, payload);
          continue;
        }
        if (opcode !== 0) {
          fragOpcode = opcode;
          fragParts = [payload];
        } else {
          fragParts.push(payload);
        }
        if (fin && fragOpcode) {
          const full = fragParts.length === 1 ? fragParts[0] : Buffer.concat(fragParts);
          const op = fragOpcode;
          fragOpcode = 0;
          fragParts = [];
          handleWsMessage(op, full);
        }
      }
    };

    sock.on('secureConnect', () => {
      const req = [
        `GET ${wsPath} HTTP/1.1`,
        `Host: ${EDGE_HOST}`,
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Key: ${secKey}`,
        'Sec-WebSocket-Version: 13',
        'Pragma: no-cache',
        'Cache-Control: no-cache',
        'Origin: chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
        `User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36 Edg/${major}.0.0.0`,
        '',
        '',
      ].join('\r\n');
      sock.write(req);
    });

    sock.on('data', (chunk) => {
      rxBuf = rxBuf.length ? Buffer.concat([rxBuf, chunk]) : chunk;
      if (!upgraded) {
        const end = rxBuf.indexOf('\r\n\r\n');
        if (end === -1) return;
        const head = rxBuf.subarray(0, end).toString('utf8');
        if (!/^HTTP\/1\.[01]\s+101\b/i.test(head)) {
          return fail(new Error(`edge_tts_http_${head.split('\r\n')[0] || 'failed'}`));
        }
        upgraded = true;
        rxBuf = rxBuf.subarray(end + 4);
        sendSpeechRequest();
      }
      drainFrames();
    });

    sock.on('error', fail);
    sock.on('close', () => {
      if (!settled) {
        if (audioChunks.length > 0) finish();
        else fail(new Error('edge_tts_socket_closed'));
      }
    });
  });
}

/**
 * Unified JARVIS Voice Speaker:
 * - Primary: Streaming Microsoft Edge Neural TTS (en-GB-RyanNeural, $0, ~150ms TTFA) via voice-out.js
 * - Automatic Failover: Instant handoff to deadlock-free Windows SAPI worker if Edge is offline/slow (>1.2s TTFA)
 * - Supports full sentence-by-sentence streaming, instant stop(), and 2-to-10-minute adaptive circuit breaker.
 */
export function createJarvisTts({
  ui = () => {},
  sapi = null,
  voice = DEFAULT_EDGE_VOICE,
  rate = '+6%',
  pitch = '-2Hz',
  ttfaTimeoutMs = 1200,
  chromiumVersion = () => null,
  enabled = () => true,
  cacheDir = null,
  onBreakerChange = () => {},
  synthesizeImpl = synthesizeEdgeSentence,
  log = (msg) => process.stderr.write(`[jarvis-tts] ${msg}\n`),
} = {}) {
  let seq = 0;
  let activeId = null;
  let webAudioPlayingId = null;
  let activeAbort = null;
  let speaking = false;
  let edgeDownUntil = 0;
  let breakerReason = null;
  let consecutiveFailures = 0;
  let lastEngine = 'edge';
  // Two-tier 0-ms phrase cache: RAM Hot LRU (48 entries, ~1.2 MB) + optional Disk cache (250 files / 8 MB, <=180 chars).
  // Checked BEFORE isEdgeAvailable() so cached replies play in crisp en-GB-RyanNeural at 0 ms even offline!
  const preloadCache = new Map(); // cacheKey -> { mp3, at }
  const preloadInFlight = new Map(); // cacheKey -> Promise<Buffer|null>
  const PRELOAD_TTL_MS = 10 * 60_000;
  const PRELOAD_MAX = 48;
  const DISK_PHRASE_MAX_CHARS = 180;
  const DISK_CACHE_MAX_FILES = 250;
  const DISK_CACHE_MAX_BYTES = 8 * 1024 * 1024;
  let diskDirReady = false;
  let diskPruneCounter = 0;

  function cacheKeyFor(sentence) {
    const norm = String(sentence || '').toLowerCase().replace(/\s+/g, ' ').trim();
    return crypto.createHash('sha256').update(`${voice}|${rate}|${pitch}|${norm}`, 'utf8').digest('hex').slice(0, 24);
  }

  function ensureDiskDir() {
    if (!cacheDir || diskDirReady) return !!cacheDir;
    try {
      fs.mkdirSync(cacheDir, { recursive: true });
      diskDirReady = true;
      return true;
    } catch {
      return false;
    }
  }

  function pruneDiskCacheIfNeeded() {
    if (!cacheDir || !diskDirReady) return;
    if (++diskPruneCounter % 15 !== 0) return;
    try {
      const entries = fs.readdirSync(cacheDir)
        .filter((f) => f.endsWith('.mp3'))
        .map((f) => {
          const full = path.join(cacheDir, f);
          const st = fs.statSync(full);
          return { full, size: st.size, mtimeMs: st.mtimeMs };
        })
        .sort((a, b) => b.mtimeMs - a.mtimeMs);
      let totalBytes = entries.reduce((a, e) => a + e.size, 0);
      while (entries.length > DISK_CACHE_MAX_FILES || totalBytes > DISK_CACHE_MAX_BYTES) {
        const victim = entries.pop();
        if (!victim) break;
        totalBytes -= victim.size;
        try { fs.unlinkSync(victim.full); } catch {}
      }
    } catch {}
  }

  function currentChromiumVersion() {
    const raw = typeof chromiumVersion === 'function' ? chromiumVersion() : chromiumVersion;
    return resolveChromiumVersion(raw);
  }

  function cacheGet(sentence) {
    const key = cacheKeyFor(sentence);
    const entry = preloadCache.get(key);
    if (entry) {
      if (Date.now() - entry.at <= PRELOAD_TTL_MS) {
        // Refresh LRU position
        preloadCache.delete(key);
        preloadCache.set(key, { mp3: entry.mp3, at: Date.now() });
        return entry.mp3;
      }
      preloadCache.delete(key);
    }
    if (cacheDir && sentence.length <= DISK_PHRASE_MAX_CHARS && ensureDiskDir()) {
      try {
        const file = path.join(cacheDir, `${key}.mp3`);
        if (fs.existsSync(file)) {
          const mp3 = fs.readFileSync(file);
          if (mp3.length >= 32) {
            preloadCache.set(key, { mp3, at: Date.now() });
            if (preloadCache.size > PRELOAD_MAX) preloadCache.delete(preloadCache.keys().next().value);
            return mp3;
          }
        }
      } catch {}
    }
    return null;
  }

  function cacheSet(sentence, mp3) {
    if (!sentence || !mp3 || mp3.length < 32) return;
    const key = cacheKeyFor(sentence);
    preloadCache.delete(key);
    preloadCache.set(key, { mp3, at: Date.now() });
    if (preloadCache.size > PRELOAD_MAX) {
      preloadCache.delete(preloadCache.keys().next().value);
    }
    if (cacheDir && sentence.length <= DISK_PHRASE_MAX_CHARS && ensureDiskDir()) {
      try {
        const file = path.join(cacheDir, `${key}.mp3`);
        if (!fs.existsSync(file)) {
          fs.writeFileSync(file, mp3);
          pruneDiskCacheIfNeeded();
        }
      } catch {}
    }
  }

  function isEdgeAvailable() {
    return enabled() && Date.now() >= edgeDownUntil;
  }

  function tripBreaker(reason) {
    consecutiveFailures++;
    const msg = String(reason || 'unavailable');
    const authOrVersionRejected = /\b40[13]\b|forbidden|unauthorized/i.test(msg);
    // Pin offline SAPI for 10 minutes on HTTP 403/401 or repeated failures so zero utterances pay a 1.2s retry penalty!
    const backoffMs = authOrVersionRejected || consecutiveFailures >= 2 ? 600_000 : 120_000;
    edgeDownUntil = Date.now() + backoffMs;
    breakerReason = msg.slice(0, 120);
    log(`Edge Neural TTS unavailable (${breakerReason}) — pinned to offline Windows SAPI for ${Math.round(backoffMs / 1000)}s`);
    try { onBreakerChange(status()); } catch {}
  }

  function status() {
    const now = Date.now();
    const circuitOpen = now < edgeDownUntil;
    return {
      engine: circuitOpen || !enabled() ? 'sapi' : lastEngine,
      circuitOpen,
      breakerUntil: circuitOpen ? edgeDownUntil : 0,
      breakerReason: circuitOpen ? breakerReason : null,
      consecutiveFailures,
      chromiumVersion: currentChromiumVersion(),
      cachedPhrases: preloadCache.size,
    };
  }

  /** Pre-synthesize a short beat sentence into memory/disk so draw_beat or fast replies speak with 0 ms latency. */
  async function preload(text) {
    const clean = cleanForSpeech(text, 420);
    if (!clean) return false;
    if (cacheGet(clean)) return true;
    if (!isEdgeAvailable()) return false;
    const key = cacheKeyFor(clean);
    if (preloadInFlight.has(key)) {
      const buf = await preloadInFlight.get(key);
      return !!buf;
    }
    const p = synthesizeImpl(clean, { voice, rate, pitch, ttfaTimeoutMs, chromiumVersion: currentChromiumVersion() })
      .then((mp3) => {
        if (mp3 && mp3.length >= 32) {
          cacheSet(clean, mp3);
          return mp3;
        }
        return null;
      })
      .catch(() => null)
      .finally(() => { preloadInFlight.delete(key); });
    preloadInFlight.set(key, p);
    const buf = await p;
    return !!buf;
  }

  function markWebAudioEnded(id) {
    if (!id || webAudioPlayingId === id) {
      webAudioPlayingId = null;
      if (!activeId) speaking = false;
      return true;
    }
    return false;
  }

  function stop() {
    if (activeAbort) {
      try { activeAbort.abort(); } catch {}
      activeAbort = null;
    }
    if (activeId || webAudioPlayingId) {
      ui({ kind: 'voice', stop: true });
      activeId = null;
      webAudioPlayingId = null;
    }
    speaking = false;
    try { sapi?.stop?.(); } catch {}
  }

  function speak(text, { onDone = () => {}, onStart = () => {} } = {}) {
    const clean = cleanForSpeech(text);
    if (!clean) {
      try { onDone({ id: null, usedWebAudio: false, chars: 0 }); } catch {}
      return false;
    }
    const stream = createStream({ onStart, onDone });
    stream.push(clean);
    stream.end();
    return true;
  }

  function createStream({ onStart = () => {}, onDone = () => {} } = {}) {
    stop();
    const id = `edge-${++seq}`;
    activeId = id;
    const ac = new AbortController();
    activeAbort = ac;

    let buf = '';
    let started = false;
    let ended = false;
    let aborted = false;
    let doneFired = false;
    let fellBackToSapi = false;
    let sapiStream = null;
    let sentChars = 0;
    const pending = [];
    let draining = false;

    const fireStart = () => {
      if (started) return;
      started = true;
      speaking = true;
      try { onStart({ id }); } catch {}
    };

    const fireDone = () => {
      if (doneFired) return;
      doneFired = true;
      const usedWebAudio = started && !fellBackToSapi;
      if (activeId === id) {
        activeId = null;
        activeAbort = null;
        if (usedWebAudio) {
          // Keep webAudioPlayingId active so stop() still halts WebAudio playback mid-sentence until speech_ended arrives!
          webAudioPlayingId = id;
        } else {
          speaking = false;
        }
      }
      try { onDone({ id, usedWebAudio, chars: sentChars }); } catch {}
    };

    const switchToSapi = (firstSentence, remainingQueue) => {
      fellBackToSapi = true;
      lastEngine = 'sapi';
      if (!sapi) {
        fireDone();
        return;
      }
      sapiStream = sapi.createStream({
        onStart: fireStart,
        onDone: fireDone,
      });
      if (firstSentence) sapiStream.push(`${firstSentence} `);
      for (const s of remainingQueue) sapiStream.push(`${s} `);
      if (ended) sapiStream.end();
    };

    const drain = async () => {
      if (draining || aborted || fellBackToSapi) return;
      draining = true;
      try {
        while (pending.length > 0 && !aborted && !fellBackToSapi) {
          const sentence = pending.shift();
          // Check 0-ms RAM/Disk phrase cache BEFORE network/circuit-breaker so cached phrases play even offline!
          const key = cacheKeyFor(sentence);
          let mp3 = enabled() ? cacheGet(sentence) : null;
          let fromCache = !!mp3;
          if (!mp3 && !isEdgeAvailable()) {
            const rest = pending.splice(0);
            switchToSapi(sentence, rest);
            return;
          }
          try {
            if (!mp3 && preloadInFlight.has(key)) {
              mp3 = await preloadInFlight.get(key);
              fromCache = !!mp3;
            }
            if (!mp3) {
              mp3 = await synthesizeImpl(sentence, {
                voice,
                rate,
                pitch,
                ttfaTimeoutMs,
                chromiumVersion: currentChromiumVersion(),
                signal: ac.signal,
              });
              if (mp3 && mp3.length >= 32 && sentence.length <= DISK_PHRASE_MAX_CHARS) {
                cacheSet(sentence, mp3);
              }
            }
            if (aborted || activeId !== id) return;
            if (!mp3 || mp3.length < 32) {
              throw new Error('edge_tts_empty_audio');
            }
            if (!fromCache) {
              consecutiveFailures = 0;
              breakerReason = null;
            }
            lastEngine = fromCache ? 'edge-cache' : 'edge';
            webAudioPlayingId = id;
            fireStart();
            sentChars += sentence.length;
            ui({
              kind: 'voice',
              id,
              audio: mp3.toString('base64'),
              mime: 'audio/mpeg',
            });
          } catch (err) {
            if (aborted || activeId !== id) return;
            tripBreaker(err?.message || String(err));
            const rest = pending.splice(0);
            switchToSapi(sentence, rest);
            return;
          }
        }
        if (ended && !aborted && !fellBackToSapi && pending.length === 0) {
          if (started) {
            ui({ kind: 'voice', id, end: true, chars: sentChars });
          }
          fireDone();
        }
      } finally {
        draining = false;
        if (!aborted && !fellBackToSapi && pending.length > 0) drain();
      }
    };

    const enqueue = (sentence) => {
      const clean = cleanForSpeech(sentence, 420);
      if (!clean || aborted) return;
      if (fellBackToSapi) {
        sapiStream?.push(`${clean} `);
        return;
      }
      pending.push(clean);
      drain();
    };

    return {
      id,
      push(chunk) {
        if (aborted || ended || !chunk) return;
        buf += String(chunk);
        const { sentences, rest } = extractCompleteSentences(buf);
        buf = rest;
        for (const s of sentences) enqueue(s);
      },
      end() {
        if (ended || aborted) return;
        ended = true;
        const tail = buf.trim();
        buf = '';
        if (tail) enqueue(tail);
        if (fellBackToSapi) {
          sapiStream?.end();
        } else if (!draining && pending.length === 0) {
          if (started) ui({ kind: 'voice', id, end: true, chars: sentChars });
          fireDone();
        }
      },
      abort() {
        if (aborted) return;
        aborted = true;
        ended = true;
        buf = '';
        pending.length = 0;
        if (fellBackToSapi) sapiStream?.abort();
        if (activeId === id || webAudioPlayingId === id) stop();
      },
      get started() { return started; },
      get usedWebAudio() { return started && !fellBackToSapi; },
      get chars() { return sentChars; },
    };
  }

  return {
    speak,
    stop,
    preload,
    createStream,
    markWebAudioEnded,
    activeWebAudioId: () => webAudioPlayingId,
    isSpeaking: () => speaking || !!webAudioPlayingId || !!sapi?.isSpeaking?.(),
    lastEngine: () => lastEngine,
    status,
    resetBreaker: () => {
      edgeDownUntil = 0;
      breakerReason = null;
      consecutiveFailures = 0;
      try { onBreakerChange(status()); } catch {}
    },
    setProsody: ({ rate: nextRate, pitch: nextPitch } = {}) => {
      if (typeof nextRate === 'string' && /^[+-]?\d{1,3}%$/.test(nextRate)) rate = nextRate;
      if (typeof nextPitch === 'string' && /^[+-]?\d{1,3}(?:Hz|%)$/.test(nextPitch)) pitch = nextPitch;
      preloadCache.clear();
      return { voice, rate, pitch };
    },
    clearCache: () => {
      preloadCache.clear();
      if (!cacheDir) return { cleared: 0 };
      let removed = 0;
      try {
        for (const f of fs.readdirSync(cacheDir)) {
          if (f.endsWith('.mp3')) { fs.unlinkSync(path.join(cacheDir, f)); removed++; }
        }
      } catch {}
      return { cleared: removed };
    },
    getProsody: () => ({ voice, rate, pitch }),
  };
}

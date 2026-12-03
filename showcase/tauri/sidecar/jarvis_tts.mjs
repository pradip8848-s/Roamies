// Pradip JARVIS v3 — Tier-1 Streaming Microsoft Edge Neural TTS (en-GB-RyanNeural, $0, 0 MB download)
// over zero-dependency RFC 6455 TLS WebSocket -> streams crisp MP3 audio chunks straight through
// voice-out.js WebAudio (full lip-sync, volume slider, <40ms fade-stop on Esc/barge-in),
// with automatic <1.2s TTFA failover to the deadlock-free offline Windows SAPI worker.
import crypto from 'node:crypto';
import tls from 'node:tls';
import { cleanForSpeech, extractCompleteSentences } from './jarvis_sapi.mjs';

const EDGE_HOST = 'speech.platform.bing.com';
const EDGE_PORT = 443;
const TRUSTED_CLIENT_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const CHROMIUM_FULL_VERSION = '130.0.2849.68';
const SEC_MS_GEC_VERSION = `1-${CHROMIUM_FULL_VERSION}`;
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
    const wsPath = `/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=${TRUSTED_CLIENT_TOKEN}&Sec-MS-GEC=${gec}&Sec-MS-GEC-Version=${SEC_MS_GEC_VERSION}&ConnectionId=${connId}`;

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
        `User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0`,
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
 * - Supports full sentence-by-sentence streaming, instant stop(), and 2-minute circuit breaker.
 */
export function createJarvisTts({
  ui = () => {},
  sapi = null,
  voice = DEFAULT_EDGE_VOICE,
  rate = '+6%',
  pitch = '-2Hz',
  ttfaTimeoutMs = 1200,
  enabled = () => true,
  synthesizeImpl = synthesizeEdgeSentence,
  log = (msg) => process.stderr.write(`[jarvis-tts] ${msg}\n`),
} = {}) {
  let seq = 0;
  let activeId = null;
  let activeAbort = null;
  let speaking = false;
  let edgeDownUntil = 0;
  let lastEngine = 'edge';

  function isEdgeAvailable() {
    return enabled() && Date.now() >= edgeDownUntil;
  }

  function tripBreaker(reason) {
    edgeDownUntil = Date.now() + 120_000;
    log(`Edge Neural TTS unavailable (${reason}) — failing over to local Windows SAPI for 120s`);
  }

  function stop() {
    if (activeAbort) {
      try { activeAbort.abort(); } catch {}
      activeAbort = null;
    }
    if (activeId) {
      ui({ kind: 'voice', stop: true });
      activeId = null;
    }
    speaking = false;
    try { sapi?.stop?.(); } catch {}
  }

  function speak(text, { onDone = () => {}, onStart = () => {} } = {}) {
    const clean = cleanForSpeech(text);
    if (!clean) {
      try { onDone(); } catch {}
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
      try { onStart(); } catch {}
    };

    const fireDone = () => {
      if (doneFired) return;
      doneFired = true;
      if (activeId === id) {
        activeId = null;
        activeAbort = null;
        speaking = false;
      }
      try { onDone(); } catch {}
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
          if (!isEdgeAvailable()) {
            const rest = pending.splice(0);
            switchToSapi(sentence, rest);
            return;
          }
          try {
            const mp3 = await synthesizeImpl(sentence, {
              voice,
              rate,
              pitch,
              ttfaTimeoutMs,
              signal: ac.signal,
            });
            if (aborted || activeId !== id) return;
            if (!mp3 || mp3.length < 32) {
              throw new Error('edge_tts_empty_audio');
            }
            lastEngine = 'edge';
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
          // Let caller wait for voiceOut.finished(id) when started via WebAudio, or resolve immediately if empty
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
        if (activeId === id) stop();
      },
      get started() { return started; },
      get usedWebAudio() { return started && !fellBackToSapi; },
    };
  }

  return {
    speak,
    stop,
    createStream,
    isSpeaking: () => speaking || !!sapi?.isSpeaking?.(),
    lastEngine: () => lastEngine,
    resetBreaker: () => { edgeDownUntil = 0; },
  };
}

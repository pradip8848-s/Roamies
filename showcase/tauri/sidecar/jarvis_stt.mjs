// Pradip JARVIS v3 — Multi-Provider Cloud Speech-to-Text (Groq Whisper Large v3 Turbo, OpenAI gpt-4o-transcribe, Deepgram Nova-3)
// with domain vocabulary hints, WAV silence pre-gating, Whisper hallucination filtering (verbose_json),
// bare wake-phrase stripping, and seamless offline Parakeet fallback.
// Zero external npm dependencies (uses Node 22/24 native fetch, FormData, Blob).
import fs from 'node:fs/promises';

export const STT_PROVIDERS = {
  groq: {
    id: 'groq',
    name: 'Groq Whisper Large v3 Turbo',
    secret: 'jarvis-stt-groq',
    model: 'whisper-large-v3-turbo',
    endpoint: 'https://api.groq.com/openai/v1/audio/transcriptions',
    site: 'https://console.groq.com/keys',
  },
  openai: {
    id: 'openai',
    name: 'OpenAI GPT-4o Transcribe',
    secret: 'jarvis-stt-openai',
    model: 'gpt-4o-transcribe',
    endpoint: 'https://api.openai.com/v1/audio/transcriptions',
    site: 'https://platform.openai.com/api-keys',
  },
  deepgram: {
    id: 'deepgram',
    name: 'Deepgram Nova-3',
    secret: 'jarvis-stt-deepgram',
    model: 'nova-3',
    endpoint: 'https://api.deepgram.com/v1/listen',
    site: 'https://console.deepgram.com/',
  },
  local: {
    id: 'local',
    name: 'Local Parakeet (Offline)',
    secret: null,
    model: 'parakeet-tdt-0.6b-v3',
    endpoint: null,
    site: null,
  },
};

export const DEFAULT_STT_VOCAB_PROMPT = [
  'Jarvis, Hey Jarvis, Pradip, Sydney, Australia, AUD, KOI, Moodle,',
  'ICT201, ICT274, ICT301, ICT303, AI Governance Australia,',
  'Microsoft Edge, Gmail, Outlook, Google Drive, GitHub, VS Code,',
  'Workplace HUD, WhatsApp, Instagram, Telegram, Parramatta, end of lease cleaning.',
].join(' ');

// Classic Whisper silence/noise hallucinations when fed low-energy room noise.
const PHANTOM_HALLUCINATIONS = new Set([
  'thank you',
  'thank you.',
  'thank you for watching',
  'thank you for watching.',
  'thanks for watching',
  'thanks for watching.',
  'subtitles by',
  'subscribe',
  'you',
  'you.',
  'bye',
  'bye.',
  'mbc',
  '...',
  '.',
]);

/** Compute RMS energy (0..1) of a 16-bit PCM WAV buffer (after 44-byte RIFF header). Returns null for non-RIFF buffers. */
export function wavPcmRms(wavBuffer) {
  if (!Buffer.isBuffer(wavBuffer) || wavBuffer.length < 48) return null;
  if (wavBuffer.toString('ascii', 0, 4) !== 'RIFF') return null;
  let sumSq = 0;
  let count = 0;
  for (let i = 44; i + 1 < wavBuffer.length; i += 2) {
    const s = wavBuffer.readInt16LE(i) / 32768;
    sumSq += s * s;
    count++;
  }
  return count > 0 ? Math.sqrt(sumSq / count) : 0;
}

/** Detect Whisper hallucinations using verbose_json segment metrics and known phantom phrases. */
export function isWhisperHallucination(text, data = null) {
  const clean = String(text ?? '').trim();
  if (!clean) return true;
  const norm = clean.toLowerCase().replace(/\s+/g, ' ');
  if (Array.isArray(data?.segments) && data.segments.length > 0) {
    const allLowConf = data.segments.every((seg) => {
      const nsp = Number(seg?.no_speech_prob ?? 0);
      const alp = Number(seg?.avg_logprob ?? 0);
      return nsp > 0.72 || alp < -1.1;
    });
    if (allLowConf) return true;
    const avgNoSpeech = data.segments.reduce((a, s) => a + Number(s?.no_speech_prob ?? 0), 0) / data.segments.length;
    if (avgNoSpeech > 0.55 && PHANTOM_HALLUCINATIONS.has(norm)) return true;
  }
  if (/^(?:subtitles\s+by|captioned\s+by|amara\.org\b)/i.test(norm) && clean.length <= 64) {
    return true;
  }
  if (PHANTOM_HALLUCINATIONS.has(norm) && clean.length <= 24) {
    // Only reject bare "Thank you." / "Subtitles by" if no segments proved confident speech
    if (!Array.isArray(data?.segments) || data.segments.length === 0) return true;
  }
  return false;
}

/**
 * Strip accidental leading wake-word ("Hey Jarvis, ...") — AND bare wake-word ("Hey Jarvis") —
 * from a cloud transcript when a take began via the wake phrase.
 */
export function stripLeadingWake(text, wakeWord = 'jarvis') {
  const s = String(text ?? '').trim();
  if (!s) return '';
  const w = String(wakeWord || 'jarvis').toLowerCase().replace(/[^a-z]/g, '') || 'jarvis';
  const aliases = w === 'jarvis'
    ? '(?:jarvis|jervis|jarviss|jarvas|jarviz|charvis|travis|jaris)'
    : w;
  const re = new RegExp(`^(?:(?:hey|hi|hay|heya|hiya|ok|okay)[,.:!?\\s]+)?${aliases}(?:['’]s)?(?:[,.:!?\\s]+|$)`, 'i');
  return s.replace(re, '').trim();
}

const STT_FALLBACK_ORDER = ['groq', 'deepgram', 'openai'];
const NON_CASCADING_REASONS = new Set(['silence_audio', 'empty_audio', 'hallucination_filtered', 'local_mode']);

export function createCloudStt({
  getProvider = () => 'groq',
  getKey = async () => null,
  getPrompt = () => DEFAULT_STT_VOCAB_PROMPT,
  fetchImpl = fetch,
  timeoutMs = 7000,
  cooldownMs = 60_000,
} = {}) {
  const providerCooldown = new Map(); // providerId -> untilMs

  function isCooled(providerId, now = Date.now()) {
    const until = providerCooldown.get(providerId) || 0;
    if (until && now >= until) {
      providerCooldown.delete(providerId);
      return false;
    }
    return until > now;
  }

  function markCooldown(providerId, reason) {
    if (!providerId) return;
    if (/^http_(?:401|403|429|5\d\d)$/.test(String(reason || '')) || reason === 'network_error') {
      providerCooldown.set(providerId, Date.now() + cooldownMs);
    }
  }

  async function transcribeBuffer(wavBuffer, { provider: forcedProvider = null, language = 'en', woke = false, wakeWord = 'jarvis', attemptTimeoutMs = null } = {}) {
    const providerId = forcedProvider || getProvider() || 'local';
    if (providerId === 'local' || !STT_PROVIDERS[providerId]) {
      return { ok: false, engine: 'local', text: '', reason: 'local_mode' };
    }
    const spec = STT_PROVIDERS[providerId];
    const apiKey = (await getKey(providerId).catch(() => null))?.trim();
    if (!apiKey) {
      return { ok: false, engine: providerId, text: '', reason: 'missing_key' };
    }
    if (!wavBuffer || wavBuffer.length < 44) {
      return { ok: false, engine: providerId, text: '', reason: 'empty_audio' };
    }
    // Pre-gate completely silent real RIFF WAV clips before wasting a cloud round-trip (prevents Whisper hallucinations)
    const rms = wavPcmRms(wavBuffer);
    if (rms !== null && rms < 0.0018) {
      return { ok: false, engine: providerId, text: '', reason: 'silence_audio' };
    }

    const reqTimeout = attemptTimeoutMs || timeoutMs;
    const t0 = Date.now();
    try {
      let rawText = '';
      let rawData = null;

      if (providerId === 'groq' || providerId === 'openai') {
        const form = new FormData();
        form.append('file', new Blob([wavBuffer], { type: 'audio/wav' }), 'speech.wav');
        form.append('model', spec.model);
        // Groq Whisper supports verbose_json (exposing no_speech_prob & avg_logprob for hallucination filtering);
        // OpenAI gpt-4o-transcribe supports json.
        form.append('response_format', providerId === 'groq' ? 'verbose_json' : 'json');
        form.append('temperature', '0');
        const prompt = String(getPrompt?.() || DEFAULT_STT_VOCAB_PROMPT).trim();
        if (prompt) form.append('prompt', prompt.slice(0, 600));
        const lang = language === undefined || language === null ? 'en' : language;
        if (lang && lang !== 'auto') form.append('language', String(lang));

        const res = await fetchImpl(spec.endpoint, {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}` },
          body: form,
          signal: AbortSignal.timeout(reqTimeout),
        });
        if (!res.ok) {
          const errBody = await res.text().catch(() => '');
          return { ok: false, engine: providerId, text: '', ms: Date.now() - t0, reason: `http_${res.status}`, detail: errBody.slice(0, 180) };
        }
        rawData = await res.json();
        rawText = String(rawData?.text || '').trim();
        if (providerId === 'groq' && isWhisperHallucination(rawText, rawData)) {
          return { ok: false, engine: providerId, text: '', rawText, ms: Date.now() - t0, reason: 'hallucination_filtered' };
        }
      } else if (providerId === 'deepgram') {
        const lang = language === undefined || language === null ? 'en' : language;
        const qs = new URLSearchParams({
          model: spec.model,
          smart_format: 'true',
          punctuate: 'true',
          ...(lang && lang !== 'auto' ? { language: String(lang) } : { detect_language: 'true' }),
        });
        for (const kw of ['Jarvis', 'Pradip', 'Moodle', 'KOI', 'ICT301', 'Sydney']) {
          qs.append('keyterm', kw);
        }
        const res = await fetchImpl(`${spec.endpoint}?${qs}`, {
          method: 'POST',
          headers: {
            Authorization: `Token ${apiKey}`,
            'Content-Type': 'audio/wav',
          },
          body: wavBuffer,
          signal: AbortSignal.timeout(reqTimeout),
        });
        if (!res.ok) {
          const errBody = await res.text().catch(() => '');
          return { ok: false, engine: providerId, text: '', ms: Date.now() - t0, reason: `http_${res.status}`, detail: errBody.slice(0, 180) };
        }
        rawData = await res.json();
        rawText = String(rawData?.results?.channels?.[0]?.alternatives?.[0]?.transcript || '').trim();
      }

      const cleaned = woke ? stripLeadingWake(rawText, wakeWord) : rawText;
      providerCooldown.delete(providerId);
      return {
        ok: !!cleaned,
        engine: providerId,
        text: cleaned,
        rawText,
        ms: Date.now() - t0,
      };
    } catch (err) {
      return {
        ok: false,
        engine: providerId,
        text: '',
        ms: Date.now() - t0,
        reason: 'network_error',
        detail: err?.message || String(err),
      };
    }
  }

  /**
   * Read a temporary WAV clip from voice-win, transcribe via primary cloud STT with automatic
   * Groq -> Deepgram -> OpenAI fallback on transient/429 errors (never cascading on silence/hallucination),
   * always delete the temp clip, and fall back gracefully to localText if needed.
   */
  async function transcribeFile(audioFile, { fallbackText = '', woke = false, wakeWord = 'jarvis', language = 'en' } = {}) {
    const localClean = String(fallbackText || '').trim();
    if (!audioFile || typeof audioFile !== 'string') {
      return { text: localClean, engine: 'local', ms: 0, fallback: true };
    }
    let buf = null;
    try {
      buf = await fs.readFile(audioFile);
    } catch {
      return { text: localClean, engine: 'local', ms: 0, fallback: true };
    } finally {
      await fs.unlink(audioFile).catch(() => {});
    }

    const primary = getProvider() || 'local';
    if (primary === 'local' || !STT_PROVIDERS[primary]) {
      return { text: localClean, engine: 'local', ms: 0, fallback: true, cloudError: 'local_mode' };
    }

    const ordered = [primary, ...STT_FALLBACK_ORDER.filter((p) => p !== primary)];
    const tried = [];
    let lastRes = null;
    const tAll = Date.now();

    for (let i = 0; i < ordered.length; i++) {
      const pid = ordered[i];
      if (isCooled(pid)) {
        tried.push(`${pid}:cooled`);
        continue;
      }
      const res = await transcribeBuffer(buf, {
        provider: pid,
        woke,
        wakeWord,
        language,
        attemptTimeoutMs: i === 0 ? Math.min(timeoutMs, 4500) : Math.min(timeoutMs, 5500),
      });
      lastRes = res;
      tried.push(`${pid}:${res.ok ? 'ok' : (res.reason || 'err')}`);
      if (res.ok && res.text) {
        return { text: res.text, engine: res.engine, ms: Date.now() - tAll, fallback: i > 0, chain: tried };
      }
      if (NON_CASCADING_REASONS.has(res.reason) || (i === 0 && res.reason === 'missing_key')) {
        break;
      }
      if (res.reason !== 'missing_key') {
        markCooldown(pid, res.reason);
      }
    }

    // If Whisper explicitly filtered silence/hallucination and local text was empty, do not resurrect noise
    return {
      text: localClean,
      engine: 'local',
      ms: Date.now() - tAll,
      fallback: true,
      cloudError: lastRes?.reason || 'all_cooled',
      chain: tried,
    };
  }

  return {
    transcribeBuffer,
    transcribeFile,
    clearCooldowns: () => providerCooldown.clear(),
  };
}

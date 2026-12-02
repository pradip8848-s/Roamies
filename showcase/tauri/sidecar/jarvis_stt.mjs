// Pradip JARVIS v2 — Multi-Provider Cloud Speech-to-Text (Groq Whisper Large v3 Turbo, OpenAI gpt-transcribe, Deepgram Nova-3)
// with domain vocabulary hints (Sydney, KOI, Jarvis, cleaning, Nepali/AU accents) and seamless offline Parakeet fallback.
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
    name: 'OpenAI GPT-Transcribe',
    secret: 'jarvis-stt-openai',
    model: 'gpt-transcribe',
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

/**
 * Strip accidental leading wake-word ("Hey Jarvis, ...") from a cloud transcript
 * when a take began via the wake phrase.
 */
export function stripLeadingWake(text, wakeWord = 'jarvis') {
  const s = String(text ?? '').trim();
  if (!s) return '';
  const w = String(wakeWord || 'jarvis').toLowerCase().replace(/[^a-z]/g, '') || 'jarvis';
  const aliases = w === 'jarvis'
    ? '(?:jarvis|jervis|jarviss|jarvas|jarviz|charvis|travis)'
    : w;
  const re = new RegExp(`^(?:(?:hey|hi|hay|heya|hiya|ok|okay)[,\\s]+)?${aliases}(?:['’]s)?[,.:!?\\s]+`, 'i');
  return s.replace(re, '').trim();
}

export function createCloudStt({
  getProvider = () => 'groq',
  getKey = async () => null,
  getPrompt = () => DEFAULT_STT_VOCAB_PROMPT,
  fetchImpl = fetch,
  timeoutMs = 7000,
} = {}) {
  async function transcribeBuffer(wavBuffer, { provider: forcedProvider = null, language = null, woke = false, wakeWord = 'jarvis' } = {}) {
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

    const t0 = Date.now();
    try {
      let rawText = '';

      if (providerId === 'groq' || providerId === 'openai') {
        const form = new FormData();
        form.append('file', new Blob([wavBuffer], { type: 'audio/wav' }), 'speech.wav');
        form.append('model', spec.model);
        form.append('response_format', 'json');
        form.append('temperature', '0');
        const prompt = String(getPrompt?.() || DEFAULT_STT_VOCAB_PROMPT).trim();
        if (prompt) form.append('prompt', prompt.slice(0, 600));
        if (language && language !== 'auto') form.append('language', String(language));

        const res = await fetchImpl(spec.endpoint, {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}` },
          body: form,
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) {
          const errBody = await res.text().catch(() => '');
          return { ok: false, engine: providerId, text: '', ms: Date.now() - t0, reason: `http_${res.status}`, detail: errBody.slice(0, 180) };
        }
        const data = await res.json();
        rawText = String(data?.text || '').trim();
      } else if (providerId === 'deepgram') {
        const qs = new URLSearchParams({
          model: spec.model,
          smart_format: 'true',
          punctuate: 'true',
          ...(language && language !== 'auto' ? { language } : { detect_language: 'true' }),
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
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) {
          const errBody = await res.text().catch(() => '');
          return { ok: false, engine: providerId, text: '', ms: Date.now() - t0, reason: `http_${res.status}`, detail: errBody.slice(0, 180) };
        }
        const data = await res.json();
        rawText = String(data?.results?.channels?.[0]?.alternatives?.[0]?.transcript || '').trim();
      }

      const cleaned = woke ? stripLeadingWake(rawText, wakeWord) : rawText;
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
   * Read a temporary WAV clip from voice-win, transcribe via cloud STT if configured,
   * always delete the temp clip, and fall back gracefully to localText if needed.
   */
  async function transcribeFile(audioFile, { fallbackText = '', woke = false, wakeWord = 'jarvis', language = null } = {}) {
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

    const res = await transcribeBuffer(buf, { woke, wakeWord, language });
    if (res.ok && res.text) {
      return { text: res.text, engine: res.engine, ms: res.ms || 0, fallback: false };
    }
    return {
      text: localClean,
      engine: 'local',
      ms: res.ms || 0,
      fallback: true,
      cloudError: res.reason,
    };
  }

  return {
    transcribeBuffer,
    transcribeFile,
  };
}

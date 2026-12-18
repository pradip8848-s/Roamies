// Pradip JARVIS v3.2 (Build #9) — Smart Hybrid Free/Local LLM Cascade Router,
// Split Vision/Text Routing & Sacred Rule 4 Privacy Fail-Closed Guard.
// Zero external npm dependencies (uses Node 22/24 native fetch, os, crypto).
// Explicitly EXCLUDES retired/non-free tiers (GitHub Models, Mistral API, Cerebras).
import os from 'node:os';
import { redactSensitiveOutput } from './jarvis_fastpath.mjs';

export const PRIVACY_CLASS = {
  LOCAL_ONLY: 'LOCAL_ONLY',
  ZDR_CLOUD: 'ZDR_CLOUD',
  NON_ZDR_FREE: 'NON_ZDR_FREE',
};

export const PROVIDER_PRIVACY = {
  local: PRIVACY_CLASS.LOCAL_ONLY,
  ollama: PRIVACY_CLASS.LOCAL_ONLY,
  anthropic: PRIVACY_CLASS.ZDR_CLOUD,
  openai: PRIVACY_CLASS.ZDR_CLOUD,
  muse: PRIVACY_CLASS.ZDR_CLOUD, // standard API tier (non-contributor)
  groq: PRIVACY_CLASS.NON_ZDR_FREE, // free tier unless ZDR enterprise configured
  gemini: PRIVACY_CLASS.NON_ZDR_FREE, // Google AI Studio free tier
  nvidia: PRIVACY_CLASS.NON_ZDR_FREE,
  openrouter: PRIVACY_CLASS.NON_ZDR_FREE,
  cloudflare: PRIVACY_CLASS.NON_ZDR_FREE,
};

// Retired/non-free providers hard-excluded from the free cascade (verified Dec 2026).
export const EXCLUDED_PROVIDERS = new Set(['github-models', 'mistral', 'cerebras']);

// Hardware-calibrated local Ollama Vulkan models for 15.4 GB shared RAM / Intel Arc iGPU (weights on G:\OllamaModels).
export const LOCAL_VULKAN_DEFAULTS = {
  modelsDir: 'G:\\OllamaModels',
  keepAlive: '4m',
  fastText: { id: 'qwen3:4b', minFreeMb: 2600, vision: false },
  altText: { id: 'phi4-mini', minFreeMb: 2600, vision: false },
  vision: { id: 'gemma4:e2b', minFreeMb: 3400, vision: true },
};

// 3-tier Smart Hybrid cascade order. Each hop skipped in <1 ms if key-less or breaker-open.
export const CASCADE_TIERS = {
  'free-fast': [
    { provider: 'groq', model: 'llama-3.3-70b-versatile', endpoint: 'https://api.groq.com/openai/v1/chat/completions', secret: 'jarvis-stt-groq', free: true, vision: false },
    { provider: 'gemini', model: 'gemini-2.5-flash-lite', endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', secret: 'gemini', free: true, vision: true },
    { provider: 'cloudflare', model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', endpoint: null, secret: 'jarvis-cf-token', free: true, vision: false },
    { provider: 'openrouter', model: 'meta-llama/llama-3.3-70b-instruct:free', endpoint: 'https://openrouter.ai/api/v1/chat/completions', secret: 'openrouter', free: true, vision: false },
    { provider: 'nvidia', model: 'meta/llama-3.3-70b-instruct', endpoint: 'https://integrate.api.nvidia.com/v1/chat/completions', secret: 'jarvis-nvidia-nim', free: true, vision: false },
    { provider: 'muse', model: 'muse-ember-1.1', endpoint: 'https://api.llama.com/compat/v1/chat/completions', secret: 'jarvis-meta-muse', free: false, cheap: true, vision: true },
    { provider: 'local', model: LOCAL_VULKAN_DEFAULTS.fastText.id, endpoint: 'http://127.0.0.1:11434/v1/chat/completions', secret: null, free: true, vision: false, minFreeMb: 2600 },
  ],
  'free-smart': [
    { provider: 'gemini', model: 'gemini-2.5-pro', endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', secret: 'gemini', free: true, vision: true },
    { provider: 'nvidia', model: 'deepseek-ai/deepseek-v3.2', endpoint: 'https://integrate.api.nvidia.com/v1/chat/completions', secret: 'jarvis-nvidia-nim', free: true, vision: false },
    { provider: 'groq', model: 'qwen/qwen3-32b', endpoint: 'https://api.groq.com/openai/v1/chat/completions', secret: 'jarvis-stt-groq', free: true, vision: false },
    { provider: 'openrouter', model: 'qwen/qwen3-coder:free', endpoint: 'https://openrouter.ai/api/v1/chat/completions', secret: 'openrouter', free: true, vision: false },
    { provider: 'cloudflare', model: '@cf/qwen/qwen2.5-coder-32b-instruct', endpoint: null, secret: 'jarvis-cf-token', free: true, vision: false },
    { provider: 'muse', model: 'muse-ember-1.1', endpoint: 'https://api.llama.com/compat/v1/chat/completions', secret: 'jarvis-meta-muse', free: false, cheap: true, vision: true },
    { provider: 'local', model: LOCAL_VULKAN_DEFAULTS.fastText.id, endpoint: 'http://127.0.0.1:11434/v1/chat/completions', secret: null, free: true, vision: false, minFreeMb: 2600 },
  ],
  'free-vision': [
    { provider: 'gemini', model: 'gemini-2.5-flash', endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', secret: 'gemini', free: true, vision: true },
    { provider: 'groq', model: 'meta-llama/llama-4-scout-17b-16e-instruct', endpoint: 'https://api.groq.com/openai/v1/chat/completions', secret: 'jarvis-stt-groq', free: true, vision: true },
    { provider: 'nvidia', model: 'nvidia/nemotron-nano-12b-v2-vl', endpoint: 'https://integrate.api.nvidia.com/v1/chat/completions', secret: 'jarvis-nvidia-nim', free: true, vision: true },
    { provider: 'openrouter', model: 'google/gemma-3-27b-it:free', endpoint: 'https://openrouter.ai/api/v1/chat/completions', secret: 'openrouter', free: true, vision: true },
    { provider: 'muse', model: 'muse-ember-1.1', endpoint: 'https://api.llama.com/compat/v1/chat/completions', secret: 'jarvis-meta-muse', free: false, cheap: true, vision: true },
    { provider: 'local', model: LOCAL_VULKAN_DEFAULTS.vision.id, endpoint: 'http://127.0.0.1:11434/v1/chat/completions', secret: null, free: true, vision: true, minFreeMb: 3400 },
  ],
};

// Sacred Rule 4 — deterministic zero-LLM sensitivity classifier (AU banking/PII, KOI personal, Cleaning invoices/clients)
const SENSITIVE_TEXT_RE = /\b(?:\/private|local\s+only|tfn|tax\s+file|abn\b|bsb\b|medicare|passport|visa\s+number|commbank|netbank|westpac|anz(?:\s+bank|\.com\.au)|nab(?:\s+bank|\.com\.au)|my\.?gov|ato\.gov|bitwarden|1password|keepass|lastpass|dashlane|bank\s+account|bank\s+statement|credit\s+card|password|secret\s+key|client\s+invoice|cleaning\s+invoice|cleaning\s+client|payroll|superannuation|koi\s+student\s+id|student\s+number)\b/i;
const SENSITIVE_TOOL_RE = /^(?:jarvis_finance_|jarvis_generate_document)/;
const SENSITIVE_PATH_RE = /(?:invoice|cleaning|finance|tax|bank|passport|visa|resume|personal|payroll|client[-_]?list)/i;
const VISUAL_INTENT_RE = /\b(?:screenshot|look\s+at\s+(?:my\s+)?screen|what(?:'s| is)\s+on\s+(?:my\s+)?screen|see\s+(?:this|my)\s+(?:photo|image|screen)|read\s+(?:this|the)\s+image|circle|highlight\s+on\s+screen)\b/i;
const SMART_INTENT_RE = /\b(?:refactor|architect|debug|algorithm|assignment|essay|report|harvard\s+referenc|ict201|ict274|ict301|ict303|neural\s+network|business\s+plan|contract|sql\s+query|rust|typescript)\b/i;

/** Scrub Australian PII (TFN, ABN, BSB+account, Medicare, AU mobile) before any ZDR cloud call. */
export function scrubAuPii(text) {
  return String(text ?? '')
    .replace(/\b(?:tfn|tax\s*file\s*(?:number|no\.?))(?:\s*(?:is|:|=|#|-))*\s*\d{3}[\s-]?\d{3}[\s-]?\d{3}\b/gi, 'TFN [REDACTED_TFN]')
    .replace(/\b\d{3}[\s-]?\d{3}[\s-]?\d{3}\b(?=[^.\n]{0,24}(?:tfn|tax))/gi, '[REDACTED_TFN]')
    .replace(/\b(?:abn)(?:\s*(?:is|:|=|#|-))*\s*\d{2}\s?\d{3}\s?\d{3}\s?\d{3}\b/gi, 'ABN [REDACTED_ABN]')
    .replace(/\b(?:bsb)(?:\s*(?:is|:|=|#|-))*\s*\d{3}[-\s]?\d{3}\b/gi, 'BSB [REDACTED_BSB]')
    .replace(/\b(?:medicare)(?:\s*(?:is|:|=|#|-|no\.?|number))*\s*\d{4}\s?\d{5}\s?\d\b/gi, 'Medicare [REDACTED_MEDICARE]')
    .replace(/\b(?:otp|verification\s*code|passcode)(?:\s*(?:is|:|=|#|-))*\s*\d{4,8}\b/gi, 'OTP [REDACTED_OTP]');
}

/** Deterministic Sacred Rule 4 sensitivity check for prompts, tool names, memory categories, or file paths. */
export function classifySensitivity({ text = '', toolName = '', filePath = '', memoryCategory = '', sessionLatch = false } = {}) {
  if (sessionLatch) return { sensitive: true, reason: 'session_privacy_latch' };
  if (scrubAuPii(redactSensitiveOutput(text)) !== String(text ?? '')) return { sensitive: true, reason: 'secret' };
  if (SENSITIVE_TEXT_RE.test(String(text))) return { sensitive: true, reason: 'sensitive_prompt_pattern' };
  if (SENSITIVE_TOOL_RE.test(String(toolName))) return { sensitive: true, reason: 'sensitive_tool' };
  if (filePath && SENSITIVE_PATH_RE.test(String(filePath))) return { sensitive: true, reason: 'sensitive_file_path' };
  if (['personal_profile', 'financial_records', 'important_contacts', 'travel_plans'].includes(String(memoryCategory))) {
    return { sensitive: true, reason: 'sensitive_memory_category' };
  }
  return { sensitive: false, reason: null };
}

/** Classify which virtual tier a turn needs (free-vision, free-smart, or free-fast). */
export function classifyTier({ text = '', hasImage = false } = {}) {
  if (hasImage || VISUAL_INTENT_RE.test(String(text))) return 'free-vision';
  if (SMART_INTENT_RE.test(String(text)) || String(text).length > 360) return 'free-smart';
  return 'free-fast';
}

// Hybrid Local + Cloud execution policies (future-proof for local Ollama / LM Studio / llama.cpp).
export const HYBRID_MODES = ['auto_hybrid', 'local_first', 'cloud_first', 'local_only'];

export const LOCAL_ENGINE_ENDPOINTS = [
  { id: 'ollama', name: 'Ollama (Vulkan)', baseUrl: 'http://127.0.0.1:11434', probeUrl: 'http://127.0.0.1:11434/api/tags', apiBase: 'http://127.0.0.1:11434/v1' },
  { id: 'lmstudio', name: 'LM Studio', baseUrl: 'http://127.0.0.1:1234', probeUrl: 'http://127.0.0.1:1234/v1/models', apiBase: 'http://127.0.0.1:1234/v1' },
  { id: 'llamacpp', name: 'llama.cpp Server', baseUrl: 'http://127.0.0.1:8080', probeUrl: 'http://127.0.0.1:8080/v1/models', apiBase: 'http://127.0.0.1:8080/v1' },
];

export const LOCAL_RAM_FLOOR_MB = Math.ceil(2.2 * 1024);
export const PRIVATE_RAM_WARNING = 'Privacy Guard (Sacred Rule 4) paused this private request because less than 2.2 GB of RAM is free. No cloud model was used. Free some memory and try again.';
export const lowLocalMemory = (freeMb = os.freemem() / 1048576) => freeMb < LOCAL_RAM_FLOOR_MB;

// One unreferenced timer per model actually used. Chat, local vision and agents can overlap.
export function createLocalIdleManager({ idleMs = 4 * 60_000, fetchImpl = fetch,
  schedule = setTimeout, cancel = clearTimeout, onFailure = () => {} } = {}) {
  const active = new Map();
  return function beginLocal(engine, model) {
    if (!model || !['ollama', 'lmstudio'].includes(engine)) return () => {};
    const key = engine + ':' + model;
    const entry = active.get(key) || { users: 0, timer: null };
    active.set(key, entry);
    if (entry.timer != null) cancel(entry.timer);
    entry.timer = null;
    entry.users++;
    let finished = false;
    return () => {
      if (finished) return;
      finished = true;
      if (--entry.users) return;
      const timer = schedule(async () => {
        if (entry.timer !== timer || entry.users || active.get(key) !== entry) return;
        active.delete(key);
        const ollama = engine === 'ollama';
        const url = ollama ? 'http://127.0.0.1:11434/api/generate' : 'http://127.0.0.1:1234/api/v1/models/unload';
        try {
          const res = await fetchImpl(url, {
            method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(ollama ? { model, keep_alive: 0, stream: false } : { instance_id: model }),
          });
          await res.body?.cancel();
          if (!res.ok) onFailure(engine, res.status);
        } catch { onFailure(engine, 'unavailable'); }
      }, idleMs);
      entry.timer = timer;
      timer.unref?.();
    };
  };
}

/**
 * Probe local OpenAI-compatible inference engines (Ollama, LM Studio, llama.cpp) in parallel.
 * Never throws; returns live availability, installed model IDs, and RAM readiness for this PC.
 */
export async function probeLocalServers({ fetchImpl = fetch, timeoutMs = 1200, getFreeRamMb = () => Math.round(os.freemem() / (1024 * 1024)) } = {}) {
  const freeRamMb = getFreeRamMb();
  const engines = await Promise.all(LOCAL_ENGINE_ENDPOINTS.map(async (eng) => {
    const t0 = Date.now();
    try {
      const res = await fetchImpl(eng.probeUrl, { method: 'GET', signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) return { ...eng, online: false, models: [], latencyMs: Date.now() - t0 };
      const json = await res.json().catch(() => ({}));
      const rawList = Array.isArray(json?.models) ? json.models : Array.isArray(json?.data) ? json.data : [];
      const models = rawList.map((m) => String(m?.name || m?.id || '')).filter(Boolean).slice(0, 24);
      return { ...eng, online: true, models, latencyMs: Date.now() - t0 };
    } catch {
      return { ...eng, online: false, models: [], latencyMs: Date.now() - t0 };
    }
  }));
  return {
    checkedAt: Date.now(),
    freeRamMb,
    ramReadyText: freeRamMb >= LOCAL_VULKAN_DEFAULTS.fastText.minFreeMb,
    ramReadyVision: freeRamMb >= LOCAL_VULKAN_DEFAULTS.vision.minFreeMb,
    anyOnline: engines.some((e) => e.online),
    engines,
  };
}

const BACKOFF_LADDER_MS = [30_000, 60_000, 120_000, 300_000, 900_000, 1_800_000];

/**
 * Create the embedded zero-dependency Smart Hybrid Free/Local Cascade Router.
 * Features:
 * - Scoped exponential 429/5xx circuit breakers (model-scoped for 429/404/503, provider-scoped for 401/402/down)
 * - Half-open recovery probes
 * - Hybrid routing modes: auto_hybrid | local_first | cloud_first | local_only
 * - Pre-flight os.freemem() RAM guard before invoking local Ollama Vulkan on G:
 * - Strict Sacred Rule 4 Privacy Fail-Closed enforcement (zero silent downgrade to NON_ZDR_FREE)
 */
export function createJarvisRouter({
  beginLocal = null,
  getKey = async () => null,
  getFreeRamMb = () => os.freemem() / (1024 * 1024),
  isOllamaReachable = async () => false,
  getActiveLocalEngine = null,
  getHybridMode = () => 'auto_hybrid',
  allowPaidBurst = () => true,
  zdrProviders = new Set(['anthropic', 'openai', 'muse']),
  now = () => Date.now(),
  fetchImpl = fetch,
} = {}) {
  const breakers = new Map(); // scopeKey -> { strikes, until, kind }
  const halfOpen = new Set();

  function scopeKeyFor(provider, model, kind) {
    if (kind === 'auth' || kind === 'credit' || kind === 'down') return provider;
    return `${provider}:${model}`;
  }

  function isBlocked(provider, model) {
    const t = now();
    for (const k of [`${provider}:${model}`, provider]) {
      const b = breakers.get(k);
      if (!b) continue;
      if (t >= b.until) {
        halfOpen.add(k);
        continue;
      }
      return { blocked: true, key: k, until: b.until, kind: b.kind, strikes: b.strikes };
    }
    return { blocked: false };
  }

  function recordFailure(provider, model, kind = 'limit', retryAfterMs = null) {
    const key = scopeKeyFor(provider, model, kind);
    const prev = breakers.get(key);
    const strikes = Math.min(BACKOFF_LADDER_MS.length, (prev?.strikes || 0) + 1);
    const baseMs = BACKOFF_LADDER_MS[strikes - 1];
    const waitMs = Math.max(baseMs, Number(retryAfterMs) || 0);
    breakers.set(key, { strikes, until: now() + waitMs, kind });
    halfOpen.delete(key);
    return { key, strikes, until: now() + waitMs };
  }

  function recordSuccess(provider, model) {
    breakers.delete(`${provider}:${model}`);
    breakers.delete(provider);
    halfOpen.delete(`${provider}:${model}`);
    halfOpen.delete(provider);
  }

  function privacyClassOf(provider) {
    if (zdrProviders.has(provider)) return PRIVACY_CLASS.ZDR_CLOUD;
    return PROVIDER_PRIVACY[provider] || PRIVACY_CLASS.NON_ZDR_FREE;
  }

  /**
   * Pick the best ordered candidate list for a turn, strictly obeying Sacred Rule 4 fail-closed privacy,
   * hybrid local/cloud mode, and hardware free-RAM thresholds.
   */
  async function selectCandidates({
    text = '',
    hasImage = false,
    tier = null,
    sensitive = false,
    sessionLatch = false,
    hybridMode = null,
    paidBurstHops = [],
  } = {}) {
    const modeRaw = hybridMode || getHybridMode?.() || 'auto_hybrid';
    const mode = HYBRID_MODES.includes(modeRaw) ? modeRaw : 'auto_hybrid';
    const sens = sensitive || classifySensitivity({ text, sessionLatch }).sensitive;
    const chosenTier = tier || classifyTier({ text, hasImage });
    let basePool = [...(CASCADE_TIERS[chosenTier] || CASCADE_TIERS['free-fast'])];
    if (allowPaidBurst() && Array.isArray(paidBurstHops) && paidBurstHops.length) {
      for (const h of paidBurstHops) basePool.push(h);
    }
    if (mode === 'local_first' || (mode === 'auto_hybrid' && sens)) {
      const locals = basePool.filter((h) => privacyClassOf(h.provider) === PRIVACY_CLASS.LOCAL_ONLY);
      const clouds = basePool.filter((h) => privacyClassOf(h.provider) !== PRIVACY_CLASS.LOCAL_ONLY);
      basePool = [...locals, ...clouds];
    }

    const freeMb = getFreeRamMb();
    if (sens && lowLocalMemory(freeMb)) {
      return { ok: false, tier: chosenTier, hybridMode: mode, sensitive: true, eligible: [], skipped: [], error: PRIVATE_RAM_WARNING };
    }
    const activeLocal = typeof getActiveLocalEngine === 'function'
      ? await Promise.resolve(getActiveLocalEngine()).catch(() => null)
      : null;
    const ollamaUp = activeLocal ? !!activeLocal.online : await isOllamaReachable().catch(() => false);
    const eligible = [];
    const skipped = [];

    for (const hop of basePool) {
      if (!hop || EXCLUDED_PROVIDERS.has(hop.provider)) continue;
      if (hasImage && !hop.vision) {
        skipped.push({ ...hop, reason: 'no_vision' });
        continue;
      }
      const pClass = privacyClassOf(hop.provider);
      if (mode === 'local_only' && pClass !== PRIVACY_CLASS.LOCAL_ONLY) {
        skipped.push({ ...hop, reason: 'local_only_mode' });
        continue;
      }
      if (sens && pClass !== PRIVACY_CLASS.LOCAL_ONLY) {
        skipped.push({ ...hop, reason: 'privacy_local_only' });
        continue;
      }
      if (hop.provider === 'local') {
        if (!ollamaUp) {
          skipped.push({ ...hop, reason: 'ollama_offline' });
          continue;
        }
        const need = hop.minFreeMb || LOCAL_RAM_FLOOR_MB;
        if (lowLocalMemory(freeMb) || freeMb < need) {
          skipped.push({ ...hop, reason: 'low_ram_' + freeMb + 'mb_need_' + need + 'mb' });
          continue;
        }
        if (activeLocal?.apiBase) {
          const pickedModel = (Array.isArray(activeLocal.models) && activeLocal.models.length)
            ? (activeLocal.models.includes(hop.model) ? hop.model : activeLocal.models[0])
            : hop.model;
          eligible.push({
            ...hop,
            model: pickedModel,
            endpoint: `${String(activeLocal.apiBase).replace(/\/$/, '')}/chat/completions`,
            localEngineId: activeLocal.id || 'ollama',
          });
          continue;
        }
      } else if (hop.secret) {
        const key = (await getKey(hop.secret).catch(() => null))?.trim();
        if (!key) {
          skipped.push({ ...hop, reason: 'missing_key' });
          continue;
        }
      }
      const blk = isBlocked(hop.provider, hop.model);
      if (blk.blocked) {
        skipped.push({ ...hop, reason: `breaker_${blk.kind}` });
        continue;
      }
      eligible.push({ ...hop, privacyClass: pClass });
    }

    // Sacred Rule 4 Fail-Closed: sensitive turns NEVER silently downgrade to NON_ZDR_FREE.
    if (sens && eligible.length === 0) {
      return {
        ok: false,
        tier: chosenTier,
        hybridMode: mode,
        sensitive: true,
        eligible: [],
        skipped,
        error: 'Privacy Guard (Sacred Rule 4): Private requests require an available local model. Start a local model and try again.',
      };
    }
    if (mode === 'local_only' && eligible.length === 0) {
      return {
        ok: false,
        tier: chosenTier,
        hybridMode: mode,
        sensitive: sens,
        eligible: [],
        skipped,
        error: 'Local-Only Hybrid Mode is active, but no local model server (Ollama / LM Studio / llama.cpp) is online with enough free RAM.',
      };
    }
    return { ok: eligible.length > 0, tier: chosenTier, hybridMode: mode, sensitive: sens, eligible, skipped };
  }

  /**
   * Split Vision Tool Bridge: inspect a screenshot/photo on the `free-vision` tier and return
   * a compact text description + normalized coordinates so a text-only main model never crashes.
   */
  async function visionInspect({ imageBase64, mimeType = 'image/jpeg', userWords = '', toolName = 'take_screenshot', sensitive = false } = {}) {
    const plan = await selectCandidates({ text: userWords, hasImage: true, tier: 'free-vision', sensitive });
    if (!plan.ok || !plan.eligible.length) {
      return { ok: false, text: plan.error || 'No vision model is currently available to inspect this image.' };
    }
    const promptText = [
      `You are the vision bridge for Pradip JARVIS inspecting the output of ${toolName}.`,
      userWords ? `User request: "${String(userWords).slice(0, 300)}"` : '',
      'Describe all relevant visible UI elements, text, numbers, error messages, and key coordinates concisely in plain text.',
    ].filter(Boolean).join('\n');

    for (const hop of plan.eligible.slice(0, 5)) {
      if (!hop.endpoint) continue;
      const finishLocal = hop.provider === 'local' ? beginLocal?.(hop.localEngineId || 'ollama', hop.model) : null;
      try {
        const key = hop.secret ? (await getKey(hop.secret).catch(() => null))?.trim() : null;
        const headers = { 'Content-Type': 'application/json' };
        if (key) headers.Authorization = `Bearer ${key}`;
        const body = {
          model: hop.model,
          max_tokens: 600,
          ...(hop.provider === 'local' && (!hop.localEngineId || hop.localEngineId === 'ollama') ? { keep_alive: LOCAL_VULKAN_DEFAULTS.keepAlive } : {}),
          messages: [{
            role: 'user',
            content: [
              { type: 'text', text: promptText },
              { type: 'image_url', image_url: { url: `data:${mimeType};base64,${imageBase64}` } },
            ],
          }],
        };
        const res = await fetchImpl(hop.endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(20_000),
        });
        if (!res.ok) {
          const kind = res.status === 429 ? 'limit' : res.status === 401 || res.status === 403 ? 'auth' : res.status === 404 ? 'missing' : 'busy';
          const ra = Number(res.headers?.get?.('retry-after') || 0) * 1000;
          recordFailure(hop.provider, hop.model, kind, ra || null);
          continue;
        }
        const data = await res.json();
        const text = String(data?.choices?.[0]?.message?.content || '').trim();
        if (text) {
          recordSuccess(hop.provider, hop.model);
          return { ok: true, provider: hop.provider, model: hop.model, text };
        }
      } catch {
        recordFailure(hop.provider, hop.model, 'down');
      } finally {
        finishLocal?.();
      }
    }
    return { ok: false, text: 'Vision bridge could not reach any free/local vision model right now.' };
  }

  let lastRoute = null;
  function recordRoute(info) {
    lastRoute = { ...info, at: now() };
    return lastRoute;
  }
  function resetBreakers() {
    breakers.clear();
    halfOpen.clear();
  }

  return {
    selectCandidates,
    visionInspect,
    classifySensitivity,
    classifyTier,
    privacyClassOf,
    recordFailure,
    recordSuccess,
    recordRoute,
    resetBreakers,
    isBlocked,
    status: () => ({
      freeRamMb: getFreeRamMb(),
      openBreakers: [...breakers.entries()].map(([key, b]) => ({ key, ...b })),
      localDefaults: LOCAL_VULKAN_DEFAULTS,
      tiers: Object.keys(CASCADE_TIERS),
      excluded: [...EXCLUDED_PROVIDERS],
      lastRoute,
    }),
  };
}

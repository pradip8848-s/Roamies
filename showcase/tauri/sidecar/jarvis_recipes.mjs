// JARVIS Stagehand-Style $0 Cached Action Recipes + Auto-Record Engine.
// Runs repeated multi-step browser/desktop workflows deterministically at $0 LLM cost
// (e.g. KOI Moodle Week N download, Sydney Cleaning Quote draft with mandatory approval stops).
import fs from 'node:fs';
import path from 'node:path';

export const STARTER_RECIPES = [
  {
    id: 'koi_moodle_week_download',
    name: 'KOI Moodle Week N Lecture & Tutorial Download',
    description: 'Opens KOI Moodle, waits for value-blind browser autofill (if on login page), locates Week N lecture & tutorial links, and downloads them in parallel into JARVIS-Inbox.',
    kind: 'edge_workflow',
    requiresApproval: false,
    allowedHosts: ['moodle.koi.edu.au'],
    vars: { course: 'ICT301', week: '6' },
    steps: [
      { op: 'navigate', url: 'https://moodle.koi.edu.au/my/' },
      { op: 'wait_for_autofill', timeoutMs: 4000 },
      { op: 'query_links', includeText: 'Week {{week}}|Lecture|Tutorial|{{course}}', extensions: ['pdf', 'pptx', 'docx', 'zip'] },
      { op: 'download_links', includeText: 'Week {{week}}|Lecture|Tutorial', subfolder: 'KOI/{{course}}/Week-{{week}}', maxDownloads: 6, parallel: 4 },
    ],
    builtin: true,
  },
  {
    id: 'sydney_cleaning_quote_draft',
    name: 'Sydney Cleaning Quote & Checklist Draft (Approval Stop)',
    description: 'Generates a structured AUD GST-inclusive cleaning quote & checklist draft locally and pauses for Pradip approval before any email/SMS send.',
    kind: 'local_template',
    requiresApproval: true,
    vars: { client: 'Client', suburb: 'Sydney CBD', service: 'End of Lease Deep Clean', bedrooms: '2', bathrooms: '2', rateAud: '380' },
    steps: [
      { op: 'draft_cleaning_quote' },
    ],
    builtin: true,
  },
  {
    id: 'morning_briefing_local',
    name: '$0 Local Morning Briefing (Sydney)',
    description: 'Compiles Sydney time, PC CPU/RAM/disk telemetry, upcoming KOI deadlines, and bills due within 7 days using zero cloud LLM tokens.',
    kind: 'local_briefing',
    requiresApproval: false,
    vars: {},
    steps: [{ op: 'local_briefing' }],
    builtin: true,
  },
];

function interpolate(val, vars = {}) {
  if (typeof val === 'string') {
    return val.replace(/\{\{(\w+)\}\}/g, (_, k) => (vars[k] !== undefined ? String(vars[k]) : `{{${k}}}`));
  }
  if (Array.isArray(val)) return val.map((x) => interpolate(x, vars));
  if (val && typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) out[k] = interpolate(v, vars);
    return out;
  }
  return val;
}

export function buildCleaningQuoteDraft(vars = {}) {
  const client = String(vars.client || 'Valued Client');
  const suburb = String(vars.suburb || 'Sydney NSW');
  const service = String(vars.service || 'Standard Residential Clean');
  const beds = Number(vars.bedrooms || 2);
  const baths = Number(vars.bathrooms || 1);
  const base = Math.max(0, Number(vars.rateAud || 280));
  const gst = Number((base * 0.1).toFixed(2));
  const total = Number((base + gst).toFixed(2));
  return {
    draftOnly: true,
    approvalRequiredBeforeSend: true,
    currency: 'AUD',
    client,
    suburb,
    service,
    scope: `${beds} Bedroom / ${baths} Bathroom — ${service}`,
    subtotalAud: base,
    gstAud: gst,
    totalAud: total,
    checklist: [
      'Kitchen: benchtops, rangehood exterior, sink & tapware descaled, cupboards wiped',
      'Bathrooms: glass shower screens, tiles, vanity, mirror, toilet sanitised',
      'Bedrooms & Living: dusted, skirting boards wiped, vacuumed & mopped',
      'Final 24/7 quality photo check before handover',
    ],
    messageDraft: `Hi ${client}, thanks for reaching out! For your ${beds}BR/${baths}BA ${service} in ${suburb}, our estimate is $${total.toFixed(2)} AUD (incl. GST). Reply YES to confirm your preferred 24/7 time slot.`,
  };
}

export function createJarvisRecipes({ dataDir }) {
  const file = dataDir ? path.join(dataDir, 'jarvis-recipes.json') : null;
  const custom = new Map();
  const recordings = new Map();

  function load() {
    if (!file || !fs.existsSync(file)) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (Array.isArray(parsed)) {
        for (const r of parsed) if (r?.id) custom.set(r.id, r);
      }
    } catch { /* ignore corrupt file */ }
  }

  function persist() {
    if (!file) return;
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, JSON.stringify([...custom.values()], null, 2), { mode: 0o600 });
  }

  load();

  function list() {
    const merged = new Map(STARTER_RECIPES.map((r) => [r.id, r]));
    for (const [id, r] of custom) merged.set(id, r);
    return [...merged.values()];
  }

  function get(id) {
    return custom.get(id) || STARTER_RECIPES.find((r) => r.id === id) || null;
  }

  function save(recipe) {
    if (!recipe?.id || !Array.isArray(recipe.steps)) throw new Error('Recipe requires id and steps[]');
    const clean = {
      id: String(recipe.id).replace(/[^a-z0-9_-]/gi, '_').toLowerCase(),
      name: String(recipe.name || recipe.id),
      description: String(recipe.description || ''),
      kind: String(recipe.kind || 'edge_workflow'),
      requiresApproval: Boolean(recipe.requiresApproval),
      vars: recipe.vars && typeof recipe.vars === 'object' ? recipe.vars : {},
      steps: recipe.steps.slice(0, 20),
      updatedAt: Date.now(),
    };
    custom.set(clean.id, clean);
    persist();
    return clean;
  }

  function remove(id) {
    const ok = custom.delete(id);
    if (ok) persist();
    return ok;
  }

  function startRecording(sessionId = 'default') {
    recordings.set(sessionId, []);
    return { ok: true, sessionId, recording: true };
  }

  function recordStep(sessionId = 'default', step) {
    if (!recordings.has(sessionId) || !step || typeof step !== 'object') return false;
    const arr = recordings.get(sessionId);
    if (arr.length < 20) arr.push(step);
    return true;
  }

  function finishRecording(sessionId = 'default', { id, name, description = '', kind = 'edge_workflow' } = {}) {
    const steps = recordings.get(sessionId) || [];
    recordings.delete(sessionId);
    if (!steps.length) throw new Error('No steps recorded');
    return save({ id: id || `recipe_${Date.now()}`, name: name || 'Recorded Recipe', description, kind, steps });
  }

  async function run(id, vars = {}, deps = {}) {
    const recipe = get(id);
    if (!recipe) throw new Error(`Recipe not found: ${id}`);
    const mergedVars = { ...(recipe.vars || {}), ...(vars || {}) };
    if (recipe.kind === 'local_template') {
      return { ok: true, recipeId: recipe.id, tokensUsed: 0, draft: buildCleaningQuoteDraft(mergedVars) };
    }
    if (recipe.kind === 'local_briefing') {
      const t = await deps.telemetry?.sample?.().catch(() => null);
      const deadlines = deps.jarvisMemory?.list?.({ category: 'assignments_deadlines', limit: 5 }) || [];
      const bills = deps.jarvisFinance?.upcomingBills?.(7) || [];
      return {
        ok: true,
        recipeId: recipe.id,
        tokensUsed: 0,
        sydneyTime: new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Sydney', dateStyle: 'full', timeStyle: 'short' }).format(new Date()),
        telemetry: t ? { cpuPercent: Math.round(t.cpu.percent), ramPercent: Math.round(t.ram.percent), freeRamGb: Number((t.ram.totalGb - t.ram.usedGb).toFixed(1)) } : null,
        deadlines: deadlines.map((d) => ({ key: d.key, content: d.content })),
        upcomingBills: bills,
      };
    }
    if (recipe.kind === 'edge_workflow') {
      if (!deps.edgeBridge?.status?.().connected) {
        return { ok: false, recipeId: recipe.id, error: 'Microsoft Edge extension is not connected.' };
      }
      const resolvedSteps = interpolate(recipe.steps, mergedVars);
      const wfPayload = {
        workflowId: `${recipe.id}:${JSON.stringify(mergedVars)}`,
        ...(Array.isArray(recipe.allowedHosts) ? { allowedHosts: recipe.allowedHosts } : {}),
        steps: resolvedSteps,
      };
      const res = await deps.edgeBridge.call('workflow', wfPayload, { timeoutMs: 35_000 });
      return { ok: res?.ok !== false, recipeId: recipe.id, tokensUsed: 0, result: res };
    }
    throw new Error(`Unsupported recipe kind: ${recipe.kind}`);
  }

  return { list, get, save, remove, startRecording, recordStep, finishRecording, run };
}

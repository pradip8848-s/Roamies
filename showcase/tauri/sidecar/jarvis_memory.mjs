// JARVIS persistent personal memory (SQLite via Node 22 node:sqlite).
// 12 structured categories, confirmed-vs-assumed confidence, AES-256-GCM encryption for sensitive records,
// strict refusal of passwords/tokens/private keys, and full inspect/edit/export/delete support.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const MEMORY_CATEGORIES = [
  'personal_profile',
  'academic_subjects',
  'assignments_deadlines',
  'work_commitments',
  'financial_records',
  'personal_preferences',
  'important_contacts',
  'projects',
  'reminders',
  'devices',
  'travel_plans',
  'conversation_summaries',
];

const SENSITIVE_CATEGORIES = new Set([
  'personal_profile',
  'financial_records',
  'important_contacts',
  'travel_plans',
]);

// Never store passwords, access tokens, API keys, or private keys inside conversation memory.
const SECRET_PATTERNS = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/i,
  /\b(?:sk-[a-zA-Z0-9_-]{20,}|sk-ant-[a-zA-Z0-9_-]{20,}|ghp_[a-zA-Z0-9]{20,}|gho_[a-zA-Z0-9]{20,}|AIza[0-9A-Za-z_-]{30,}|ya29\.[0-9A-Za-z_-]{20,}|eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/,
  /\b(?:password|passwd|passphrase|access[_\s-]?token|refresh[_\s-]?token|client[_\s-]?secret|api[_\s-]?key|private[_\s-]?key)\s*[:=]\s*\S{4,}/i,
];

export function containsSecret(text) {
  const s = String(text ?? '');
  return SECRET_PATTERNS.some((re) => re.test(s));
}

function normalizeKey(key) {
  if (Buffer.isBuffer(key) && key.length === 32) return key;
  if (typeof key === 'string' && /^[0-9a-f]{64}$/i.test(key)) return Buffer.from(key, 'hex');
  throw new Error('Memory encryption key must be 32 bytes (64 hex chars)');
}

function encryptText(plain, keyBuf) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyBuf, iv);
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`;
}

function decryptText(stored, keyBuf) {
  const s = String(stored ?? '');
  if (!s.startsWith('enc:v1:')) return s;
  const parts = s.split(':');
  if (parts.length !== 5) throw new Error('Corrupt encrypted memory record');
  const iv = Buffer.from(parts[2], 'base64');
  const tag = Buffer.from(parts[3], 'base64');
  const data = Buffer.from(parts[4], 'base64');
  const decipher = createDecipheriv('aes-256-gcm', keyBuf, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

export const PRADIP_DEFAULT_MEMORIES = [
  { category: 'personal_profile', key: 'name', content: 'Pradip', confidence: 'confirmed' },
  { category: 'personal_profile', key: 'location', content: 'Sydney, Australia (Timezone: Australia/Sydney, Currency: AUD)', confidence: 'confirmed' },
  { category: 'personal_profile', key: 'university', content: "Studying Bachelor of Information Technology at King's Own Institute (KOI)", confidence: 'confirmed' },
  { category: 'academic_subjects', key: 'ICT201', content: 'ICT201 — Computer Organisation and Architecture (KOI)', confidence: 'confirmed' },
  { category: 'academic_subjects', key: 'ICT274', content: 'ICT274 — E-Commerce (KOI)', confidence: 'confirmed' },
  { category: 'academic_subjects', key: 'ICT301', content: 'ICT301 — Information Technology Project 1 (KOI)', confidence: 'confirmed' },
  { category: 'academic_subjects', key: 'ICT303', content: 'ICT303 — Professional Ethics in Computing (KOI)', confidence: 'confirmed' },
  { category: 'projects', key: 'ict301_aiga', content: 'Leading ICT301 group project: membership comparison dashboard for AI Governance Australia', confidence: 'confirmed' },
  { category: 'work_commitments', key: 'jobs', content: 'Works as a chef and also does cleaning work in Sydney', confidence: 'confirmed' },
  { category: 'personal_preferences', key: 'languages', content: 'Prefers English (primary) and Nepali where feasible; AUD currency; Harvard referencing for KOI academic documents', confidence: 'confirmed' },
];

export function createJarvisMemory({ dbPath, encryptionKey }) {
  const keyBuf = normalizeKey(encryptionKey);
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true, mode: 0o700 });
  }
  const db = new DatabaseSync(dbPath);
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;
    PRAGMA synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS memories (
      id TEXT PRIMARY KEY,
      category TEXT NOT NULL,
      key TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL,
      confidence TEXT NOT NULL CHECK (confidence IN ('confirmed', 'assumed')),
      encrypted INTEGER NOT NULL DEFAULT 0,
      source TEXT NOT NULL DEFAULT 'user',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_memories_category ON memories(category);
    CREATE INDEX IF NOT EXISTS idx_memories_key ON memories(category, key);
  `);

  const decodeRow = (row) => {
    if (!row) return null;
    let content = row.content;
    let corrupt = false;
    if (row.encrypted) {
      try {
        content = decryptText(row.content, keyBuf);
      } catch (e) {
        corrupt = true;
        content = '[unreadable encrypted record — key mismatch or corrupt ciphertext]';
        console.error(`[jarvis-memory] quarantined unreadable record ${row.id}:`, e?.message || e);
      }
    }
    return {
      id: row.id,
      category: row.category,
      key: row.key,
      content,
      confidence: row.confidence,
      encrypted: Boolean(row.encrypted),
      corrupt,
      source: row.source,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  };

  function validateCategory(category) {
    if (!MEMORY_CATEGORIES.includes(category)) {
      throw new Error(`Invalid memory category "${category}". Allowed: ${MEMORY_CATEGORIES.join(', ')}`);
    }
  }

  function remember({ category, key = '', content, confidence = 'confirmed', sensitive = false, source = 'user' }) {
    validateCategory(category);
    const text = String(content ?? '').trim();
    if (!text) throw new Error('Memory content cannot be empty');
    if (containsSecret(text) || containsSecret(key)) {
      throw new Error('Refused: secrets, passwords, access tokens, and private keys must never be stored in personal memory');
    }
    if (confidence !== 'confirmed' && confidence !== 'assumed') {
      throw new Error('Confidence must be "confirmed" or "assumed"');
    }
    const shouldEncrypt = Boolean(sensitive || SENSITIVE_CATEGORIES.has(category));
    const storedContent = shouldEncrypt ? encryptText(text, keyBuf) : text;
    const now = Date.now();
    const k = String(key ?? '').trim();

    if (k) {
      const existing = db.prepare('SELECT id FROM memories WHERE category = ? AND key = ?').get(category, k);
      if (existing) {
        db.prepare('UPDATE memories SET content = ?, confidence = ?, encrypted = ?, source = ?, updated_at = ? WHERE id = ?')
          .run(storedContent, confidence, shouldEncrypt ? 1 : 0, source, now, existing.id);
        return getById(existing.id);
      }
    }

    const id = `mem_${randomBytes(6).toString('hex')}`;
    db.prepare('INSERT INTO memories (id, category, key, content, confidence, encrypted, source, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, category, k, storedContent, confidence, shouldEncrypt ? 1 : 0, source, now, now);
    return getById(id);
  }

  function getById(id) {
    return decodeRow(db.prepare('SELECT * FROM memories WHERE id = ?').get(String(id)));
  }

  function update(id, patch = {}) {
    const cur = getById(id);
    if (!cur) return null;
    const category = patch.category ?? cur.category;
    validateCategory(category);
    const content = patch.content !== undefined ? String(patch.content).trim() : cur.content;
    const key = patch.key !== undefined ? String(patch.key).trim() : cur.key;
    const confidence = patch.confidence ?? cur.confidence;
    if (!content) throw new Error('Memory content cannot be empty');
    if (containsSecret(content) || containsSecret(key)) {
      throw new Error('Refused: secrets, passwords, access tokens, and private keys must never be stored in personal memory');
    }
    if (confidence !== 'confirmed' && confidence !== 'assumed') {
      throw new Error('Confidence must be "confirmed" or "assumed"');
    }
    const shouldEncrypt = Boolean(patch.sensitive ?? cur.encrypted ?? SENSITIVE_CATEGORIES.has(category));
    const storedContent = shouldEncrypt ? encryptText(content, keyBuf) : content;
    db.prepare('UPDATE memories SET category = ?, key = ?, content = ?, confidence = ?, encrypted = ?, updated_at = ? WHERE id = ?')
      .run(category, key, storedContent, confidence, shouldEncrypt ? 1 : 0, Date.now(), cur.id);
    return getById(cur.id);
  }

  function forget(id) {
    const res = db.prepare('DELETE FROM memories WHERE id = ?').run(String(id));
    return res.changes > 0;
  }

  function list({ category = null, confidence = null } = {}) {
    let sql = 'SELECT * FROM memories';
    const params = [];
    const where = [];
    if (category) {
      validateCategory(category);
      where.push('category = ?');
      params.push(category);
    }
    if (confidence) {
      where.push('confidence = ?');
      params.push(confidence);
    }
    if (where.length) sql += ' WHERE ' + where.join(' AND ');
    sql += ' ORDER BY updated_at DESC';
    return db.prepare(sql).all(...params).map(decodeRow);
  }

  function search(query, { category = null } = {}) {
    const q = String(query ?? '').trim().toLowerCase();
    if (!q) return list({ category });
    const terms = q.split(/\s+/).filter(Boolean);
    return list({ category }).filter((m) => {
      const hay = `${m.category} ${m.key} ${m.content}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
  }

  function exportAll() {
    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      categories: MEMORY_CATEGORIES,
      items: list(),
    };
  }

  function seedDefaultProfile() {
    const existing = list();
    if (existing.length > 0) return { seeded: 0, total: existing.length };
    for (const item of PRADIP_DEFAULT_MEMORIES) {
      remember({ ...item, source: 'seed' });
    }
    return { seeded: PRADIP_DEFAULT_MEMORIES.length, total: PRADIP_DEFAULT_MEMORIES.length };
  }

  const CORE_CATEGORIES = new Set(['personal_profile', 'academic_subjects', 'projects', 'personal_preferences', 'work_commitments']);

  function formatPromptContext({ maxItems = 14, maxChars = 1800, query = '' } = {}) {
    const items = list().filter((m) => !m.corrupt);
    if (!items.length) return '';
    const terms = String(query ?? '').trim().toLowerCase().split(/\s+/).filter((t) => t.length >= 2);
    const ranked = items
      .map((m) => {
        const hay = `${m.category} ${m.key} ${m.content}`.toLowerCase();
        const hits = terms.reduce((n, t) => n + (hay.includes(t) ? 1 : 0), 0);
        const core = CORE_CATEGORIES.has(m.category) ? 1 : 0;
        return { m, score: hits * 10 + core };
      })
      .sort((a, b) => (b.score - a.score) || a.m.id.localeCompare(b.m.id));
    const lines = [];
    let chars = 0;
    for (const { m } of ranked) {
      if (lines.length >= maxItems) break;
      const line = `- [${m.category}${m.confidence === 'assumed' ? ' (assumed)' : ''}] ${m.key ? `${m.key}: ` : ''}${m.content} (id:${m.id})`;
      if (chars + line.length > maxChars && lines.length > 0) break;
      lines.push(line);
      chars += line.length + 1;
    }
    const extra = items.length - lines.length;
    const tail = extra > 0 ? `\n(${extra} more memories stored; call jarvis_memory search to query them.)` : '';
    return `Personal Memory (Pradip JARVIS):\n${lines.join('\n')}${tail}`;
  }

  function close() {
    db.close();
  }

  return {
    remember,
    getById,
    update,
    forget,
    list,
    search,
    exportAll,
    seedDefaultProfile,
    formatPromptContext,
    close,
  };
}

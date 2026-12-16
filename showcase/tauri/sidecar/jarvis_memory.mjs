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
    PRAGMA secure_delete = ON;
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
    CREATE TABLE IF NOT EXISTS episodes (
      id TEXT PRIMARY KEY,
      topic TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL,
      decisions TEXT NOT NULL DEFAULT '',
      turn_count INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_episodes_created ON episodes(created_at DESC);
    CREATE TABLE IF NOT EXISTS context_ring (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL DEFAULT 'note',
      app TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_context_ring_created ON context_ring(created_at DESC);
  `);

  // One-time migration: sticky-up re-encrypt any sensitive-category row that was previously left plaintext,
  // then purge WAL & VACUUM so zero plaintext remnants remain on disk.
  {
    const placeholders = [...SENSITIVE_CATEGORIES].map(() => '?').join(',');
    const leaked = db.prepare(`SELECT id, content FROM memories WHERE encrypted = 0 AND category IN (${placeholders})`).all(...SENSITIVE_CATEGORIES);
    if (leaked.length > 0) {
      const upd = db.prepare('UPDATE memories SET content = ?, encrypted = 1, updated_at = ? WHERE id = ?');
      const now = Date.now();
      for (const row of leaked) {
        upd.run(encryptText(row.content, keyBuf), now, row.id);
      }
      if (dbPath !== ':memory:') {
        try { db.exec('PRAGMA wal_checkpoint(TRUNCATE); VACUUM;'); } catch { /* ignore */ }
      }
    }
  }

  // Encrypted-safe FTS5 BM25 index: ONLY indexes plaintext rows (encrypted = 0).
  // Sensitive/encrypted rows NEVER enter FTS5 or disk indexes (Sacred Rule 4).
  let ftsReady = false;
  try {
    db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
        mem_id UNINDEXED,
        category,
        key,
        content,
        tokenize = 'porter unicode61'
      );
      CREATE TRIGGER IF NOT EXISTS trg_mem_fts_ins AFTER INSERT ON memories WHEN NEW.encrypted = 0 BEGIN
        INSERT INTO memories_fts(mem_id, category, key, content) VALUES (NEW.id, NEW.category, NEW.key, NEW.content);
      END;
      CREATE TRIGGER IF NOT EXISTS trg_mem_fts_del AFTER DELETE ON memories BEGIN
        DELETE FROM memories_fts WHERE mem_id = OLD.id;
      END;
      CREATE TRIGGER IF NOT EXISTS trg_mem_fts_upd AFTER UPDATE ON memories BEGIN
        DELETE FROM memories_fts WHERE mem_id = OLD.id;
        INSERT INTO memories_fts(mem_id, category, key, content)
          SELECT NEW.id, NEW.category, NEW.key, NEW.content WHERE NEW.encrypted = 0;
      END;
    `);
    // Backfill any unindexed plaintext rows and strip any stray encrypted rows if migrating from older DB
    db.exec(`
      DELETE FROM memories_fts WHERE mem_id IN (SELECT id FROM memories WHERE encrypted = 1);
      INSERT INTO memories_fts(mem_id, category, key, content)
        SELECT m.id, m.category, m.key, m.content FROM memories m
        WHERE m.encrypted = 0 AND NOT EXISTS (SELECT 1 FROM memories_fts f WHERE f.mem_id = m.id);
    `);
    ftsReady = true;
  } catch {
    ftsReady = false;
  }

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
    // Sticky-up encryption: sensitive categories ALWAYS encrypt even when updating a previously plaintext record!
    const shouldEncrypt = Boolean(SENSITIVE_CATEGORIES.has(category) || (patch.sensitive ?? cur.encrypted));
    const storedContent = shouldEncrypt ? encryptText(content, keyBuf) : content;
    db.prepare('UPDATE memories SET category = ?, key = ?, content = ?, confidence = ?, encrypted = ?, updated_at = ? WHERE id = ?')
      .run(category, key, storedContent, confidence, shouldEncrypt ? 1 : 0, Date.now(), cur.id);
    return getById(cur.id);
  }

  function forget(id) {
    const res = db.prepare('DELETE FROM memories WHERE id = ?').run(String(id));
    return res.changes > 0;
  }

  function list({ category = null, confidence = null, limit = null } = {}) {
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
    if (Number.isInteger(limit) && limit > 0) {
      sql += ' LIMIT ?';
      params.push(limit);
    }
    return db.prepare(sql).all(...params).map(decodeRow);
  }

  function ftsSanitize(query) {
    return String(query ?? '')
      .replace(/[^\p{L}\p{N}_]+/gu, ' ')
      .trim()
      .split(/\s+/)
      .filter((w) => w.length >= 2)
      .slice(0, 12)
      .map((w) => `"${w.replace(/"/g, '')}"`)
      .join(' ');
  }

  function search(query, { category = null, limit = 50 } = {}) {
    const q = String(query ?? '').trim().toLowerCase();
    if (!q) return list({ category, limit });
    if (category) validateCategory(category);
    const terms = q.split(/\s+/).filter(Boolean);
    const scored = new Map(); // id -> { item, rrf }

    // 1. FTS5 BM25 over plaintext (encrypted = 0) rows
    if (ftsReady) {
      const ftsQ = ftsSanitize(q);
      if (ftsQ) {
        try {
          const sql = category
            ? 'SELECT m.*, bm25(memories_fts) AS rank FROM memories_fts f JOIN memories m ON m.id = f.mem_id WHERE memories_fts MATCH ? AND m.category = ? ORDER BY rank LIMIT ?'
            : 'SELECT m.*, bm25(memories_fts) AS rank FROM memories_fts f JOIN memories m ON m.id = f.mem_id WHERE memories_fts MATCH ? ORDER BY rank LIMIT ?';
          const rows = category ? db.prepare(sql).all(ftsQ, category, limit) : db.prepare(sql).all(ftsQ, limit);
          rows.forEach((row, idx) => {
            const item = decodeRow(row);
            scored.set(item.id, { item, rrf: 1 / (60 + idx + 1) });
          });
        } catch { /* fall through to exact substring */ }
      }
    }

    // 2. RAM-only exact/term scoring over decrypted rows (always covers encrypted=1 + substring fallback)
    const all = list({ category });
    const ramHits = [];
    for (const m of all) {
      if (m.corrupt) continue;
      const hay = `${m.category} ${m.key} ${m.content}`.toLowerCase();
      if (terms.every((t) => hay.includes(t))) {
        const keyBoost = terms.some((t) => m.key.toLowerCase().includes(t)) ? 2 : 0;
        ramHits.push({ m, s: terms.length + keyBoost });
      }
    }
    ramHits.sort((a, b) => b.s - a.s || b.m.updatedAt - a.m.updatedAt);
    ramHits.forEach(({ m }, idx) => {
      const prev = scored.get(m.id);
      const boost = 1 / (60 + idx + 1);
      scored.set(m.id, { item: m, rrf: (prev?.rrf || 0) + boost });
    });

    return [...scored.values()]
      .sort((a, b) => b.rrf - a.rrf || b.item.updatedAt - a.item.updatedAt)
      .slice(0, limit)
      .map((x) => x.item);
  }

  // ---- Build #9 Track G: Fold-triggered Episodic Summaries & Opt-In 24-Hr Context Ring ----
  function saveEpisode({ topic = '', summary, decisions = '', turnCount = 0 } = {}) {
    const s = String(summary ?? '').trim();
    if (!s) throw new Error('Episode summary cannot be empty');
    if (containsSecret(s) || containsSecret(decisions)) throw new Error('Refused: secrets cannot be stored in episodic memory');
    const id = `ep_${randomBytes(6).toString('hex')}`;
    const now = Date.now();
    db.prepare('INSERT INTO episodes (id, topic, summary, decisions, turn_count, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, String(topic || '').slice(0, 120), s.slice(0, 1200), String(decisions || '').slice(0, 600), Math.max(0, Number(turnCount) || 0), now);
    // Keep last 120 episodes bounded
    db.exec('DELETE FROM episodes WHERE id NOT IN (SELECT id FROM episodes ORDER BY created_at DESC LIMIT 120)');
    return { id, topic, summary: s, decisions, turnCount, createdAt: now };
  }

  function listEpisodes({ limit = 10 } = {}) {
    return db.prepare('SELECT * FROM episodes ORDER BY created_at DESC LIMIT ?').all(Math.max(1, Number(limit) || 10)).map((r) => ({
      id: r.id, topic: r.topic, summary: r.summary, decisions: r.decisions, turnCount: r.turn_count, createdAt: r.created_at,
    }));
  }

  function recordContextRing({ kind = 'activity', app = '', summary } = {}) {
    const s = String(summary ?? '').trim();
    if (!s) return null;
    if (containsSecret(s)) return null; // Sacred Rule 4: drop secrets silently from ring
    const id = `ctx_${randomBytes(6).toString('hex')}`;
    const now = Date.now();
    const cutoff = now - 24 * 60 * 60_000;
    db.prepare('DELETE FROM context_ring WHERE created_at < ?').run(cutoff);
    db.prepare('INSERT INTO context_ring (id, kind, app, summary, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, String(kind || 'activity').slice(0, 32), String(app || '').slice(0, 64), s.slice(0, 320), now);
    return { id, kind, app, summary: s, createdAt: now };
  }

  function recentContext({ hours = 24, limit = 15 } = {}) {
    const cutoff = Date.now() - Math.max(1, Number(hours) || 24) * 60 * 60_000;
    return db.prepare('SELECT * FROM context_ring WHERE created_at >= ? ORDER BY created_at DESC LIMIT ?')
      .all(cutoff, Math.max(1, Number(limit) || 15))
      .map((r) => ({ id: r.id, kind: r.kind, app: r.app, summary: r.summary, createdAt: r.created_at }));
  }

  function exportAll() {
    return {
      version: 2,
      exportedAt: new Date().toISOString(),
      categories: MEMORY_CATEGORIES,
      items: list(),
      episodes: listEpisodes({ limit: 50 }),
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
    const items = query ? search(query, { limit: maxItems * 2 }) : list().filter((m) => !m.corrupt);
    const all = list().filter((m) => !m.corrupt);
    if (!all.length) return '';
    const terms = String(query ?? '').trim().toLowerCase().split(/\s+/).filter((t) => t.length >= 2);
    const pool = items.length ? items : all;
    const seenIds = new Set(pool.map((m) => m.id));
    for (const m of all) {
      if (!seenIds.has(m.id) && CORE_CATEGORIES.has(m.category)) { pool.push(m); seenIds.add(m.id); }
    }
    const ranked = pool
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
    const extra = all.length - lines.length;
    const tail = extra > 0 ? `\n(${extra} more memories stored; call jarvis_recall to query them.)` : '';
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
    saveEpisode,
    listEpisodes,
    recordContextRing,
    recentContext,
    exportAll,
    seedDefaultProfile,
    formatPromptContext,
    ftsReady,
    close,
  };
}

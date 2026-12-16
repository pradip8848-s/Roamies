// JARVIS Local KOI PDF/DOCX/PPTX/XLSX/MD RAG Engine ([0-New-Dep], ~3-5 MB RAM).
// Uses Node 22 built-in node:sqlite FTS5 BM25 + already-bundled unpdf@1.9.1 (lazy import)
// + pure node:zlib OOXML ZIP reader + KOI Harvard citation formatter.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { inflateRawSync } from 'node:zlib';

const SUPPORTED_EXT = new Set(['.pdf', '.docx', '.pptx', '.xlsx', '.txt', '.md', '.csv']);
const SUBJECT_RE = /\b(ICT\d{3}|BUS\d{3}|ACC\d{3}|MGT\d{3})\b/i;

export const SOURCE_PRIORITY = {
  assignment: 1.45,
  rubric: 1.4,
  lecture: 1.3,
  tutorial: 1.2,
  sop: 1.35,
  notes: 1.15,
  general: 1.0,
};

function detectKind(filePath) {
  const low = String(filePath || '').toLowerCase();
  if (/rubric|marking/.test(low)) return 'rubric';
  if (/assign|assessment|brief|task/.test(low)) return 'assignment';
  if (/lecture|week\s*\d|slides/.test(low)) return 'lecture';
  if (/tutorial|lab|workshop/.test(low)) return 'tutorial';
  if (/sop|clean|checklist|quote|invoice/.test(low)) return 'sop';
  if (/note|summary|study/.test(low)) return 'notes';
  return 'general';
}

function detectSubject(filePath, text = '') {
  const m = SUBJECT_RE.exec(`${filePath} ${text.slice(0, 600)}`);
  return m ? m[1].toUpperCase() : 'GENERAL';
}

/**
 * Pure zero-dependency ZIP entry reader using node:zlib inflateRawSync.
 * Reads local file headers / central directory cleanly for OOXML (.docx, .pptx, .xlsx).
 */
export function readZipEntries(buf) {
  const entries = new Map();
  // Locate End of Central Directory (EOCD) signature 0x06054b50 from end
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return entries;
  const cdCount = buf.readUInt16LE(eocd + 10);
  let pos = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < cdCount && pos + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) break;
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const lfhOff = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    pos += 46 + nameLen + extraLen + commentLen;
    if (!/\.(xml)$/i.test(name) || lfhOff + 30 > buf.length) continue;
    if (buf.readUInt32LE(lfhOff) !== 0x04034b50) continue;
    const lName = buf.readUInt16LE(lfhOff + 26);
    const lExtra = buf.readUInt16LE(lfhOff + 28);
    const dataStart = lfhOff + 30 + lName + lExtra;
    const slice = buf.subarray(dataStart, dataStart + compSize);
    try {
      const raw = method === 0 ? slice : method === 8 ? inflateRawSync(slice) : null;
      if (raw) entries.set(name, raw.toString('utf8'));
    } catch { /* skip corrupt entry */ }
  }
  return entries;
}

function stripXml(xml) {
  return String(xml || '')
    .replace(/<\/(?:w:p|a:p|p|row|si|tr|div)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function extractDocumentText(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (!SUPPORTED_EXT.has(ext)) throw new Error(`Unsupported document format: ${ext}`);
  const buf = fs.readFileSync(filePath);
  if (ext === '.txt' || ext === '.md' || ext === '.csv') {
    return [{ page: 1, text: buf.toString('utf8') }];
  }
  if (ext === '.pdf') {
    const { extractText, getDocumentProxy } = await import('unpdf');
    const pdf = await getDocumentProxy(new Uint8Array(buf));
    const { text } = await extractText(pdf, { mergePages: false });
    const pages = Array.isArray(text) ? text : [String(text || '')];
    return pages.map((t, i) => ({ page: i + 1, text: String(t || '').trim() })).filter((p) => p.text);
  }
  const entries = readZipEntries(buf);
  if (ext === '.docx') {
    const doc = entries.get('word/document.xml') || '';
    return [{ page: 1, text: stripXml(doc) }].filter((p) => p.text);
  }
  if (ext === '.pptx') {
    const slides = [...entries.keys()]
      .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
      .sort((a, b) => Number(a.match(/\d+/)?.[0] || 0) - Number(b.match(/\d+/)?.[0] || 0));
    return slides.map((k, i) => ({ page: i + 1, text: stripXml(entries.get(k)) })).filter((p) => p.text);
  }
  if (ext === '.xlsx') {
    const shared = entries.get('xl/sharedStrings.xml') || '';
    const sheets = [...entries.keys()].filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k)).sort();
    const text = [stripXml(shared), ...sheets.map((k) => stripXml(entries.get(k)))].filter(Boolean).join('\n');
    return text ? [{ page: 1, text }] : [];
  }
  return [];
}

function chunkText(text, chunkChars = 900, overlap = 120) {
  const clean = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!clean) return [];
  if (clean.length <= chunkChars) return [clean];
  const chunks = [];
  let start = 0;
  while (start < clean.length) {
    let end = Math.min(clean.length, start + chunkChars);
    if (end < clean.length) {
      const nl = clean.lastIndexOf('\n', end);
      const sp = clean.lastIndexOf(' ', end);
      const cut = nl > start + chunkChars * 0.55 ? nl : sp > start + chunkChars * 0.6 ? sp : end;
      end = cut;
    }
    const piece = clean.slice(start, end).trim();
    if (piece) chunks.push(piece);
    if (end >= clean.length) break;
    start = Math.max(end - overlap, start + 1);
  }
  return chunks;
}

export function formatHarvardReference({ title, subject = 'KOI', year = new Date().getFullYear(), page = null, author = "King's Own Institute (KOI)" } = {}) {
  const cleanTitle = String(title || 'Untitled Document').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  const pagePart = page ? `, p. ${page}` : '';
  return `${author} (${year}) '${cleanTitle}' [${subject}], King's Own Institute, Sydney${pagePart}.`;
}

export function createJarvisRag({ dbPath }) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true, mode: 0o700 });
  }
  const db = new DatabaseSync(dbPath);
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS rag_docs (
      id TEXT PRIMARY KEY,
      file_path TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL,
      subject TEXT NOT NULL DEFAULT 'GENERAL',
      kind TEXT NOT NULL DEFAULT 'general',
      sha256 TEXT NOT NULL,
      pages INTEGER NOT NULL DEFAULT 1,
      chunks INTEGER NOT NULL DEFAULT 0,
      indexed_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS rag_chunks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      doc_id TEXT NOT NULL,
      page INTEGER NOT NULL DEFAULT 1,
      chunk_idx INTEGER NOT NULL DEFAULT 0,
      text TEXT NOT NULL,
      FOREIGN KEY (doc_id) REFERENCES rag_docs(id) ON DELETE CASCADE
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS rag_chunks_fts USING fts5(
      chunk_id UNINDEXED,
      doc_id UNINDEXED,
      subject,
      title,
      text,
      tokenize = 'porter unicode61'
    );
  `);

  async function indexFile(filePath, { subject = null, kind = null } = {}) {
    const abs = path.resolve(String(filePath));
    if (!fs.existsSync(abs)) throw new Error(`File not found: ${abs}`);
    const stat = fs.statSync(abs);
    if (!stat.isFile()) throw new Error(`Not a file: ${abs}`);
    const sha = createHash('sha256').update(fs.readFileSync(abs)).digest('hex');
    const existing = db.prepare('SELECT id, sha256, chunks FROM rag_docs WHERE file_path = ?').get(abs);
    if (existing && existing.sha256 === sha) {
      return { ok: true, skipped: true, filePath: abs, chunks: existing.chunks };
    }
    const pages = await extractDocumentText(abs);
    const title = path.basename(abs);
    const fullSample = pages.slice(0, 2).map((p) => p.text).join(' ');
    const sub = subject ? String(subject).toUpperCase() : detectSubject(abs, fullSample);
    const knd = kind || detectKind(abs);
    const docId = existing?.id || `doc_${sha.slice(0, 12)}`;

    if (existing) {
      db.prepare('DELETE FROM rag_chunks_fts WHERE doc_id = ?').run(docId);
      db.prepare('DELETE FROM rag_chunks WHERE doc_id = ?').run(docId);
    }

    let chunkCount = 0;
    const insChunk = db.prepare('INSERT INTO rag_chunks (doc_id, page, chunk_idx, text) VALUES (?, ?, ?, ?)');
    const insFts = db.prepare('INSERT INTO rag_chunks_fts (chunk_id, doc_id, subject, title, text) VALUES (?, ?, ?, ?, ?)');
    db.prepare(`
      INSERT INTO rag_docs (id, file_path, title, subject, kind, sha256, pages, chunks, indexed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
      ON CONFLICT(file_path) DO UPDATE SET
        title = excluded.title, subject = excluded.subject, kind = excluded.kind,
        sha256 = excluded.sha256, pages = excluded.pages, indexed_at = excluded.indexed_at
    `).run(docId, abs, title, sub, knd, sha, pages.length, Date.now());

    for (const p of pages) {
      const pieces = chunkText(p.text);
      for (let i = 0; i < pieces.length; i++) {
        const res = insChunk.run(docId, p.page, i, pieces[i]);
        insFts.run(Number(res.lastInsertRowid), docId, sub, title, pieces[i]);
        chunkCount++;
      }
    }
    db.prepare('UPDATE rag_docs SET chunks = ? WHERE id = ?').run(chunkCount, docId);
    return { ok: true, skipped: false, docId, filePath: abs, title, subject: sub, kind: knd, pages: pages.length, chunks: chunkCount };
  }

  async function indexDirectory(dirPath, { maxFiles = 60, recursive = true } = {}) {
    const absDir = path.resolve(String(dirPath));
    if (!fs.existsSync(absDir)) throw new Error(`Directory not found: ${absDir}`);
    const found = [];
    const walk = (d, depth) => {
      if (found.length >= maxFiles || depth > 4) return;
      for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
        if (found.length >= maxFiles) break;
        if (ent.name.startsWith('.') || ent.name === 'node_modules') continue;
        const full = path.join(d, ent.name);
        if (ent.isDirectory() && recursive) walk(full, depth + 1);
        else if (ent.isFile() && SUPPORTED_EXT.has(path.extname(ent.name).toLowerCase())) found.push(full);
      }
    };
    walk(absDir, 0);
    let indexed = 0, skipped = 0, failed = 0;
    for (const f of found) {
      try {
        const r = await indexFile(f);
        if (r.skipped) skipped++; else indexed++;
      } catch { failed++; }
    }
    return { ok: true, directory: absDir, scanned: found.length, indexed, skipped, failed };
  }

  function search(query, { subject = null, limit = 6 } = {}) {
    const tokens = String(query || '')
      .replace(/[^\p{L}\p{N}_]+/gu, ' ')
      .trim()
      .split(/\s+/)
      .filter((w) => w.length >= 2)
      .slice(0, 12);
    if (!tokens.length) return [];
    const ftsQuery = tokens.map((w) => `"${w}"`).join(' OR ');
    const sql = subject
      ? `SELECT c.id, c.page, c.text, d.title, d.file_path, d.subject, d.kind, bm25(rag_chunks_fts) AS rank
         FROM rag_chunks_fts f
         JOIN rag_chunks c ON c.id = f.chunk_id
         JOIN rag_docs d ON d.id = c.doc_id
         WHERE rag_chunks_fts MATCH ? AND UPPER(d.subject) = UPPER(?)
         ORDER BY rank LIMIT ?`
      : `SELECT c.id, c.page, c.text, d.title, d.file_path, d.subject, d.kind, bm25(rag_chunks_fts) AS rank
         FROM rag_chunks_fts f
         JOIN rag_chunks c ON c.id = f.chunk_id
         JOIN rag_docs d ON d.id = c.doc_id
         WHERE rag_chunks_fts MATCH ?
         ORDER BY rank LIMIT ?`;
    const raw = subject
      ? db.prepare(sql).all(ftsQuery, subject, limit * 3)
      : db.prepare(sql).all(ftsQuery, limit * 3);
    return raw
      .map((r) => {
        const weight = SOURCE_PRIORITY[r.kind] ?? 1.0;
        // bm25 is negative (more negative = better match); scale magnitude by source priority
        const score = Math.abs(Number(r.rank) || 0.1) * weight;
        return {
          title: r.title,
          source: `${r.title} (p.${r.page})`,
          filePath: r.file_path,
          subject: r.subject,
          kind: r.kind,
          page: r.page,
          score: Number(score.toFixed(3)),
          snippet: String(r.text || '').slice(0, 420),
          harvardCitation: formatHarvardReference({ title: r.title, subject: r.subject, page: r.page }),
        };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  function listDocs(limit = 30) {
    const cap = Math.max(1, Math.min(100, Number(limit) || 30));
    return db.prepare('SELECT id, file_path AS filePath, title, subject, kind, pages, chunks, indexed_at AS indexedAt FROM rag_docs ORDER BY indexed_at DESC LIMIT ?').all(cap);
  }

  function deleteDoc(id) {
    const docId = String(id || '').trim();
    if (!docId) return false;
    db.prepare('DELETE FROM rag_chunks_fts WHERE doc_id = ?').run(docId);
    db.prepare('DELETE FROM rag_chunks WHERE doc_id = ?').run(docId);
    const info = db.prepare('DELETE FROM rag_docs WHERE id = ?').run(docId);
    return (info?.changes || 0) > 0;
  }

  function stats() {
    const docs = db.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(chunks), 0) AS chunks FROM rag_docs').get();
    const bySubject = db.prepare('SELECT subject, COUNT(*) AS docs FROM rag_docs GROUP BY subject ORDER BY docs DESC').all();
    return { docs: docs?.n || 0, chunks: docs?.chunks || 0, bySubject };
  }

  function close() {
    db.close();
  }

  return { indexFile, indexDirectory, search, listDocs, deleteDoc, stats, close };
}

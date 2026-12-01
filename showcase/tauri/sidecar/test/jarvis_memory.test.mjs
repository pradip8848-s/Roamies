// Tests for JARVIS 12-category encrypted SQLite personal memory. Run: node test/jarvis_memory.test.mjs
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MEMORY_CATEGORIES, containsSecret, createJarvisMemory } from '../jarvis_memory.mjs';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-mem-'));
const dbPath = path.join(tmpDir, 'memory.db');
const key = randomBytes(32);

try {
  const mem = createJarvisMemory({ dbPath, encryptionKey: key });

  // 1. Seed Pradip's default Sydney / KOI / work profile
  const seeded = mem.seedDefaultProfile();
  assert.equal(seeded.seeded, 10);
  assert.equal(mem.seedDefaultProfile().seeded, 0, 'idempotent seed');

  // 2. Recall & search across categories
  const ict = mem.search('ICT301 AI Governance');
  assert.equal(ict.length, 1);
  assert.equal(ict[0].category, 'projects');
  assert.equal(ict[0].confidence, 'confirmed');

  // 3. Verify sensitive categories are ACTUALLY encrypted at rest in SQLite
  const rawDb = new DatabaseSync(dbPath);
  const rawProfile = rawDb.prepare("SELECT content, encrypted FROM memories WHERE category = 'personal_profile' AND key = 'location'").get();
  rawDb.close();
  assert.equal(rawProfile.encrypted, 1);
  assert.ok(rawProfile.content.startsWith('enc:v1:'), 'sensitive record must be AES-256-GCM ciphertext in DB');
  assert.ok(!rawProfile.content.includes('Sydney'), 'plaintext must not appear in encrypted column');

  // 4. Fact vs assumption distinction + edit + delete
  const a = mem.remember({ category: 'assignments_deadlines', key: 'ict274_a1', content: 'ICT274 Assignment 1 draft due next Friday', confidence: 'assumed' });
  assert.equal(a.confidence, 'assumed');
  const updated = mem.update(a.id, { content: 'ICT274 Assignment 1 due 2026-04-17 23:59 AEST', confidence: 'confirmed' });
  assert.equal(updated.confidence, 'confirmed');
  assert.match(updated.content, /2026-04-17/);

  // 5. Secret-scrubbing guard: MUST refuse passwords, API keys, tokens, private keys
  for (const bad of [
    'my password: supersecret123',
    'openai api_key=sk-1234567890abcdefghijklmno',
    'token: ghp_abcdefghijklmnopqrstuvwxyz123456',
    '-----BEGIN RSA PRIVATE KEY-----\nabc',
  ]) {
    assert.ok(containsSecret(bad), `should detect secret: ${bad}`);
    assert.throws(() => mem.remember({ category: 'devices', content: bad }), /Refused: secrets/);
  }

  // 6. Export and delete
  const exp = mem.exportAll();
  assert.equal(exp.categories.length, 12);
  assert.equal(MEMORY_CATEGORIES.length, 12);
  assert.ok(exp.items.length >= 11);
  assert.equal(mem.forget(a.id), true);
  assert.equal(mem.getById(a.id), null);

  mem.close();
  console.log('jarvis memory tests: passed');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

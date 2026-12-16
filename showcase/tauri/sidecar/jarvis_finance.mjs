// JARVIS Personal Finance & Household Management Module (SQLite via Node 22 node:sqlite).
// Default currency: AUD. Integer cents arithmetic for accuracy.
// Strictly read/record/calculate only: NEVER executes payments or financial transfers autonomously.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const DEFAULT_CURRENCY = 'AUD';

export function toCents(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) throw new Error('Amount must be a positive number');
  return Math.round(n * 100);
}

export function formatAud(cents, currency = DEFAULT_CURRENCY) {
  const sign = cents < 0 ? '-' : '';
  return `${sign}${currency} $${(Math.abs(cents) / 100).toFixed(2)}`;
}

export function createJarvisFinance({ dbPath }) {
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
    CREATE TABLE IF NOT EXISTS transactions (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL CHECK (kind IN ('income', 'expense', 'borrow', 'lend', 'repayment', 'shared_expense')),
      amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
      currency TEXT NOT NULL DEFAULT 'AUD',
      category TEXT NOT NULL DEFAULT 'general',
      counterparty TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      occurred_at TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS split_shares (
      id TEXT PRIMARY KEY,
      tx_id TEXT NOT NULL,
      person TEXT NOT NULL,
      share_cents INTEGER NOT NULL CHECK (share_cents > 0),
      paid_by TEXT NOT NULL,
      FOREIGN KEY (tx_id) REFERENCES transactions(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS bill_reminders (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('rent', 'tuition', 'bill', 'credit_card', 'other')),
      amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
      currency TEXT NOT NULL DEFAULT 'AUD',
      due_date TEXT NOT NULL,
      recurrence TEXT NOT NULL DEFAULT 'once',
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid')),
      paid_at TEXT
    );
    CREATE TABLE IF NOT EXISTS savings_goals (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      target_cents INTEGER NOT NULL CHECK (target_cents > 0),
      saved_cents INTEGER NOT NULL DEFAULT 0 CHECK (saved_cents >= 0),
      currency TEXT NOT NULL DEFAULT 'AUD',
      target_date TEXT NOT NULL DEFAULT ''
    );
  `);

  const idOf = (prefix) => `${prefix}_${randomBytes(5).toString('hex')}`;
  const todayIso = () => new Date().toISOString().slice(0, 10);

  function recordTransaction({ kind, amount, currency = DEFAULT_CURRENCY, category = 'general', counterparty = '', description = '', occurredAt = todayIso() }) {
    const allowed = ['income', 'expense', 'borrow', 'lend', 'repayment'];
    if (!allowed.includes(kind)) throw new Error(`Invalid transaction kind: ${kind}`);
    const cents = toCents(amount);
    const id = idOf('tx');
    db.prepare('INSERT INTO transactions (id, kind, amount_cents, currency, category, counterparty, description, occurred_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, kind, cents, currency, String(category), String(counterparty).trim(), String(description).trim(), String(occurredAt), Date.now());
    return db.prepare('SELECT * FROM transactions WHERE id = ?').get(id);
  }

  /** Split a shared household expense equally (or by explicit shares) among participants atomically. */
  function recordSharedExpense({ totalAmount, paidBy = 'Pradip', participants, shares = null, category = 'household', description = '', occurredAt = todayIso(), currency = DEFAULT_CURRENCY }) {
    const totalCents = toCents(totalAmount);
    if (!Array.isArray(participants) || participants.length < 2) {
      throw new Error('Shared expense requires at least 2 participants');
    }

    // Validate and compute all share amounts BEFORE touching the database.
    const shareMap = [];
    if (shares && typeof shares === 'object') {
      let sum = 0;
      for (const p of participants) {
        const c = toCents(shares[p]);
        sum += c;
        shareMap.push([p, c]);
      }
      if (sum !== totalCents) throw new Error(`Shares total (${sum}c) does not match totalAmount (${totalCents}c)`);
    } else {
      const base = Math.floor(totalCents / participants.length);
      let rem = totalCents - base * participants.length;
      for (const p of participants) {
        const extra = rem > 0 ? 1 : 0;
        if (rem > 0) rem--;
        shareMap.push([p, base + extra]);
      }
    }

    const txId = idOf('tx');
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('INSERT INTO transactions (id, kind, amount_cents, currency, category, counterparty, description, occurred_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(txId, 'shared_expense', totalCents, currency, String(category), participants.join(', '), String(description).trim(), String(occurredAt), Date.now());
      const ins = db.prepare('INSERT INTO split_shares (id, tx_id, person, share_cents, paid_by) VALUES (?, ?, ?, ?, ?)');
      for (const [person, shareCents] of shareMap) {
        ins.run(idOf('sp'), txId, person, shareCents, paidBy);
      }
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch {}
      throw err;
    }
    return { txId, totalCents, paidBy, shares: shareMap.map(([person, shareCents]) => ({ person, shareCents })) };
  }

  function deleteTransaction(id) {
    const res = db.prepare('DELETE FROM transactions WHERE id = ?').run(String(id));
    return res.changes > 0;
  }

  /**
   * Compute net repayment balances relative to `me` (default 'Pradip').
   * Positive cents = that person owes `me`. Negative cents = `me` owes that person.
   */
  function balances(me = 'Pradip') {
    const map = new Map();
    const add = (person, delta) => {
      const p = String(person || '').trim();
      if (!p || p.toLowerCase() === me.toLowerCase()) return;
      map.set(p, (map.get(p) ?? 0) + delta);
    };

    for (const s of db.prepare('SELECT person, share_cents, paid_by FROM split_shares').all()) {
      if (s.paid_by.toLowerCase() === me.toLowerCase() && s.person.toLowerCase() !== me.toLowerCase()) {
        add(s.person, s.share_cents);
      } else if (s.person.toLowerCase() === me.toLowerCase() && s.paid_by.toLowerCase() !== me.toLowerCase()) {
        add(s.paid_by, -s.share_cents);
      }
    }

    for (const tx of db.prepare("SELECT kind, amount_cents, counterparty, description FROM transactions WHERE kind IN ('borrow', 'lend', 'repayment')").all()) {
      if (!tx.counterparty) continue;
      if (tx.kind === 'lend') add(tx.counterparty, tx.amount_cents);
      else if (tx.kind === 'borrow') add(tx.counterparty, -tx.amount_cents);
      else if (tx.kind === 'repayment') {
        // Explicit direction: description starting with "to:" means me paid counterparty; otherwise counterparty paid me.
        const paidToThem = /^to:/i.test(tx.description);
        add(tx.counterparty, paidToThem ? tx.amount_cents : -tx.amount_cents);
      }
    }

    const out = {};
    for (const [person, cents] of map.entries()) {
      if (cents !== 0) out[person] = { cents, formatted: formatAud(cents) };
    }
    return out;
  }

  function addBillReminder({ title, kind = 'bill', amount = 0, dueDate, recurrence = 'once', currency = DEFAULT_CURRENCY }) {
    const cents = amount === 0 ? 0 : toCents(amount);
    const id = idOf('bill');
    db.prepare('INSERT INTO bill_reminders (id, title, kind, amount_cents, currency, due_date, recurrence, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, String(title).trim(), kind, cents, currency, String(dueDate), String(recurrence), 'pending');
    return db.prepare('SELECT * FROM bill_reminders WHERE id = ?').get(id);
  }

  function markBillPaid(id, paidAt = todayIso()) {
    const res = db.prepare("UPDATE bill_reminders SET status = 'paid', paid_at = ? WHERE id = ?").run(paidAt, String(id));
    return res.changes > 0;
  }

  function listBills({ status = null } = {}) {
    if (status) return db.prepare('SELECT * FROM bill_reminders WHERE status = ? ORDER BY due_date ASC').all(status);
    return db.prepare('SELECT * FROM bill_reminders ORDER BY due_date ASC').all();
  }

  function upsertSavingsGoal({ name, targetAmount, addSaved = 0, targetDate = '', currency = DEFAULT_CURRENCY }) {
    const targetCents = toCents(targetAmount);
    const addCents = addSaved === 0 ? 0 : toCents(addSaved);
    const existing = db.prepare('SELECT * FROM savings_goals WHERE name = ?').get(String(name).trim());
    if (existing) {
      db.prepare('UPDATE savings_goals SET target_cents = ?, saved_cents = saved_cents + ?, target_date = ? WHERE id = ?')
        .run(targetCents, addCents, String(targetDate || existing.target_date), existing.id);
      return db.prepare('SELECT * FROM savings_goals WHERE id = ?').get(existing.id);
    }
    const id = idOf('goal');
    db.prepare('INSERT INTO savings_goals (id, name, target_cents, saved_cents, currency, target_date) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, String(name).trim(), targetCents, addCents, currency, String(targetDate));
    return db.prepare('SELECT * FROM savings_goals WHERE id = ?').get(id);
  }

  function summary({ month = null } = {}) {
    const txs = month
      ? db.prepare('SELECT * FROM transactions WHERE occurred_at LIKE ? ORDER BY occurred_at DESC').all(`${month}%`)
      : db.prepare('SELECT * FROM transactions ORDER BY occurred_at DESC').all();
    let incomeCents = 0;
    let expenseCents = 0;
    for (const t of txs) {
      if (t.kind === 'income') incomeCents += t.amount_cents;
      else if (t.kind === 'expense' || t.kind === 'shared_expense') expenseCents += t.amount_cents;
    }
    return {
      currency: DEFAULT_CURRENCY,
      incomeCents,
      expenseCents,
      netCents: incomeCents - expenseCents,
      formatted: {
        income: formatAud(incomeCents),
        expense: formatAud(expenseCents),
        net: formatAud(incomeCents - expenseCents),
      },
      balances: balances(),
      pendingBills: listBills({ status: 'pending' }),
      goals: db.prepare('SELECT * FROM savings_goals ORDER BY name ASC').all(),
      transactionCount: txs.length,
    };
  }

  function listTransactions({ limit = 15 } = {}) {
    const cap = Math.max(1, Math.min(100, Number(limit) || 15));
    return db.prepare('SELECT id, kind, amount_cents AS amountCents, currency, category, description, occurred_at AS occurredAt FROM transactions ORDER BY occurred_at DESC LIMIT ?').all(cap)
      .map((t) => ({ ...t, formatted: formatAud(t.amountCents) }));
  }

  function upcomingBills(days = 14) {
    const all = listBills({ status: 'pending' });
    const horizon = Date.now() + Math.max(1, Number(days) || 14) * 86_400_000;
    return all.filter((b) => {
      if (!b.due_date) return true;
      const ts = Date.parse(b.due_date);
      return !Number.isFinite(ts) || ts <= horizon;
    }).map((b) => ({
      id: b.id,
      title: b.title,
      amountCents: b.amount_cents,
      amount: (b.amount_cents / 100).toFixed(2),
      formatted: formatAud(b.amount_cents),
      dueDate: b.due_date,
      status: b.status,
    }));
  }

  function close() {
    db.close();
  }

  return {
    recordTransaction,
    recordSharedExpense,
    deleteTransaction,
    listTransactions,
    balances,
    addBillReminder,
    markBillPaid,
    listBills,
    upcomingBills,
    upsertSavingsGoal,
    summary,
    close,
  };
}

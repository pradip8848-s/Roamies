// Tests for JARVIS AUD Personal Finance & Household Splitting module.
import assert from 'node:assert/strict';
import { createJarvisFinance, formatAud } from '../jarvis_finance.mjs';

const fin = createJarvisFinance({ dbPath: ':memory:' });

// 1. Income & expenditure tracking (AUD)
fin.recordTransaction({ kind: 'income', amount: 1450.5, category: 'chef_wages', description: 'Weekly chef shift', occurredAt: '2026-11-28' });
fin.recordTransaction({ kind: 'expense', amount: 320, category: 'rent', description: 'Weekly rent', occurredAt: '2026-11-29' });

// 2. Shared household expense split equally across 3 housemates
fin.recordSharedExpense({
  totalAmount: 150,
  paidBy: 'Pradip',
  participants: ['Pradip', 'Aarav', 'Bikash'],
  category: 'groceries',
  description: 'Coles weekly groceries',
  occurredAt: '2026-11-29',
});

// 3. Lending & explicit repayment (never assumed)
fin.recordTransaction({ kind: 'lend', amount: 40, counterparty: 'Aarav', description: 'Opal card top-up', occurredAt: '2026-11-29' });
let bal = fin.balances('Pradip');
assert.equal(bal.Aarav.cents, 9000, 'Aarav owes $50 groceries + $40 lent = $90');
assert.equal(bal.Bikash.cents, 5000, 'Bikash owes $50 groceries');

fin.recordTransaction({ kind: 'repayment', amount: 50, counterparty: 'Aarav', description: 'PayID groceries', occurredAt: '2026-11-30' });
bal = fin.balances('Pradip');
assert.equal(bal.Aarav.cents, 4000, 'After $50 repayment, Aarav owes $40');

// 4. Bills & savings goals
const bill = fin.addBillReminder({ title: 'KOI Tuition Instalment', kind: 'tuition', amount: 2200, dueDate: '2026-12-15' });
const cc = fin.addBillReminder({ title: 'CommBank Credit Card', kind: 'credit_card', amount: 480.25, dueDate: '2026-12-10', recurrence: 'monthly' });
assert.equal(fin.listBills({ status: 'pending' }).length, 2);
assert.equal(fin.markBillPaid(cc.id, '2026-12-01'), true);
assert.equal(fin.listBills({ status: 'pending' }).length, 1);
assert.equal(fin.listBills({ status: 'pending' })[0].id, bill.id);

const goal = fin.upsertSavingsGoal({ name: 'Emergency Fund', targetAmount: 5000, addSaved: 1200, targetDate: '2027-06-30' });
assert.equal(goal.saved_cents, 120000);

const s = fin.summary({ month: '2026-11' });
assert.equal(s.currency, 'AUD');
assert.equal(s.incomeCents, 145050);
assert.equal(s.expenseCents, 47000); // $320 + $150 shared
assert.equal(formatAud(s.netCents), 'AUD $980.50');

fin.close();
console.log('jarvis finance tests: passed');

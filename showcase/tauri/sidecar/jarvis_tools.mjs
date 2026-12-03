// JARVIS tool definitions for the live sidecar agent (memory, AUD personal finance, KOI academic documents).
// Kept modular so sidecar/tools.mjs stays clean and every write still passes safety.mjs checks.
import { z } from 'zod';
import { MEMORY_CATEGORIES } from './jarvis_memory.mjs';
import { generateDocx, generatePdf, generatePptx, generateXlsx } from './jarvis_docs.mjs';
import { createEdgeBrowserTools } from './jarvis_browser_tools.mjs';

export function createJarvisTools({ jarvisMemory, jarvisFinance, checkWritePath, edgeBridge, ask, isYes, onVisibleTarget, onExternalRead = null, requireTaintApproval = null }) {
  const tools = [];

  if (jarvisMemory) {
    tools.push(
      {
        name: 'jarvis_remember',
        description: `Save or update a personal memory in Pradip's encrypted 12-category SQLite memory (${MEMORY_CATEGORIES.join(', ')}). Never store passwords, tokens, or private keys.`,
        parameters: z.object({
          category: z.enum(MEMORY_CATEGORIES),
          key: z.string().optional().default(''),
          content: z.string().min(1),
          confidence: z.enum(['confirmed', 'assumed']).optional().default('confirmed'),
          sensitive: z.boolean().optional().default(false),
        }),
        async execute(args) {
          const item = jarvisMemory.remember(args);
          return JSON.stringify({ ok: true, item });
        },
      },
      {
        name: 'jarvis_recall',
        description: "Search or list Pradip's stored personal memories by query and/or category.",
        parameters: z.object({
          query: z.string().optional().default(''),
          category: z.enum(MEMORY_CATEGORIES).optional(),
        }),
        async execute({ query, category }) {
          const items = jarvisMemory.search(query, { category: category ?? null });
          return JSON.stringify({ count: items.length, items });
        },
      },
      {
        name: 'jarvis_forget',
        description: 'Delete a specific stored personal memory by its id.',
        parameters: z.object({ id: z.string().min(1) }),
        async execute({ id }) {
          return JSON.stringify({ ok: jarvisMemory.forget(id), id });
        },
      },
    );
  }

  if (jarvisFinance) {
    tools.push(
      {
        name: 'jarvis_finance_record',
        description: 'Record an AUD income, expense, borrow, lend, or repayment transaction. Never invent transactions or assume repayments.',
        parameters: z.object({
          kind: z.enum(['income', 'expense', 'borrow', 'lend', 'repayment']),
          amount: z.number().positive(),
          category: z.string().optional().default('general'),
          counterparty: z.string().optional().default(''),
          description: z.string().optional().default(''),
          occurredAt: z.string().optional(),
        }),
        async execute(args) {
          return JSON.stringify({ ok: true, transaction: jarvisFinance.recordTransaction(args) });
        },
      },
      {
        name: 'jarvis_finance_split',
        description: 'Split a shared household AUD expense across participants and update individual repayment balances.',
        parameters: z.object({
          totalAmount: z.number().positive(),
          paidBy: z.string().optional().default('Pradip'),
          participants: z.array(z.string().min(1)).min(2),
          category: z.string().optional().default('household'),
          description: z.string().optional().default(''),
          occurredAt: z.string().optional(),
        }),
        async execute(args) {
          return JSON.stringify({ ok: true, split: jarvisFinance.recordSharedExpense(args) });
        },
      },
      {
        name: 'jarvis_finance_summary',
        description: 'Get AUD income/expense totals, household repayment balances, pending bills, and savings goals.',
        parameters: z.object({ month: z.string().optional() }),
        async execute({ month }) {
          return JSON.stringify(jarvisFinance.summary({ month: month ?? null }));
        },
      },
      {
        name: 'jarvis_finance_bill',
        description: 'Add a rent, tuition, bill, or credit card repayment reminder in AUD.',
        parameters: z.object({
          title: z.string().min(1),
          kind: z.enum(['rent', 'tuition', 'bill', 'credit_card', 'other']).optional().default('bill'),
          amount: z.number().min(0).optional().default(0),
          dueDate: z.string().min(4),
          recurrence: z.string().optional().default('once'),
        }),
        async execute(args) {
          return JSON.stringify({ ok: true, bill: jarvisFinance.addBillReminder(args) });
        },
      },
    );
  }

  tools.push({
    name: 'jarvis_generate_document',
    description: 'Generate a real formatted DOCX, PDF, XLSX, or PPTX file (with KOI headers/footers and Harvard referencing for academic DOCX). Never fabricate references.',
    parameters: z.object({
      format: z.enum(['docx', 'pdf', 'xlsx', 'pptx']),
      filePath: z.string().min(1),
      subjectCode: z.string().optional().default('ICT301'),
      title: z.string().optional().default('Document'),
      sections: z.array(z.object({
        heading: z.string().optional(),
        question: z.string().optional(),
        paragraphs: z.array(z.string()).optional(),
      })).optional().default([]),
      references: z.array(z.union([
        z.string(),
        z.object({ author: z.string(), year: z.union([z.string(), z.number()]), title: z.string(), source: z.string().optional(), url: z.string().optional() }),
      ])).optional().default([]),
      lines: z.array(z.string()).optional().default([]),
      sheetName: z.string().optional().default('Sheet1'),
      rows: z.array(z.array(z.union([z.string(), z.number()]))).optional().default([]),
      slides: z.array(z.object({ title: z.string(), bullets: z.array(z.string()).optional() })).optional().default([]),
    }),
    async execute(args) {
      const safePath = await checkWritePath(args.filePath);
      if (args.format === 'docx') return JSON.stringify(generateDocx({ ...args, filePath: safePath }));
      if (args.format === 'pdf') return JSON.stringify(generatePdf({ ...args, filePath: safePath }));
      if (args.format === 'xlsx') return JSON.stringify(generateXlsx({ ...args, filePath: safePath }));
      return JSON.stringify(generatePptx({ ...args, filePath: safePath }));
    },
  });

  if (edgeBridge) {
    tools.push(...createEdgeBrowserTools({ edgeBridge, ask, isYes, onVisibleTarget, onExternalRead, requireTaintApproval }));
  }

  return tools;
}

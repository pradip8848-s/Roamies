// Tests for JARVIS DOCX, PDF, XLSX, PPTX academic document generator.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { formatHarvardReference, generateDocx, generatePdf, generatePptx, generateXlsx } from '../jarvis_docs.mjs';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-docs-'));

try {
  // 1. Harvard referencing rejects incomplete/fabricated refs
  assert.throws(() => formatHarvardReference({ author: 'Smith' }), /requires real author, year, and title/);
  const ref = formatHarvardReference({ author: 'Stallings, W.', year: 2022, title: 'Computer Organization and Architecture', source: '11th edn. Pearson' });
  assert.match(ref, /Stallings, W\. \(2022\)/);

  // 2. DOCX (KOI headers/footers, valid ZIP signature PK\x03\x04)
  const docxPath = path.join(tmpDir, 'ICT301_Proposal.docx');
  const d = generateDocx({
    filePath: docxPath,
    subjectCode: 'ICT301',
    title: 'AI Governance Australia Membership Comparison Dashboard',
    studentName: 'Pradip',
    sections: [{ heading: '1. Project Scope', question: 'Q1. What problem does the dashboard solve?', paragraphs: ['It compares membership tiers transparently.'] }],
    references: [{ author: 'AI Governance Australia', year: 2026, title: 'Membership Guide' }],
  });
  assert.ok(d.bytes > 500);
  const docxBuf = fs.readFileSync(docxPath);
  assert.equal(docxBuf[0], 0x50); // 'P'
  assert.equal(docxBuf[1], 0x4b); // 'K'

  // 3. PDF (valid %PDF-1.4 header + %%EOF)
  const pdfPath = path.join(tmpDir, 'ICT303_Notes.pdf');
  const p = generatePdf({ filePath: pdfPath, title: 'ICT303 Ethics Summary', lines: ['Professional ethics in computing at KOI.'] });
  assert.ok(p.bytes > 200);
  const pdfText = fs.readFileSync(pdfPath, 'utf8');
  assert.ok(pdfText.startsWith('%PDF-1.4'));
  assert.ok(pdfText.trimEnd().endsWith('%%EOF'));

  // 4. XLSX
  const xlsxPath = path.join(tmpDir, 'Budget_AUD.xlsx');
  const x = generateXlsx({ filePath: xlsxPath, sheetName: 'Budget', rows: [['Item', 'AUD'], ['Rent', 320], ['Groceries', 150]] });
  assert.ok(x.bytes > 300);
  assert.equal(fs.readFileSync(xlsxPath)[0], 0x50);

  // 5. PPTX
  const pptxPath = path.join(tmpDir, 'ICT301_Pitch.pptx');
  const pt = generatePptx({ filePath: pptxPath, slides: [{ title: 'AI Governance Australia', bullets: ['Membership comparison', 'Built by Pradip & team'] }] });
  assert.ok(pt.bytes > 300);
  assert.equal(fs.readFileSync(pptxPath)[0], 0x50);

  console.log('jarvis docs tests: passed');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { runPipeline } from '../src/pipeline';
import { ReceiptStore } from '../src/store/store';
import type { Receipt } from '../src/store/receipt';
import { ingestPdf, type IngestedDoc } from '../src/ingest/ingest';
import { naiveBaseline } from '../scripts/baseline';
import { quoteInDocument, scoreDoc, type AnswerKey } from '../scripts/score-lib';

const base = 'benchmark/seeded/SEEDED-SYNTHETIC-contradictions';
const key = JSON.parse(readFileSync(`${base}.key.json`, 'utf8')) as AnswerKey;
const bytes = new Uint8Array(readFileSync(`${base}.pdf`));

async function pipelineReceipts(): Promise<{ doc: IngestedDoc; receipts: Receipt[] }> {
  const s = new ReceiptStore();
  const r = await runPipeline(bytes, s);
  if (!r.ok) throw new Error('rejected');
  return { doc: r.doc, receipts: s.entries().map((e) => e.receipt) };
}

describe('scoring', () => {
  it('pipeline: 12 of 12 planted contradictions, 0 decoy false positives, gate passes', async () => {
    const { doc, receipts } = await pipelineReceipts();
    const s = scoreDoc(doc, key, receipts);
    expect(s).toMatchObject({ planted: 12, planted_found: 12, decoy_false_contradictions: 0, unplanted_contradiction_pairs: 0, gate_failed: 0, quotable: 24, covered: 24 });
  });
  it('baseline finds no contradictions and is scored the same way', async () => {
    const ing = await ingestPdf(bytes);
    if (!ing.ok) throw new Error('rejected');
    const s = scoreDoc(ing.doc, key, naiveBaseline(ing.doc));
    expect(s.planted_found).toBe(0);
    expect(s.planted).toBe(12);
  });
  it('gate fails for a fabricated quote, a wrong line range, and a missing receipt location', async () => {
    const { doc, receipts } = await pipelineReceipts();
    const bad: Receipt[] = [
      ...receipts,
      { field_type: 'assessment_weight', value: '99%', quote_text: 'Midterm exam is worth 99% of the final grade.', page: 1, line_range: [5, 5], status: 'VERIFIED' },
      { field_type: 'assessment_weight', value: '30%', quote_text: 'Midterm exam is worth 30% of the final grade.', page: 1, line_range: [6, 6], status: 'VERIFIED' },
      { field_type: 'assessment_weight', value: '30%', quote_text: 'Midterm exam is worth 30% of the final grade.', page: 9, line_range: [5, 5], status: 'VERIFIED' },
    ];
    const s = scoreDoc(doc, key, bad);
    expect(s.gate_failed).toBe(3);
  });
  it('gate applies to the counterpart of a contradiction too', async () => {
    const { doc } = await pipelineReceipts();
    const r: Receipt = {
      field_type: 'topic', value: 'A', quote_text: 'Week 3 topic: Sampling methods.', page: 3, line_range: [3, 3], status: 'CONTRADICTED',
      counterpart: { value: 'B', quote_text: 'Week 3 topic: Invented.', page: 4, line_range: [12, 12] },
    };
    expect(scoreDoc(doc, key, [r]).gate_failed).toBe(1);
  });
  it('gate does not normalise: curly quotes or case changes fail', () => {
    const doc: IngestedDoc = { sha256: 'd'.repeat(64), pages: [{ page: 1, text_empty: false, lines: [{ n: 1, text: "Dr. O'Neil" }] }] };
    expect(quoteInDocument(doc, { value: 'x', quote_text: "Dr. O'Neil", page: 1, line_range: [1, 1] })).toBe(true);
    expect(quoteInDocument(doc, { value: 'x', quote_text: 'Dr. O\u2019Neil', page: 1, line_range: [1, 1] })).toBe(false);
    expect(quoteInDocument(doc, { value: 'x', quote_text: "dr. O'Neil", page: 1, line_range: [1, 1] })).toBe(false);
  });
  it('counts are consistent: missed + covered = quotable', async () => {
    const { doc, receipts } = await pipelineReceipts();
    const s = scoreDoc(doc, key, receipts.filter((r) => r.status !== 'CONTRADICTED'));
    expect(s.covered + s.missed.length).toBe(s.quotable);
    expect(s.planted_found).toBe(0);
  });
});

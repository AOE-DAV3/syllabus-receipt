import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { runPipeline, type PipelineResult } from '../src/pipeline';
import { ReceiptStore } from '../src/store/store';
import { extractCandidates } from '../src/extract/extract';
import type { IngestedDoc } from '../src/ingest/ingest';

async function run(name: string) {
  const res = await runPipeline(new Uint8Array(readFileSync(`tests/fixtures/REAL-LAYOUT-SYNTHETIC-${name}.pdf`)), new ReceiptStore());
  if (!res.ok) throw new Error(res.detail);
  return (res as Extract<PipelineResult, { ok: true }>).units.filter((u) => u.candidate.field_type === 'assessment_weight');
}
const docOf = (lines: string[]): IngestedDoc => ({ pages: [{ page: 1, text_empty: false, lines: lines.map((text, i) => ({ n: i + 1, text })) }] }) as unknown as IngestedDoc;
const verifiedQuotes = (lines: string[]) =>
  extractCandidates(docOf(lines)).filter((c) => c.field_type === 'assessment_weight' && c.proposal).map((c) => c.proposal!.quote_text);
const unlabelled = (lines: string[]) =>
  extractCandidates(docOf(lines)).filter((c) => c.abstain?.reason === 'UNLABELLED_VALUE').length;

describe('label line then percent line', () => {
  it('verifies each label with its own percent, quote holds label and value', async () => {
    const w = await run('label-window');
    const ok = w.filter((u) => u.candidate.proposal);
    expect(ok.map((u) => u.candidate.proposal!.quote_text).sort()).toEqual([
      'FINAL EXAM 30 percent',
      'Homework : 20 percent',
      'LABORATORY REPORTS: 20 percent',
      'Participation 10%',
      'Project Demo: 15 percent',
      'QUIZ GRADE 5 percent',
    ]);
    for (const u of ok) {
      expect(u.first.status).toBe('VERIFIED');
      expect(u.candidate.proposal!.quote_text).toContain(u.candidate.proposal!.value);
      expect(u.candidate.proposal!.quote_text).toMatch(/[A-Za-z]{4}/);
    }
    expect(w.some((u) => u.candidate.abstain?.reason === 'UNLABELLED_VALUE')).toBe(false);
  });

  it('weight-word label without a heading is a label', () => {
    expect(verifiedQuotes(['Course notes', 'Final Exam Weight:', '30 percent'])).toEqual(['Final Exam Weight: 30 percent']);
    expect(verifiedQuotes(['Course notes', 'FINAL EXAM GRADE', '30 percent'])).toEqual(['FINAL EXAM GRADE 30 percent']);
  });

  it('a section heading is not a label', () => {
    expect(verifiedQuotes(['Course notes', 'Grading and Assessment of Exams', '30 percent'])).toEqual([]);
    expect(unlabelled(['Course notes', 'Grading and Assessment of Exams', '30 percent'])).toBe(1);
  });

  it('two stacked labels: the percent goes to the line directly above, the earlier label gets no weight', async () => {
    const w = await run('label-window-gap');
    const q = w.filter((u) => u.candidate.proposal).map((u) => u.candidate.proposal!.quote_text);
    expect(q).toEqual(['MIDTERM EXAM 30 percent']);
    expect(q.some((x) => (x ?? '').includes('FINAL'))).toBe(false);
  });

  it('a blank-line gap keeps the percent unlabelled and refused', () => {
    const lines = ['Course notes', 'FINAL EXAM', '', '30 percent'];
    expect(verifiedQuotes(lines)).toEqual([]);
    expect(unlabelled(lines)).toBe(1);
  });

  it('an unrelated line between label and percent does not attach the label', () => {
    expect(verifiedQuotes(['Course notes', 'FINAL EXAM', 'Held in the main hall.', '30 percent'])).toEqual([]);
  });

  it('refused receipts carry no quote or location', async () => {
    const res = await runPipeline(new Uint8Array(readFileSync('tests/fixtures/REAL-LAYOUT-SYNTHETIC-label-window-gap.pdf')), new ReceiptStore());
    if (!res.ok) throw new Error(res.detail);
    for (const u of (res as Extract<PipelineResult, { ok: true }>).units) {
      if (u.first.status === 'REFUSED') expect(u.first).toMatchObject({ quote_text: null, page: null, line_range: null });
    }
  });
});

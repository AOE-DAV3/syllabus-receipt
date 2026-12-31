import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { runPipeline, type PipelineResult, type Unit } from '../src/pipeline';
import { ReceiptStore } from '../src/store/store';
import { extractCandidates, type Candidate } from '../src/extract/extract';
import type { Evidence } from '../src/store/receipt';
import type { IngestedDoc } from '../src/ingest/ingest';

type Ok = Extract<PipelineResult, { ok: true }>;

async function run(): Promise<{ res: Ok; store: ReceiptStore }> {
  const store = new ReceiptStore();
  const res = await runPipeline(new Uint8Array(readFileSync('tests/fixtures/REAL-LAYOUT-SYNTHETIC-columns-assessment.pdf')), store);
  if (!res.ok) throw new Error(res.detail);
  return { res: res as Ok, store };
}
const onPage = (res: Ok, page: number): Unit[] => res.units.filter((u) => u.candidate.page === page);
const quote = (u: Unit): string | null => (u.first.status === 'REFUSED' ? null : (u.first as Evidence).quote_text);
const quotes = (us: Unit[]): string[] => us.map(quote).filter((q): q is string => q !== null).sort();
const refusedAmbiguous = (us: Unit[]): boolean => us.every((u) => u.first.status === 'REFUSED' && u.first.reason === 'AMBIGUOUS' && u.first.quote_text === null && u.first.page === null && u.first.line_range === null);

describe('column-layout assessment fixture', () => {
  it('attempts fields on every page with an assessment table, and the invariant holds', async () => {
    const { res } = await run();
    for (const p of [1, 2, 3, 4, 5]) expect(onPage(res, p).length).toBeGreaterThan(0);
    expect(res.counts.attempted).toBeGreaterThan(0);
    expect(res.counts.verified + res.counts.contradicted + res.counts.refused).toBe(res.counts.attempted);
    expect(res.reconciliation.ok).toBe(true);
  });

  it('page 1, cells on one line under a header: weights and dates verify with their own label only', async () => {
    const { res } = await run();
    const us = onPage(res, 1);
    expect(quotes(us)).toEqual([
      'Final Exam 60%', 'Final Exam 60% May 5', 'Midterm Exam 30%', 'Midterm Exam 30% April 7', 'Quiz 1 10%', 'Quiz 1 10% March 3',
    ]);
    // The header row ("Assessment Weight Due") must never become a label.
    expect(quotes(us).filter((q) => /Assessment|Weight/.test(q))).toEqual([]);
    for (const u of us) expect(u.first.status).toBe('VERIFIED');
  });

  it('page 2, label block then weight block then date block: every item is attempted and refused AMBIGUOUS, none paired', async () => {
    const { res } = await run();
    const us = onPage(res, 2);
    expect(us.length).toBe(9); // 3 labels + 3 weights + 3 dates
    expect(refusedAmbiguous(us)).toBe(true);
    for (const u of us) expect(u.candidate.abstain?.scope).toMatch(/column pairing was not contiguous/);
  });

  it('page 3, weight block first: same refusal, labels after the percent block are attempted too', async () => {
    const { res } = await run();
    const us = onPage(res, 3);
    expect(us.length).toBe(9);
    expect(refusedAmbiguous(us)).toBe(true);
    expect(us.filter((u) => u.candidate.field_type === 'assessment_weight').length).toBe(6);
  });

  it('page 4, label / weight / date on separate lines under header cells: each row verifies with its own label', async () => {
    const { res } = await run();
    const us = onPage(res, 4);
    expect(quotes(us)).toEqual([
      'Quiz 5 5%', 'Quiz 5 5% August 4', 'Test 5 35%', 'Test 5 35% August 11', 'Test 6 60%', 'Test 6 60% August 18',
    ]);
    for (const u of us) expect(u.first.status).toBe('VERIFIED');
  });

  it('page 5, rows then a date column: dates are refused AMBIGUOUS and no date is attached to the last row', async () => {
    const { res } = await run();
    const dates = onPage(res, 5).filter((u) => u.candidate.field_type === 'due_date');
    expect(dates.length).toBe(3);
    expect(refusedAmbiguous(dates)).toBe(true);
  });

  it('page 6, two weekly-schedule columns on one line: refused, no topic value mixes both columns', async () => {
    const { res } = await run();
    const us = onPage(res, 6);
    expect(us.length).toBe(3);
    expect(refusedAmbiguous(us)).toBe(true);
  });

  it('page 7, one column after the other: topics verify one per line', async () => {
    const { res } = await run();
    const us = onPage(res, 7);
    expect(us.length).toBe(6);
    for (const u of us) expect(u.first.status).toBe('VERIFIED');
  });

  it('never attaches a value to the wrong label anywhere in the fixture', async () => {
    const { res, store } = await run();
    for (const u of res.units) {
      const q = quote(u);
      if (q === null) continue;
      // A verified quote names at most one assessment label: Quiz|Test|Midterm|Final.
      expect(new Set(q.match(/\b(?:Quiz|Test|Midterm|Final)\b/g) ?? []).size).toBeLessThanOrEqual(1);
    }
    expect(store.entries().filter((e) => e.receipt.status === 'CONTRADICTED')).toEqual([]);
  });
});

function docOf(lines: string[]): IngestedDoc {
  return { pages: [{ page: 1, text_empty: false, lines: lines.map((text, i) => ({ n: i + 1, text })) }] } as unknown as IngestedDoc;
}
// Fix 4: extractCandidates also appends FIELD_ABSENT refusals (a quiz label with no date, for instance). These tests
// pin the column pairing rules, so they look at the pattern-matched candidates only; see tests/field-absent.test.ts.
const cands = (lines: string[]): Candidate[] => extractCandidates(docOf(lines)).filter((c) => c.abstain?.reason !== 'FIELD_ABSENT');
const describeC = (c: Candidate): string => (c.proposal ? `P:${c.proposal.quote_text}` : `A:${c.abstain!.reason}:${c.abstain!.value}`);

describe('column pairing rules', () => {
  it('a mismatch of label and percent counts never pairs by position', () => {
    const c = cands(['Grading', 'Quiz 1', 'Test 1', 'Test 2', '10%', '20%']);
    expect(c.filter((x) => x.proposal)).toEqual([]);
    expect(c.length).toBe(5); // three labels, two percents
    expect(c.every((x) => x.abstain?.reason === 'AMBIGUOUS')).toBe(true);
    expect(c.some((x) => /3 labels but 2 percentages/.test(x.abstain!.scope))).toBe(true);
  });

  it('equal counts with labels first are still refused (the span from label k to percent k carries other labels)', () => {
    const c = cands(['Grading', 'Quiz 1', 'Test 1', '10%', '20%']);
    expect(c.filter((x) => x.proposal)).toEqual([]);
    expect(c.map(describeC).sort()).toEqual(['A:AMBIGUOUS:10%', 'A:AMBIGUOUS:20%', 'A:AMBIGUOUS:Quiz 1', 'A:AMBIGUOUS:Test 1']);
  });

  it('a lone label directly before a lone percent still pairs exactly', () => {
    const c = cands(['Grading', 'Quiz 1', '10%']);
    expect(c.map(describeC)).toEqual(['P:Quiz 1 10%']);
  });

  it('header cells on separate lines open a grading context for rows below', () => {
    const c = cands(['Item', 'Worth', 'Due', 'Quiz 1 10%']);
    expect(c.map(describeC)).toEqual(['P:Quiz 1 10%']);
  });

  it('a header line is never joined into a date quote or used as a label', () => {
    const c = cands(['Component Worth Due', 'Quiz 1 10% March 3']);
    expect(c.map(describeC).sort()).toEqual(['P:Quiz 1 10%', 'P:Quiz 1 10% March 3']);
  });

  it('a date after two stacked rows is not attached to the last row', () => {
    const c = cands(['Grading', 'Quiz 1 10%', 'Test 1 30%', 'March 3']);
    expect(c.filter((x) => x.field_type === 'due_date')).toEqual([]);
  });

  it('a date line after a row whose label is not an exam-type name is not attached', () => {
    const c = cands(['Grading', 'Lab Report', '10%', 'March 3']);
    expect(c.filter((x) => x.field_type === 'due_date')).toEqual([]);
  });

  it('a date-only line after a lone label/percent pair attaches to that label', () => {
    const c = cands(['Grading', 'Test 1', '30%', 'March 3']);
    expect(c.map(describeC).sort()).toEqual(['P:Test 1 30%', 'P:Test 1 30% March 3']);
  });

  it('letter grades are not read as labels of a block', () => {
    const c = cands(['Grading scale', 'A', 'B', '90%', '80%']);
    expect(c.every((x) => x.abstain === undefined || !/^[AB]$/.test(x.abstain.value ?? ''))).toBe(true);
  });
});

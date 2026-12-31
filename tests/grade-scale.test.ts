import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { runPipeline, type PipelineResult } from '../src/pipeline';
import { ReceiptStore } from '../src/store/store';
import { extractCandidates } from '../src/extract/extract';
import { parseWeight } from '../src/contradiction/parse';
import type { IngestedDoc } from '../src/ingest/ingest';

const LETTER_OR_TOTAL = /^(?:[A-F][+-]?|Total|Cumulative|Overall)\b/;

function docOf(lines: string[]): IngestedDoc {
  return {
    pages: [{ page: 1, text_empty: false, lines: lines.map((text, i) => ({ n: i + 1, text })) }],
  } as unknown as IngestedDoc;
}
const weightsOf = (lines: string[]) => extractCandidates(docOf(lines)).filter((c) => c.field_type === 'assessment_weight');
const quotes = (lines: string[]) => weightsOf(lines).map((c) => c.proposal?.quote_text ?? `(refused ${c.abstain?.value})`);

describe('grade scale fixture', () => {
  it('verifies the four real weights and carries no letter, Total, Cumulative or Overall unit, and no contradiction', async () => {
    const store = new ReceiptStore();
    const res = await runPipeline(new Uint8Array(readFileSync('tests/fixtures/REAL-LAYOUT-SYNTHETIC-gradescale.pdf')), store);
    if (!res.ok) throw new Error(res.detail);
    const ok = res as Extract<PipelineResult, { ok: true }>;
    const w = ok.units.filter((u) => u.candidate.field_type === 'assessment_weight');
    const texts = w.map((u) => u.candidate.proposal?.quote_text ?? '');
    expect(texts.sort()).toEqual(['Final 30%', 'Homework 20%', 'Midterm 40%', 'Quizzes 10%']);
    for (const u of w) expect(u.first.status).toBe('VERIFIED');
    expect(ok.units.filter((u) => LETTER_OR_TOTAL.test(JSON.stringify(u.candidate.proposal?.quote_text ?? '').slice(1)))).toEqual([]);
    expect(ok.counts.contradicted).toBe(0);
    expect(store.entries().filter((e) => e.receipt.status === 'CONTRADICTED')).toEqual([]);
    expect(ok.counts.verified + ok.counts.contradicted + ok.counts.refused).toBe(ok.counts.attempted);
  });
});

describe('grade scale and total exclusion', () => {
  it.each([
    ['letter grade with a range', ['Grading', 'A 93-100%']],
    ['signed letter, table form', ['Grading', 'A- 90%']],
    ['signed letter with plus', ['Grading', 'B+ 87%']],
    ['letter then colon', ['Grading', 'A: 90%']],
    ['letter with and above', ['Grading', 'A: 90% and above']],
    ['letter with or above', ['Grading', 'C 70% or above']],
    ['letter line then percent line', ['Grading', 'B', '83%']],
    ['letter with number then range', ['Grading', 'A 90 - 100%']],
    ['Total row', ['Grading', 'Total 100%']],
    ['Total with colon', ['Grading', 'Total: 100%']],
    ['Cumulative row', ['Grading', 'Cumulative 60%']],
    ['Overall row', ['Grading', 'Overall 100%']],
    ['Grand total', ['Grading', 'Grand Total 100%']],
    ['percent range with spaces', ['Grading', 'Satisfactory 90% - 100%']],
    ['comparator before', ['Grading', 'Honours >= 85%']],
    ['at least', ['Grading', 'Honours at least 85%']],
    ['scale word on line', ['Grading', 'Pass cutoff 50%']],
    ['label under a scale heading', ['Grading scale', 'Distinction 80%']],
    ['sentence form', ['Grading', 'A is worth 90%.']],
  ])('does not attempt: %s', (_n, lines) => {
    expect(quotes(lines)).toEqual([]);
  });

  it('still attempts real weights, including a label that is merely lettered', () => {
    expect(quotes(['Grading', 'Quizzes 10%'])).toEqual(['Quizzes 10%']);
    expect(quotes(['Grading', 'Lab A 10%'])).toEqual(['Lab A 10%']);
    expect(quotes(['Grading', 'Section A: 15%'])).toEqual(['Section A: 15%']);
    expect(quotes(['Grading', 'Total quizzes 20%'])).toEqual(['Total quizzes 20%']);
    expect(quotes(['Grading', 'A quiz 5%'])).toEqual(['A quiz 5%']);
    expect(quotes(['Grading scale', 'Midterm 40%'])).toEqual(['Midterm 40%']);
    expect(quotes(['Grading', 'The final exam is worth 30% of your overall grade.'])).toHaveLength(1);
  });

  it('parseWeight gives no identity to scale rows, so they never contradict', () => {
    for (const q of ['A 90%', 'A- 90%', 'B+: 87%', 'Total 100%', 'Cumulative 60%', 'A 93-100%', 'C 70% or above']) expect(parseWeight(q)).toBeNull();
    expect(parseWeight('Midterm 40%')).toMatchObject({ label: 'midterm exam', number: 40 });
    expect(parseWeight('Lab A 10%')).toMatchObject({ label: 'lab a', number: 10 });
  });
});

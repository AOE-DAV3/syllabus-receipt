import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { runPipeline, type PipelineResult } from '../src/pipeline';
import { ReceiptStore } from '../src/store/store';
import { extractCandidates } from '../src/extract/extract';
import { parseWeight } from '../src/contradiction/parse';
import type { IngestedDoc } from '../src/ingest/ingest';

function docOf(lines: string[]): IngestedDoc {
  return { pages: [{ page: 1, text_empty: false, lines: lines.map((text, i) => ({ n: i + 1, text })) }] } as unknown as IngestedDoc;
}
// FIELD_ABSENT refusals (named label, no stated weight) are a separate rule, not part of this split.
const weights = (lines: string[]) => extractCandidates(docOf(lines)).filter((c) => c.field_type === 'assessment_weight' && c.abstain?.reason !== 'FIELD_ABSENT');
const quotes = (lines: string[]) => weights(lines).map((c) => c.proposal?.quote_text ?? `(refused ${c.abstain?.value})`);

describe('multipercent fixture', () => {
  it('verifies one weight per percent with its own label, refuses the unlabelled percent alone, and never contradicts', async () => {
    const store = new ReceiptStore();
    const res = await runPipeline(new Uint8Array(readFileSync('tests/fixtures/REAL-LAYOUT-SYNTHETIC-multipercent.pdf')), store);
    if (!res.ok) throw new Error(res.detail);
    const ok = res as Extract<PipelineResult, { ok: true }>;
    const w = ok.units.filter((u) => u.candidate.field_type === 'assessment_weight');
    const verified = w.filter((u) => u.candidate.proposal).map((u) => u.candidate.proposal!.quote_text).sort();
    expect(verified).toEqual([
      'FINAL EXAM 30 percent',
      'best 4 of 5 quizzes 15%',
      'homework 20%',
      'labs 15%',
      'midterms 25%',
      'presentation is worth 10%',
      'project 20%',
      'quizzes 10%',
      'report is worth 5%',
    ]);
    for (const u of w.filter((x) => x.candidate.proposal)) expect(u.first.status).toBe('VERIFIED');
    const refused = w.filter((u) => u.candidate.abstain);
    expect(refused.map((u) => [u.candidate.abstain!.value, u.candidate.abstain!.reason])).toEqual([['10%', 'AMBIGUOUS']]);
    // Letter-grade cutoffs in one sentence give no weight at all.
    expect(w.some((u) => /\b[ABC] \d0%/.test(u.candidate.proposal?.quote_text ?? ''))).toBe(false);
    expect(ok.counts.contradicted).toBe(0);
    expect(ok.counts.verified + ok.counts.contradicted + ok.counts.refused).toBe(ok.counts.attempted);
  });
  it('quotes the value, with the percent word, verbatim and at token boundaries', () => {
    const c = weights(['FINAL EXAM 30 percent']);
    expect(c).toHaveLength(1);
    expect(c[0].proposal).toMatchObject({ value: '30 percent', quote_text: 'FINAL EXAM 30 percent' });
  });
});

describe('multi-percent sentences', () => {
  it('splits one sentence into one candidate per percent, label to its percent', () => {
    expect(quotes(['Grading: quizzes 10%, midterms 40%, final 30%, homework 20%.'])).toEqual([
      'quizzes 10%',
      'midterms 40%',
      'final 30%',
      'homework 20%',
    ]);
  });
  it('reads percent-then-label clauses', () => {
    expect(quotes(['The course mark is 10% quizzes, 40% midterms and 50% final exam.'])).toEqual(['10% quizzes', '40% midterms', '50% final exam']);
  });
  it('reads weight verbs and case-insensitively', () => {
    expect(quotes(['The MIDTERM is worth 30 percent and the Final Exam is worth 40 percent of the grade.'])).toEqual([
      'MIDTERM is worth 30 percent',
      'Final Exam is worth 40 percent',
    ]);
  });
  it('keeps the basis wording in the quote', () => {
    expect(quotes(['Grade: best 4 of 5 quizzes 15%, quizzes 15% (lowest dropped), project 20%.'])).toEqual([
      'best 4 of 5 quizzes 15%',
      'quizzes 15% (lowest dropped)',
      'project 20%',
    ]);
  });
  it('every proposal quote is a substring of the sentence and contains its value', () => {
    const sent = 'Grading: quizzes 10%, midterms 40%, final 30 percent, homework 20%.';
    for (const c of weights([sent])) {
      expect(sent).toContain(c.proposal!.quote_text);
      const v = c.proposal!.value as string;
      const q = c.proposal!.quote_text as string;
      expect(q.endsWith(v) || q.startsWith(v)).toBe(true);
    }
  });
  it('refuses only the percent with no clear label', () => {
    expect(quotes(['Grading: quizzes 10%, midterms 40% and 20% for other work.'])).toEqual(['quizzes 10%', 'midterms 40%', '(refused 20%)']);
  });
  it('refuses two percents in one clause without separator, individually', () => {
    expect(quotes(['Grading: midterm is worth 20% or 30%, final 50%.'])).toEqual(['(refused 20%)', '(refused 30%)', 'final 50%']);
  });
  it('refuses a percent when a label word before the separator may belong to it', () => {
    expect(quotes(['Grading: quizzes 10% and reading and writing 5%.'])).toEqual(['quizzes 10%', '(refused 5%)']);
  });
  it('multi-percent sentences of grade cutoffs yield no weights', () => {
    expect(quotes(['Grading', 'A 90%, B 80%, C 70%, D 60%.'])).toEqual([]);
    expect(quotes(['Grading', 'A is 90% or above, B is 80% or above.'])).toEqual([]);
    expect(quotes(['Grading', 'Grading scale: quizzes 10%, finals 30%.'])).toEqual([]);
    expect(quotes(['Grading', 'Satisfactory 70% - 80%, honours 90% - 100%.'])).toEqual([]);
  });
  it('a sentence of percents with no label and no grade context is not attempted', () => {
    expect(quotes(['Turnout was 40% in spring, 50% in fall.'])).toEqual([]);
  });
});

describe('no-colon label lines', () => {
  it('"FINAL EXAM 30 percent" verifies under no heading; a bare number stays unlabelled', () => {
    expect(weights(['FINAL EXAM 30 percent'])[0].proposal?.quote_text).toBe('FINAL EXAM 30 percent');
    expect(weights(['Midterm 40%'])[0].proposal?.quote_text).toBe('Midterm 40%');
    expect(weights(['Chapters 30%'])[0].abstain?.reason).toBe('UNLABELLED_VALUE');
    expect(weights(['30 percent'])[0].abstain?.reason).toBe('UNLABELLED_VALUE');
  });
});

describe('parseWeight on per-percent quotes', () => {
  it('reads label, number and basis', () => {
    expect(parseWeight('midterms 40%')).toMatchObject({ label: 'midterm exam', number: 40, basis: null });
    expect(parseWeight('FINAL EXAM 30 percent')).toMatchObject({ label: 'final exam', number: 30 });
    expect(parseWeight('best 4 of 5 quizzes 15%')).toMatchObject({ label: 'quizzes', number: 15, basis: 'best 4 of 5' });
    expect(parseWeight('quizzes 15% (lowest dropped)')).toMatchObject({ label: 'quizzes', number: 15, basis: 'lowest dropped' });
    expect(parseWeight('10% quizzes')).toMatchObject({ label: 'quizzes', number: 10 });
  });
});

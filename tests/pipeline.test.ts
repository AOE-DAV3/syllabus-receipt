import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { IngestedDoc } from '../src/ingest/ingest';
import { extractCandidates, type Candidate } from '../src/extract/extract';
import { runPipeline } from '../src/pipeline';
import { ReceiptStore } from '../src/store/store';

const mk = (...pages: string[][]): IngestedDoc => ({
  sha256: 'c'.repeat(64),
  pages: pages.map((lines, p) => ({ page: p + 1, text_empty: lines.length === 0, lines: lines.map((t, i) => ({ n: i + 1, text: t })) })),
});
// Fix 4: extractCandidates now also appends FIELD_ABSENT refusals for labelled fields the text never states
// (see src/extract/attempted.ts). The tests below check pattern-matched candidates only, so they drop those
// records; the FIELD_ABSENT behaviour itself is covered in tests/field-absent.test.ts.
const stated = (c: Candidate[]): Candidate[] => c.filter((x) => x.abstain?.reason !== 'FIELD_ABSENT');
const pdf = (n: string) => new Uint8Array(readFileSync(`benchmark/seeded/SEEDED-SYNTHETIC-${n}.pdf`));

describe('extractor', () => {
  it('proposes weights, dates and topics with the exact sentence as quote, and never a status', () => {
    const c = stated(extractCandidates(mk(['Grading', 'Midterm exam is worth 30% of the final grade.', 'Report is due on March 3, 2027.', 'Week 2 topic: Loops.'])));
    expect(c.map((x) => x.field_type)).toEqual(['assessment_weight', 'due_date', 'topic']);
    expect(c.map((x) => x.proposal?.value)).toEqual(['30%', 'March 3, 2027', 'Loops']);
    expect(c[0].proposal?.quote_text).toBe('Midterm exam is worth 30% of the final grade.');
    expect(JSON.stringify(c)).not.toMatch(/"status"/);
  });
  it('abstains on a percentage with no grade context', () => {
    const [c] = extractCandidates(mk(['Reading response counts for 5 percent.']));
    expect(c.abstain).toMatchObject({ reason: 'UNLABELLED_VALUE', value: '5 percent' });
    expect(c.proposal).toBeUndefined();
  });
  it('abstains on two percentages or two dates in one sentence', () => {
    const c = extractCandidates(mk(['Midterm is worth 20% or 30% of the grade.', 'Report is due on May 1, 2027 or May 8, 2027.']));
    // Fix 5: multi-percent sentences refuse per percent. "20% or 30%" has two percents in one clause, so each is
    // refused on its own (two refusals), plus the one refusal for the two dates.
    expect(c.map((x) => x.abstain?.reason)).toEqual(['AMBIGUOUS', 'AMBIGUOUS', 'AMBIGUOUS']);
  });
  it('reads "label: N%" only under a grading heading', () => {
    expect(extractCandidates(mk(['Midterm: 30%']))[0].abstain?.reason).toBe('UNLABELLED_VALUE');
    expect(extractCandidates(mk(['Grading breakdown', 'Midterm: 30%']))[0].proposal?.value).toBe('30%');
  });
  it('joins a sentence wrapped over two lines', () => {
    const c = stated(extractCandidates(mk(['Final exam is worth 40% of', 'the final grade.'])));
    expect(c).toHaveLength(1);
    expect(c[0].proposal?.quote_text).toBe('Final exam is worth 40% of the final grade.');
  });
  it('ignores policies, penalties and prose it does not model', () => {
    expect(extractCandidates(mk(['Late work loses 10% per day.', 'Instructor: Dr. X', 'Passing grade is 60%.', 'Welcome to the course.']))).toEqual([]);
  });
  it('skips text-empty pages and is deterministic', () => {
    const d = mk([], ['Midterm is worth 30% of the grade.']);
    expect(extractCandidates(d)).toEqual(extractCandidates(d));
    expect(stated(extractCandidates(d))).toHaveLength(1);
  });
});

describe('pipeline', () => {
  it('seeded contradictions doc: counts reconcile and 12 pairs are recorded', async () => {
    const s = new ReceiptStore();
    const r = await runPipeline(pdf('contradictions'), s);
    if (!r.ok) throw new Error('rejected');
    expect(r.reconciliation.ok).toBe(true);
    expect(r.counts).toEqual({ attempted: 41, verified: 16, contradicted: 24, refused: 1 });
    expect(s.entries().filter((e) => e.receipt.status === 'CONTRADICTED')).toHaveLength(24);
  });
  it('clean doc has no contradictions', async () => {
    const r = await runPipeline(pdf('clean-syllabus'), new ReceiptStore());
    if (!r.ok) throw new Error('rejected');
    expect(r.counts).toEqual({ attempted: 6, verified: 6, contradicted: 0, refused: 0 });
  });
  it('is deterministic', async () => {
    const run = async () => { const s = new ReceiptStore(); await runPipeline(pdf('contradictions'), s); return s.exportJson(); };
    expect(await run()).toBe(await run());
  });
  it('writes nothing for rejected input', async () => {
    const s = new ReceiptStore();
    const r = await runPipeline(new TextEncoder().encode('not a pdf'), s);
    expect(r.ok).toBe(false);
    expect(s.length).toBe(0);
  });
  it('a reconciliation failure is detectable', async () => {
    const { reconcile } = await import('../src/pipeline');
    const bad = reconcile([], { attempted: 2, verified: 1, contradicted: 0, refused: 0 }, []);
    expect(bad.ok).toBe(false);
  });
});

describe('module boundaries', () => {
  it('view never imports extract', () => {
    const walk = (d: string): string[] =>
      !existsSync(d) ? [] : readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
    const bad = walk('src/view').filter((f) => /from\s+['"][^'"]*extract|import\(['"][^'"]*extract/.test(readFileSync(f, 'utf8')));
    expect(bad).toEqual([]);
  });
});

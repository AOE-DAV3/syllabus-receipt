import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ingestPdf, type IngestedDoc } from '../src/ingest/ingest';
import { verifyProposal, verifyAll } from '../src/verify/verify';
import { normalise } from '../src/verify/normalise';
import { ReceiptStore } from '../src/store/store';

let clean: IngestedDoc;
let contra: IngestedDoc;
beforeAll(async () => {
  const a = await ingestPdf(new Uint8Array(readFileSync('benchmark/seeded/SEEDED-SYNTHETIC-clean-syllabus.pdf')));
  const b = await ingestPdf(new Uint8Array(readFileSync('benchmark/seeded/SEEDED-SYNTHETIC-contradictions.pdf')));
  if (!a.ok || !b.ok) throw new Error('fixture ingest failed');
  clean = a.doc;
  contra = b.doc;
});

const mkdoc = (pages: string[][]): IngestedDoc => ({
  sha256: 'b'.repeat(64),
  pages: pages.map((ls, i) => ({
    page: i + 1, text_empty: ls.length === 0, lines: ls.map((text, k) => ({ n: k + 1, text })),
  })),
});

describe('worked examples', () => {
  it('verifies the midterm weight quote with page and line', () => {
    const r = verifyProposal(clean, {
      field_type: 'midterm_weight', value: '40%', page: 1,
      quote_text: 'Midterm exam is worth 40% of the final grade.',
    });
    expect(r).toEqual({
      field_type: 'midterm_weight', value: '40%', quote_text: 'Midterm exam is worth 40% of the final grade.',
      page: 1, line_range: [4, 4], status: 'VERIFIED',
    });
  });
  it('refuses an invented final date (quote not in source), with null evidence', () => {
    const r = verifyProposal(clean, {
      field_type: 'final_due', value: 'June 9, 2027', page: 1, quote_text: 'Final exam is due on June 9, 2027.',
    });
    expect(r).toMatchObject({
      status: 'REFUSED', reason: 'QUOTE_NOT_IN_SOURCE', quote_text: null, page: null, line_range: null,
    });
    expect((r as { search_scope: string }).search_scope).toContain('page 1');
  });
  it('refuses a topic value that is not contained in its quote', () => {
    const r = verifyProposal(clean, {
      field_type: 'topic_week1', value: 'Photosynthesis', page: 1, quote_text: 'Week 1 topic: Introduction.',
    });
    expect(r).toMatchObject({ status: 'REFUSED', reason: 'VALUE_NOT_IN_QUOTE', quote_text: null, page: null, line_range: null });
  });
  it('refuses a proposal with no quote', () => {
    const r = verifyProposal(clean, { field_type: 'instructor', value: 'X', quote_text: null });
    expect(r).toMatchObject({ status: 'REFUSED', reason: 'NOT_FOUND', quote_text: null });
  });
});

describe('page re-anchoring', () => {
  it('re-anchors a wrong claimed page to the single true page', () => {
    const r = verifyProposal(contra, {
      field_type: 'midterm_due', value: 'March 10, 2027', page: 1, quote_text: 'Midterm exam is due on March 10, 2027.',
    });
    expect(r).toMatchObject({ status: 'VERIFIED', page: 2, line_range: [3, 3], reanchored_from: 1 });
  });
  it('refuses when the true page is not unique', () => {
    const d = mkdoc([['a'], ['Due is May 4, 2027.'], ['Due is May 4, 2027.']]);
    const r = verifyProposal(d, { field_type: 'x', value: 'May 4, 2027', page: 1, quote_text: 'Due is May 4, 2027.' });
    expect(r).toMatchObject({ status: 'REFUSED', reason: 'AMBIGUOUS_MATCH' });
  });
  it('refuses an out-of-range claimed page unless the quote is unique', () => {
    const r = verifyProposal(clean, { field_type: 'x', value: '40%', page: 99, quote_text: 'Midterm exam is worth 40% of the final grade.' });
    expect(r).toMatchObject({ status: 'VERIFIED', page: 1 });
  });
});

describe('ambiguity', () => {
  it('REFUSED AMBIGUOUS_MATCH when the quote repeats on one page', () => {
    const d = mkdoc([['Late work loses 10% per day.', 'other', 'Late work loses 10% per day.']]);
    const r = verifyProposal(d, { field_type: 'late_policy', value: '10%', page: 1, quote_text: 'Late work loses 10% per day.' });
    expect(r).toMatchObject({ status: 'REFUSED', reason: 'AMBIGUOUS_MATCH', quote_text: null });
  });
  it('REFUSED AMBIGUOUS_MATCH for the label line repeated on every page', () => {
    const r = verifyProposal(contra, { field_type: 'x', value: 'SEEDED', quote_text: 'SEEDED / SYNTHETIC - not a real syllabus' });
    expect(r).toMatchObject({ status: 'REFUSED', reason: 'AMBIGUOUS_MATCH' });
  });
});

describe('normalisation boundaries', () => {
  const P = (quote: string, value: string, lines: string[]) =>
    verifyProposal(mkdoc([lines]), { field_type: 'f', value, page: 1, quote_text: quote });

  it('accepts whitespace collapse and multi-line span, reporting both lines', () => {
    const r = P('Final  exam is worth   60%', '60%', ['Intro', 'Final exam is', 'worth 60% of grade']);
    expect(r).toMatchObject({ status: 'VERIFIED', line_range: [2, 3], quote_text: 'Final exam is worth 60%' });
  });
  it('accepts curly vs straight quotes both ways, returning the source text', () => {
    const r = P("Dr. O'Neil's office", "O'Neil", ['Dr. O\u2019Neil\u2019s office hours']);
    expect(r).toMatchObject({ status: 'VERIFIED', quote_text: 'Dr. O\u2019Neil\u2019s office' });
    expect(P('He said \u201Chi\u201D', 'hi', ['He said "hi" loudly'])).toMatchObject({ status: 'VERIFIED' });
  });
  it('accepts hyphen variants', () => {
    expect(P('Mid-term exam 40%', '40%', ['Mid\u2011term exam 40%'])).toMatchObject({ status: 'VERIFIED' });
    expect(P('Weeks 3\u20135 cover', 'Weeks 3-5', ['Weeks 3-5 cover loops'])).toMatchObject({ status: 'VERIFIED' });
  });
  it('accepts NFC vs NFD', () => {
    expect(P('Caf\u00E9 menu', 'Caf\u00E9', ['Cafe\u0301 menu'])).toMatchObject({ status: 'VERIFIED' });
  });
  it('never normalises case', () => {
    expect(P('final exam is worth 60%', '60%', ['Final exam is worth 60%'])).toMatchObject({ reason: 'QUOTE_NOT_IN_SOURCE' });
  });
  it('never normalises digits, percent or months', () => {
    expect(P('worth 40%', '40%', ['worth 40 %'])).toMatchObject({ reason: 'QUOTE_NOT_IN_SOURCE' });
    expect(P('worth 40%', '40%', ['worth 40 percent'])).toMatchObject({ status: 'REFUSED' });
    expect(P('due Mar 3, 2027', '2027', ['due March 3, 2027'])).toMatchObject({ status: 'REFUSED' });
    expect(P('due 3/3/2027', '2027', ['due 03/03/2027'])).toMatchObject({ status: 'REFUSED' });
    expect(P('worth 4O%', '4O%', ['worth 40%'])).toMatchObject({ status: 'REFUSED' });
  });
  it('does not match partial words or near misses (no fuzzy)', () => {
    expect(P('exam is worth 40%', '40%', ['exam is worth 41%'])).toMatchObject({ status: 'REFUSED' });
    expect(P('colour', 'colour', ['color'])).toMatchObject({ status: 'REFUSED' });
  });
  it('normalise() only changes the allowed classes', () => {
    expect(normalise('  A\u2019b \u2013  C\n D ')).toBe("A'b - C D");
    expect(normalise('MARCH 03, 40%')).toBe('MARCH 03, 40%');
  });
  it('value must be contained in the quote after normalisation', () => {
    expect(P('Final exam is worth 60%', '70%', ['Final exam is worth 60%'])).toMatchObject({ reason: 'VALUE_NOT_IN_QUOTE' });
  });
  it('value must sit at token boundaries in the quote', () => {
    const due = 'Essay is due May 12, 2026.';
    expect(P(due, 'May 1', [due])).toMatchObject({ reason: 'VALUE_NOT_IN_QUOTE' });
    expect(P(due, 'May 12', [due])).toMatchObject({ status: 'VERIFIED' });
    expect(P('Quiz is worth 15%', '5%', ['Quiz is worth 15%'])).toMatchObject({ reason: 'VALUE_NOT_IN_QUOTE' });
    expect(P('Quiz is worth 2.5%', '5%', ['Quiz is worth 2.5%'])).toMatchObject({ reason: 'VALUE_NOT_IN_QUOTE' });
    expect(P('Quiz is worth 5%', '5%', ['Quiz is worth 5%'])).toMatchObject({ status: 'VERIFIED' });
    expect(P('Quiz is worth 5% of grade', '5%', ['Quiz is worth 5% of grade'])).toMatchObject({ status: 'VERIFIED' });
    expect(P('Essay due June 9.', 'June 9', ['Essay due June 9.'])).toMatchObject({ status: 'VERIFIED' });
    expect(P('Essay due June 90', 'June 9', ['Essay due June 90'])).toMatchObject({ reason: 'VALUE_NOT_IN_QUOTE' });
    expect(P('Mayday due', 'May', ['Mayday due'])).toMatchObject({ reason: 'VALUE_NOT_IN_QUOTE' });
  });
  it('a later boundary-respecting occurrence is enough', () => {
    const q = 'Quiz 15% then quiz 5%';
    expect(P(q, '5%', [q])).toMatchObject({ status: 'VERIFIED' });
  });
  it('text-empty pages never match', () => {
    const d = mkdoc([[], ['x']]);
    expect(verifyProposal(d, { field_type: 'f', value: 'x', page: 1, quote_text: 'x' })).toMatchObject({ status: 'VERIFIED', page: 2 });
  });
});

describe('determinism and pipeline', () => {
  const props = [
    { field_type: 'midterm_weight', value: '40%', page: 1, quote_text: 'Midterm exam is worth 40% of the final grade.' },
    { field_type: 'final_due', value: 'June 9', page: 1, quote_text: 'Final exam is due on June 9.' },
    { field_type: 'x', value: 'SEEDED', quote_text: 'SEEDED / SYNTHETIC - not a real syllabus' },
  ];
  it('same input yields byte-identical output, including exported log', () => {
    const run = () => {
      const s = new ReceiptStore();
      const out = verifyAll({ ok: true, doc: clean }, props, s);
      return JSON.stringify(out) + s.exportJson();
    };
    expect(run()).toBe(run());
  });
  it('verifier does not mutate its inputs', () => {
    const before = JSON.stringify([clean, props]);
    props.forEach((p) => verifyProposal(clean, p));
    expect(JSON.stringify([clean, props])).toBe(before);
  });
  it('corrupt, encrypted and non-PDF inputs yield zero receipts', async () => {
    const inputs = [
      new TextEncoder().encode('plain text'),
      new TextEncoder().encode('%PDF-1.7\ngarbage'),
      new Uint8Array(readFileSync('tests/fixtures/encrypted.pdf')),
    ];
    for (const bytes of inputs) {
      const s = new ReceiptStore();
      const ing = await ingestPdf(bytes);
      expect(ing.ok).toBe(false);
      expect(verifyAll(ing, props, s)).toEqual([]);
      expect(s.length).toBe(0);
    }
  });
});

describe('verifier is the only path to VERIFIED', () => {
  it('no source file outside src/verify and the type definition constructs VERIFIED', () => {
    const walk = (d: string): string[] =>
      readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
    const offenders = walk('src').filter((f) => {
      if (f.startsWith(join('src', 'verify')) || f === join('src', 'store', 'receipt.ts') || f === join('src', 'store', 'store.ts')) return false; // type and validation only
      return /['"]VERIFIED['"]/.test(readFileSync(f, 'utf8'));
    });
    expect(offenders).toEqual([]);
  });
});

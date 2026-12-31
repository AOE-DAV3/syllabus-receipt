import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { runPipeline, type PipelineResult } from '../src/pipeline';
import { ReceiptStore } from '../src/store/store';
import { extractCandidates } from '../src/extract/extract';
import { parseDate } from '../src/contradiction/parse';
import { normaliseLabel } from '../src/contradiction/aliases';
import { detectContradictions } from '../src/contradiction/detect';
import { verifyProposal } from '../src/verify/verify';
import type { IngestedDoc } from '../src/ingest/ingest';

function docOf(lines: string[]): IngestedDoc {
  return { pages: [{ page: 1, text_empty: false, lines: lines.map((text, i) => ({ n: i + 1, text })) }] } as unknown as IngestedDoc;
}
const dates = (lines: string[]) => extractCandidates(docOf(lines)).filter((c) => c.field_type === 'due_date' && c.abstain?.reason !== 'FIELD_ABSENT');
const labelOf = (lines: string[]) => dates(lines).map((c) => (c.proposal ? parseDate(c.proposal.quote_text!)?.label : `refused:${c.abstain!.reason}`));

describe('dates fixture', () => {
  it('attaches each date to its own label, refuses the one that would reach another label percent, never contradicts', async () => {
    const store = new ReceiptStore();
    const res = await runPipeline(new Uint8Array(readFileSync('tests/fixtures/REAL-LAYOUT-SYNTHETIC-dates.pdf')), store);
    if (!res.ok) throw new Error(res.detail);
    const ok = res as Extract<PipelineResult, { ok: true }>;
    const d = ok.units.filter((u) => u.candidate.field_type === 'due_date' && u.candidate.abstain?.reason !== 'FIELD_ABSENT');
    const got = d.filter((u) => u.candidate.proposal).map((u) => {
      expect(u.first.status).toBe('VERIFIED');
      const q = u.candidate.proposal!.quote_text;
      const p = parseDate(q!)!;
      return `${p.label}|${p.month! + 1}/${p.day}|${q!.replace(/\s+/g, ' ')}`;
    });
    expect(got.sort()).toEqual([
      'exam 1|10/16|Exam 1: October 16',
      'final exam|12/12|Final Exam 30% Dec 12',
      'midterm exam 1|10/2|Midterm 1 Oct 2',
      'midterm exam 2|11/6|Midterm Two Nov 6',
      'midterm exam 3|11/20|November 20 the third midterm',
      'midterm exam 4|12/4|Midterm Exam #4: December 4',
      'quiz 2|10/30|Quiz 2 5% Oct 30',
      'test 1|9/25|Test 1: September 25',
    ]);
    const refused = d.filter((u) => u.candidate.abstain);
    expect(refused.map((u) => [u.candidate.abstain!.value, u.candidate.abstain!.reason])).toEqual([['Nov 13', 'AMBIGUOUS']]);
    expect(ok.counts.contradicted).toBe(0);
  });
});

describe('label forms carry one identity', () => {
  it('maps Midterm I, 1, One, #1, Exam 1 and first midterm to one key (and 2, 3, 4 likewise)', () => {
    for (const s of ['Midterm I', 'Midterm 1', 'Midterm One', 'Midterm #1', 'Midterm Exam 1', 'Midterm Exam #1', 'first midterm', 'The First Midterm Exam', 'Mid-term 1']) {
      expect(normaliseLabel(s), s).toBe('midterm exam 1');
    }
    for (const [a, b, c, n] of [['Midterm II', 'Midterm Two', 'second midterm', 2], ['Midterm III', 'Midterm #3', 'third midterm', 3], ['Midterm IV', 'Midterm Exam Four', 'fourth midterm', 4]] as const) {
      for (const s of [a, b, c]) expect(normaliseLabel(s), s).toBe(`midterm exam ${n}`);
    }
  });
  it('keeps Exam N, Test N and Quiz N as their own numbered keys, and a bare midterm apart from a numbered one', () => {
    expect(normaliseLabel('Exam 1')).toBe('exam 1');
    expect(normaliseLabel('Exam One')).toBe('exam 1');
    expect(normaliseLabel('Exam #1')).toBe('exam 1');
    expect(normaliseLabel('Exam I')).toBe('exam 1');
    expect(normaliseLabel('Exam 1')).not.toBe(normaliseLabel('Midterm 1'));
    expect(normaliseLabel('Test 1')).toBe('test 1');
    expect(normaliseLabel('Quiz Two')).toBe('quiz 2');
    expect(normaliseLabel('Midterm')).not.toBe(normaliseLabel('Midterm 1'));
  });
  it('parses the label of a date quote in every form', () => {
    expect(parseDate('Midterm One: October 2')?.label).toBe('midterm exam 1');
    expect(parseDate('Midterm #2 - Oct 2')?.label).toBe('midterm exam 2');
    expect(parseDate('first midterm is on October 2')?.label).toBe('midterm exam 1');
    expect(parseDate('On October 2 the second midterm')?.label).toBe('midterm exam 2');
    expect(parseDate('Exam One: October 2')?.label).toBe('exam 1');
  });
  it('does not read a word number followed by a unit word as a label number', () => {
    expect(parseDate('The exam one week before October 2')?.label).not.toBe('exam 1');
  });
});

describe('attachment forms', () => {
  it('table row with the date in a middle cell, or after the percent', () => {
    expect(labelOf(['Midterm 1   Oct 2   15%'])).toEqual(['midterm exam 1']);
    expect(labelOf(['Midterm 1   15%   Oct 2'])).toEqual(['midterm exam 1']);
    expect(labelOf(['Midterm 1   Oct 2   15%', 'Midterm 2   Nov 6   20%'])).toEqual(['midterm exam 1', 'midterm exam 2']);
  });
  it('date first in prose keeps the ordinal in the quote', () => {
    const c = dates(['On October 2 the first midterm will be held.']);
    expect(c[0].proposal?.quote_text).toBe('October 2 the first midterm');
    expect(labelOf(['The second midterm is November 6.'])).toEqual(['midterm exam 2']);
    expect(dates(['The second midterm is November 6.'])[0].proposal?.quote_text).toBe('second midterm is November 6');
  });
  it('label, percent line and date line stack', () => {
    expect(labelOf(['Midterm 1', '15%', 'Oct 2'])).toEqual(['midterm exam 1']);
  });
  it('a line that holds a weight still gets its date, and each date goes to its own label', () => {
    expect(labelOf(['Midterm 1 is worth 15% and is held October 2.'])).toEqual(['midterm exam 1']);
    expect(labelOf(['Midterm 1 Oct 2 15%, Final Exam Dec 12 30%'])).toEqual(['midterm exam 1', 'final exam']);
    expect(labelOf(['Midterm 1 15% Oct 2, Final Exam 30% Dec 12'])).toEqual(['midterm exam 1', 'final exam']);
  });
  it('abstains when the quote would hold the percent of another label', () => {
    expect(labelOf(['Midterm 1 15% Homework 20% Oct 2'])).toEqual(['refused:AMBIGUOUS']);
    expect(labelOf(['Midterm 1 15% Midterm 2 20% Oct 2'])).toEqual(['refused:AMBIGUOUS']);
    expect(labelOf(['Oct 2 15% Midterm 1'])).toEqual(['refused:AMBIGUOUS']);
  });
  it('two labels with one date stay ambiguous', () => {
    expect(labelOf(['Midterm 1', 'Final Exam', 'Oct 2'])).toEqual(['refused:AMBIGUOUS']);
  });
});

describe('contradiction identity across label forms', () => {
  function run(lines: string[], items: Array<[string, string]>) {
    const d = { ...docOf(lines), sha256: 'a'.repeat(64), pages: [{ page: 1, text_empty: false, lines: lines.map((text, i) => ({ n: i + 1, text })) }] } as unknown as IngestedDoc;
    const store = new ReceiptStore();
    store.registerDocument(d);
    for (const [value, quote] of items) {
      const r = verifyProposal(d, { field_type: 'due_date', value, quote_text: quote, page: 1 });
      expect(r.status).toBe('VERIFIED');
      store.append(d.sha256, r);
    }
    return detectContradictions(store.entries());
  }
  it('Midterm I, One, #1 and first midterm with different dates contradict', () => {
    const forms: Array<[string, string]> = [['Midterm I: October 2', 'first midterm is on October 9'], ['Midterm One: October 2', 'Midterm #1: October 9'], ['Midterm Exam 1: October 2', 'Midterm I: October 9']];
    for (const [a, b] of forms) {
      const va = /October \d/.exec(a)![0];
      const vb = /October \d/.exec(b)![0];
      expect(run([a, b], [[va, a], [vb, b]]), `${a} / ${b}`).toHaveLength(1);
    }
  });
  it('Exam 1 vs Midterm 1 with different dates does not contradict (unproven equivalence)', () => {
    expect(run(['Exam 1: October 2', 'Midterm 1: October 9'], [['October 2', 'Exam 1: October 2'], ['October 9', 'Midterm 1: October 9']])).toHaveLength(0);
  });
  it('a bare midterm vs a numbered midterm never contradicts', () => {
    expect(run(['The midterm is on October 2', 'Midterm 1: October 9'], [['October 2', 'midterm is on October 2'], ['October 9', 'Midterm 1: October 9']])).toHaveLength(0);
  });
  it('Midterm 1 vs Midterm 2 with different dates does not contradict', () => {
    expect(run(['Midterm #1: October 2', 'Midterm #2: October 9'], [['October 2', 'Midterm #1: October 2'], ['October 9', 'Midterm #2: October 9']])).toHaveLength(0);
  });
});

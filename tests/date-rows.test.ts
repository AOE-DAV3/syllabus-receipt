import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { runPipeline, type PipelineResult } from '../src/pipeline';
import { ReceiptStore } from '../src/store/store';
import { extractCandidates } from '../src/extract/extract';
import type { IngestedDoc } from '../src/ingest/ingest';

const docOf = (lines: string[]): IngestedDoc => ({ pages: [{ page: 1, text_empty: false, lines: lines.map((text, i) => ({ n: i + 1, text })) }] }) as unknown as IngestedDoc;
const dates = (lines: string[]) =>
  extractCandidates(docOf(lines))
    .filter((c) => c.field_type === 'due_date' && c.abstain?.reason !== 'FIELD_ABSENT')
    .map((c) => (c.proposal ? c.proposal.quote_text : `refused:${c.abstain!.reason}:${c.abstain!.value}`));

describe('date rows: label and date in adjacent cells or lines', () => {
  it('same-line cells separated by 2+ spaces or a tab attach the label', () => {
    expect(dates(['Quiz 3   Oct 2'])).toEqual(['Quiz 3   Oct 2']);
    expect(dates(['Quiz 3\tOct 2'])).toEqual(['Quiz 3\tOct 2']);
    expect(dates(['Quiz 3   Oct 2', 'Final Exam   Dec 12'])).toEqual(['Quiz 3   Oct 2', 'Final Exam   Dec 12']);
  });
  it('a label line directly followed by a date-only line attaches the label', () => {
    expect(dates(['Midterm 1', 'Oct 2'])).toEqual(['Midterm 1 Oct 2']);
    expect(dates(['Midterm 1:', 'Thursday, October 2'])).toEqual(['Midterm 1: Thursday, October 2']);
    expect(dates(['Midterm 1', 'Oct 2', 'Final Exam', 'Dec 12'])).toEqual(['Midterm 1 Oct 2', 'Final Exam Dec 12']);
  });
  it('two labels then two dates in blocks stay refused AMBIGUOUS', () => {
    expect(dates(['Quiz 7', 'Quiz 8', 'Mar 3', 'Mar 10'])).toEqual(['refused:AMBIGUOUS:Mar 3', 'refused:AMBIGUOUS:Mar 10']);
    expect(dates(['Midterm 1   Final Exam   Oct 2'])).toEqual(['refused:AMBIGUOUS:Oct 2']);
  });
  it('a label followed by two date-only lines is refused AMBIGUOUS, not given the first date', () => {
    expect(dates(['Midterm 1', 'Oct 2', 'Oct 9'])).toEqual(['refused:AMBIGUOUS:Oct 2']);
  });
  it('a year-ful date in a row is read like a year-less one', () => {
    expect(dates(['Midterm 1   October 2, 2026'])).toEqual(['Midterm 1   October 2, 2026']);
  });
});

describe('date-rows fixture', () => {
  it('verifies the row and adjacent-line dates, refuses the blocks, and finds no contradiction', async () => {
    const store = new ReceiptStore();
    const res = await runPipeline(new Uint8Array(readFileSync('tests/fixtures/REAL-LAYOUT-SYNTHETIC-date-rows.pdf')), store);
    if (!res.ok) throw new Error(res.detail);
    const ok = res as Extract<PipelineResult, { ok: true }>;
    const d = ok.units.filter((u) => u.candidate.field_type === 'due_date' && u.candidate.abstain?.reason !== 'FIELD_ABSENT');
    const got = d.filter((u) => u.candidate.proposal).map((u) => {
      expect(u.first.status).toBe('VERIFIED');
      return u.candidate.proposal!.quote_text!.replace(/\s+/g, ' ');
    });
    expect(got.sort()).toEqual(['Final Exam Dec 12', 'Midterm 1 Oct 9', 'Quiz 3 Oct 2', 'Quiz 4 Nov 6']);
    const refused = d.filter((u) => u.candidate.abstain);
    expect(refused.map((u) => [u.candidate.abstain!.value, u.candidate.abstain!.reason])).toEqual([['Mar 3', 'AMBIGUOUS'], ['Mar 10', 'AMBIGUOUS']]);
    for (const u of refused) expect(u.candidate.proposal).toBeUndefined();
    expect(ok.counts.contradicted).toBe(0);
  });
});

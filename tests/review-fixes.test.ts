import { describe, it, expect } from 'vitest';
import { extractCandidates } from '../src/extract/extract';
import { parseTopic, parseWeight } from '../src/contradiction/parse';
import { ASSESSMENT_NAME } from '../src/contradiction/aliases';
import { scoreDoc, type AnswerKey } from '../scripts/score-lib';
import type { IngestedDoc } from '../src/ingest/ingest';
import type { Receipt } from '../src/store/receipt';

function docOf(lines: string[]): IngestedDoc {
  return { pages: [{ page: 1, text_empty: false, lines: lines.map((text, i) => ({ n: i + 1, text })) }] } as unknown as IngestedDoc;
}
const cands = (lines: string[]) => extractCandidates(docOf(lines));
const weightQuotes = (lines: string[]) =>
  cands(lines).filter((c) => c.field_type === 'assessment_weight' && c.proposal).map((c) => c.proposal!.quote_text);

describe('review fix 1: assessment names are whole words', () => {
  it('matches plurals and full forms but not words that merely start with a name', () => {
    for (const w of ['Quiz 1', 'quizzes', 'Exams', 'Labs', 'Laboratory', 'reports', 'tests', 'Papers', 'Midterms', 'Finals', 'participation']) {
      expect(ASSESSMENT_NAME.test(w), w).toBe(true);
    }
    for (const w of ['Labor Day', 'Reported', 'testimony', 'Examine', 'Projection', 'Finalist', 'Paperwork']) {
      expect(ASSESSMENT_NAME.test(w), w).toBe(false);
    }
  });
  it('a non-assessment word with a percent and no grading heading is not proposed as a weight', () => {
    expect(weightQuotes(['Labor Day 10%', 'Reported 30%'])).toEqual([]);
  });
  it('a real assessment label on a no-colon line still needs no heading', () => {
    expect(weightQuotes(['FINAL EXAM 30 percent'])).toEqual(['FINAL EXAM 30 percent']);
  });
});

describe('review fix 2 and 3: a scale clause drops only its own percent', () => {
  const line = 'Quizzes 20%, midterm 30%, final 50%, with a minimum grade of 40% to pass.';
  it('keeps the three weights and drops the minimum', () => {
    expect(weightQuotes(['Grading', line])).toEqual(['Quizzes 20%', 'midterm 30%', 'final 50%']);
  });
  it('does not report the stated weights as absent', () => {
    const absent = cands(['Grading', line]).filter((c) => c.abstain?.reason === 'FIELD_ABSENT' && c.field_type === 'assessment_weight');
    expect(absent).toEqual([]);
  });
  it('a scale word before the first percent still drops the whole sentence', () => {
    expect(weightQuotes(['Grading', 'Grading scale: quizzes 10%, finals 30%.'])).toEqual([]);
  });
  it('FIELD_ABSENT scope says no candidate was accepted, not that nothing is stated', () => {
    const a = cands(['Grading', 'The final exam is on December 8.']).find((c) => c.abstain?.reason === 'FIELD_ABSENT');
    expect(a?.abstain?.scope).toMatch(/no candidate accepted by the extractor$/);
    expect(a?.abstain?.scope).not.toMatch(/none stated/);
  });
});

describe('review fix 4: Part and Chapter lines have no contradiction identity', () => {
  it('parseTopic returns null for Part and Chapter, and Unit and Module, and still reads Lecture, Class and Session', () => {
    expect(parseTopic('Part 1: Multiple choice')).toBeNull();
    expect(parseTopic('Chapter 2: Heat')).toBeNull();
    expect(parseTopic('Unit 3: Heat')).toBeNull();
    expect(parseTopic('Module 2: Filters')).toBeNull();
    expect(parseTopic('Lecture 4: Light')).toMatchObject({ label: 'lecture 4' });
  });
  it('the extractor still proposes a Part line as a topic', () => {
    const t = cands(['Course outline', 'Part 1: Heat and light']).filter((c) => c.field_type === 'topic' && c.proposal);
    expect(t.length).toBe(1);
  });
});

describe('review fix 5: plural midterms does not share the singular identity', () => {
  it('"midterms 40%" and "midterm 30%" get different labels', () => {
    expect(parseWeight('midterms 40%')?.label).not.toBe(parseWeight('midterm 30%')?.label);
  });
});

describe('review fix 6: FIELD_ABSENT refusals are scored separately', () => {
  it('counts a FIELD_ABSENT stand-in for NOT_FOUND apart from strict reason matches', () => {
    const key = {
      file: 'x', quotable: [], refused: [
        { field_type: 'due_date', reason: 'NOT_FOUND' },
        { field_type: 'assessment_weight', reason: 'UNLABELLED_VALUE' },
      ], contradictions: [], decoys: [],
    } as unknown as AnswerKey;
    const receipts = [
      { field_type: 'due_date', status: 'REFUSED', reason: 'FIELD_ABSENT', value: null },
      { field_type: 'assessment_weight', status: 'REFUSED', reason: 'UNLABELLED_VALUE', value: null },
    ] as unknown as Receipt[];
    const s = scoreDoc(docOf(['x']), key, receipts);
    expect(s.correct_refusals).toBe(2);
    expect(s.correct_refusals_field_absent).toBe(1);
  });
});

describe('review fixes 2: cross-reference, UI wording, Unit and Module', () => {
  it('a trailing "(see grading scale below)" does not drop the weight in its own clause', () => {
    expect(weightQuotes(['Grading', 'Final exam: 50% (see grading scale below)'])).toEqual(['Final exam: 50% (see grading scale below)']);
    expect(weightQuotes(['Grading', 'Midterm 30%, final exam 50% (see grading scale below), quizzes 20%'])).toEqual(['Midterm 30%', 'final exam 50%', 'quizzes 20%']);
  });
  it('a real scale line is still dropped', () => {
    expect(weightQuotes(['Grading', 'A 90% or above on the grading scale'])).toEqual([]);
    expect(weightQuotes(['Grading', 'Final exam 40% minimum to pass'])).toEqual([]);
  });
  it('Unit lines in an outline and a schedule with reworded text do not contradict', async () => {
    const { detectContradictions } = await import('../src/contradiction/detect');
    const rec = (q: string, i: number) => ({ doc_sha256: 'x', receipt: { field_type: 'topic', status: 'VERIFIED', quote_text: q, value: q, page: 1, line_range: [i + 1, i + 1] } });
    const run = (qs: string[]) => detectContradictions(qs.map(rec) as never);
    expect(run(['Unit 1: Foundations of heat', 'Unit 1: Conduction and convection'])).toEqual([]);
    expect(run(['Module 2: Filters', 'Module 2: Sampling'])).toEqual([]);
    expect(run(['Lecture 1: Heat', 'Lecture 1: Waves'])).toHaveLength(1);
  });
});

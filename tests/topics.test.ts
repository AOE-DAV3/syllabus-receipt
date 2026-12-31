import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { ingestPdf } from '../src/ingest/ingest';
import { extractCandidates } from '../src/extract/extract';
import { runPipeline, type PipelineResult } from '../src/pipeline';
import { ReceiptStore } from '../src/store/store';
import { parseTopic } from '../src/contradiction/parse';
import { detectContradictions } from '../src/contradiction/detect';
import type { IngestedDoc } from '../src/ingest/ingest';

const bytes = (n: string) => new Uint8Array(readFileSync(`tests/fixtures/REAL-LAYOUT-SYNTHETIC-${n}.pdf`));

function docOf(lines: string[]): IngestedDoc {
  return { pages: [{ page: 1, text_empty: false, lines: lines.map((text, i) => ({ n: i + 1, text })) }] } as unknown as IngestedDoc;
}
const topics = (lines: string[]) =>
  extractCandidates(docOf(lines)).filter((c) => c.field_type === 'topic' && c.proposal).map((c) => c.proposal!.value);

describe('topic forms in the schedule fixture', () => {
  it('attempts and verifies every intended topic row, and no exam, holiday or policy row', async () => {
    const store = new ReceiptStore();
    const res = await runPipeline(bytes('schedule'), store);
    if (!res.ok) throw new Error(res.detail);
    const r = res as Extract<PipelineResult, { ok: true }>;
    const t = r.units.filter((u) => u.candidate.field_type === 'topic');
    const quotes = t.map((u) => (u.first as { quote_text: string }).quote_text);
    expect(t.every((u) => u.first.status === 'VERIFIED')).toBe(true);
    expect(quotes.slice(0, 3)).toEqual(['Sep 9 Introduction to Signals', 'Mon Sep 16 Linear Systems and Convolution', '9/23 Fourier Series']);
    const values = t.map((u) => (u.first as { value: string }).value);
    expect(values).toEqual([
      'Introduction to Signals', 'Linear Systems and Convolution', 'Fourier Series', 'Z Transforms',
      'Heat Transfer Basics', 'Conduction in Solids',
      'Course Overview', 'Signals and Systems', 'Frequency Analysis', 'Digital Filters', 'Stability and Feedback',
    ]);
    for (const u of t) {
      const e = u.first as { value: string; quote_text: string };
      expect(e.quote_text).toContain(e.value);
    }
    const all = quotes.join(' | ');
    for (const bad of [/Midterm/, /holiday/, /Quiz/, /Reading Break/, /exam review/, /Students must/, /Policy row/, /Nov 1\b/]) expect(all).not.toMatch(bad);
    expect(r.units.filter((u) => u.candidate.field_type === 'topic' && u.final !== 'VERIFIED')).toEqual([]);
    expect(t.length).toBe(11);
  });
});

describe('topic forms per kind', () => {
  it('lecture, unit, module, chapter and part rows need text after the anchor', () => {
    expect(topics(['Lecture 1: Heat', 'Lec 2 - Mass transfer', 'Class 3: Energy', 'Session 4. Waves', 'Unit 2: Optics', 'Module 4 - Filters', 'Part 1: Basics', 'Chapter 5: Gases.'])).toEqual(
      ['Heat', 'Mass transfer', 'Energy', 'Waves', 'Optics', 'Filters', 'Basics', 'Gases'],
    );
    expect(topics(['Lecture 3', 'Unit 2', 'Chapter 5', 'Module 4:'])).toEqual([]);
  });
  it('date-anchored and bare numbered rows only count under a schedule heading', () => {
    const rows = ['Sep 9  Heat transfer', '1. Conduction'];
    expect(topics(rows)).toEqual([]);
    expect(topics(['Course Outline', ...rows])).toEqual(['Heat transfer', 'Conduction']);
    expect(topics(['Course Outline', 'Grading Policy', ...rows])).toEqual([]);
  });
  it('date-anchored rows: weekday, numeric date, one date only', () => {
    expect(topics(['Weekly Plan', 'Tue, Oct 1 Waves', '10/8 Optics', 'Oct 15 - Oct 17 Filters', 'Oct 22'])).toEqual(['Waves', 'Optics']);
  });
  it('exam, quiz, due, holiday, break and no-class rows are not topics', () => {
    const rows = ['Midterm Exam', 'Quiz 3 review', 'Homework due', 'Holiday: no class', 'Spring Break', 'Final exam review'];
    expect(topics(['Course Schedule', ...rows.map((r) => `Sep 9 ${r}`), ...rows.map((r) => `Lecture 2: ${r}`)])).toEqual([]);
  });
  it('the existing Week N form is unchanged', () => {
    expect(topics(['Week 3: Heat transfer.'])).toEqual(['Heat transfer']);
  });
});

describe('topic identity stays conservative', () => {
  it('labels are separate namespaces and unlabelled rows have none', () => {
    expect(parseTopic('Lecture 3: Heat')?.label).toBe('lecture 3');
    expect(parseTopic('Lec 3 - Heat')?.label).toBe('lecture 3');
    expect(parseTopic('Unit 3: Heat')?.label).toBe('unit 3');
    expect(parseTopic('Module 3: Heat')?.label).toBe('module 3');
    expect(parseTopic('Week 3: Heat')?.label).toBe('week 3');
    expect(parseTopic('Sep 9 Heat')).toBeNull();
    expect(parseTopic('3. Heat Transfer')).toBeNull();
  });
  it('different numbers or kinds never contradict, the same number with different text does', () => {
    const rec = (q: string, i: number) => ({ doc_sha256: 'x', receipt: { field_type: 'topic', status: 'VERIFIED', quote_text: q, value: q, page: 1, line_range: [i + 1, i + 1] } });
    const run = (qs: string[]) => detectContradictions(qs.map(rec) as never);
    const quotes = ['Lecture 1: Heat', 'Lecture 2: Waves', 'Unit 1: Optics', 'Module 1: Filters', 'Week 1: Sampling', 'Sep 9 Fourier', '1. Laplace'];
    expect(run(quotes)).toEqual([]);
    expect(run(['Lecture 1: Heat', 'Lecture 1: Waves'])).toHaveLength(1);
  });
});

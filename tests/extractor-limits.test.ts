import { describe, it, expect } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { runPipeline, type PipelineResult } from '../src/pipeline';
import { ReceiptStore } from '../src/store/store';
import { findDates } from '../src/extract/dates';
import { assessmentMentions } from '../src/contradiction/aliases';

/** One-page PDF, one text line per entry. Content is invented. */
async function pdf(lines: string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  lines.forEach((t, i) => page.drawText(t, { x: 50, y: 740 - i * 20, size: 11, font }));
  return doc.save();
}

async function run(lines: string[]) {
  const store = new ReceiptStore();
  const res = await runPipeline(await pdf(lines), store);
  if (!res.ok) throw new Error(res.detail);
  return { res: res as Extract<PipelineResult, { ok: true }>, store };
}

const quotes = (store: ReceiptStore): string[] =>
  store.entries().flatMap((e) => (e.receipt.status === 'REFUSED' ? [] : [e.receipt.quote_text]));
const contradictions = (store: ReceiptStore) => store.entries().filter((e) => e.receipt.status === 'CONTRADICTED');

describe('numbered labels versus day-first dates', () => {
  it('reads "March 3" in "Quiz 1 March 3", not "1 March"', () => {
    const d = findDates('Quiz 1 March 3');
    expect(d.map((x) => x.text)).toEqual(['March 3']);
    expect(d[0].day).toBe(3);
  });

  it('flags "Exam 1 April" (no day after) as a clash instead of reading 1 April', () => {
    const d = findDates('Exam 1 April');
    expect(d).toHaveLength(1);
    expect(d[0].labelNumberClash).toBe(true);
  });

  it('keeps plain day-first dates and does not treat a year as a day', () => {
    expect(findDates('due 3 March 2027')[0]).toMatchObject({ text: '3 March 2027', day: 3, year: 2027, labelNumberClash: false });
    expect(findDates('on 3rd March.')[0]).toMatchObject({ day: 3, labelNumberClash: false });
  });

  it('does not report a false contradiction for "Quiz 1 is due March 3." and "Quiz 1 March 3"', async () => {
    const { store } = await run(['Quiz 1 is due March 3.', 'Quiz 1 March 3']);
    expect(contradictions(store)).toEqual([]);
    expect(quotes(store).some((q) => /Quiz 1 March$/.test(q))).toBe(false);
  });

  it('refuses "Exam 1 April" rather than proposing the date 1 April', async () => {
    const { res, store } = await run(['Exam 1 April']);
    expect(quotes(store).some((q) => /1 April/.test(q))).toBe(false);
    const refused = res.units.filter((u) => u.first.status === 'REFUSED');
    expect(refused.length).toBeGreaterThan(0);
    for (const e of store.entries()) if (e.receipt.status === 'REFUSED') expect(e.receipt.quote_text).toBeNull();
  });
});

describe('label vocabulary', () => {
  it('does not treat "The final meeting" or "Exam review session" as labels', () => {
    expect(assessmentMentions('The final meeting is on ')).toEqual([]);
    expect(assessmentMentions('Exam review session on ')).toEqual([]);
  });

  it('still reads real labels', () => {
    expect(assessmentMentions('Final Exam ').map((m) => m.label)).toEqual(['final exam']);
    expect(assessmentMentions('Final (classroom) ').map((m) => m.label)).toEqual(['final exam']);
    expect(assessmentMentions('December 16th Final.').map((m) => m.label)).toEqual(['final exam']);
    expect(assessmentMentions('Exam Date: ').map((m) => m.label)).toEqual(['exam']);
  });

  it('does not contradict "Final Exam May 5" with "The final meeting is on May 3"', async () => {
    const { store } = await run(['Final Exam May 5', 'The final meeting is on May 3 in the hall.']);
    expect(contradictions(store)).toEqual([]);
    expect(quotes(store).some((q) => /final meeting/i.test(q))).toBe(false);
  });

  it('does not contradict two "exam review session" dates', async () => {
    const { store } = await run(['Exam review session on March 3.', 'Exam review session on March 10.']);
    expect(contradictions(store)).toEqual([]);
  });

  it('still finds a genuine disagreement between two final exam dates', async () => {
    const { store } = await run(['Final Exam May 5', 'The Final Exam is on May 7.']);
    expect(contradictions(store).length).toBeGreaterThan(0);
  });
});

describe('sentence boundaries in the left-context scan', () => {
  it('does not carry "Midterm I will be hard." into the quote of the next sentence', async () => {
    const { store } = await run(['Midterm I will be hard. Exam 1 April 4']);
    const q = quotes(store);
    expect(q.some((x) => /will be hard/.test(x))).toBe(false);
    expect(q.every((x) => !/Exam 1 April$/.test(x))).toBe(true);
  });
});

describe('day-first dates followed by a number (outside label context)', () => {
  it('reads "1 March 5 pm" and "10 March 2 sections" as day-first', () => {
    expect(findDates('Final Exam due 1 March 5 pm.')[0]).toMatchObject({ text: '1 March', month: 2, day: 1, labelNumberClash: false });
    expect(findDates('Midterm due 10 March 2 sections are graded')[0]).toMatchObject({ text: '10 March', month: 2, day: 10 });
  });

  it('still prefers month-first after a label word, even in capitals', () => {
    expect(findDates('QUIZ 1 March 3').map((x) => x.text)).toEqual(['March 3']);
    expect(findDates('Exam 1 March 5 pm')[0]).toMatchObject({ text: '1 March', labelNumberClash: true });
  });

  it('does not contradict "Final Exam due March 1." with "Final Exam due 1 March 5 pm."', async () => {
    const { store } = await run(['Final Exam due March 1.', 'Final Exam due 1 March 5 pm.']);
    expect(contradictions(store)).toEqual([]);
  });

  it('does not contradict "Midterm due March 10" with "Midterm due 10 March 2 sections are graded"', async () => {
    const { store } = await run(['Midterm due March 10.', 'Midterm due 10 March 2 sections are graded.']);
    expect(contradictions(store)).toEqual([]);
  });
});

describe('restored final-exam phrasings', () => {
  it.each(['The final is on May 7.', 'The final will be held May 7.', 'Final exam period: May 7.'])('contradicts "Final Exam May 5" with "%s"', async (line) => {
    const { store } = await run(['Final Exam May 5', line]);
    expect(contradictions(store).length).toBeGreaterThan(0);
  });

  it('still ignores "The final meeting is on May 3" and "The final exam period is long"', async () => {
    expect(assessmentMentions('The final meeting is on ')).toEqual([]);
    expect(assessmentMentions('The final exam period is long ')).toEqual([]);
  });
});

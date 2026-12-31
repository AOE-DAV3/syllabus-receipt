import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { ingestPdf } from '../src/ingest/ingest';
import { runPipeline, type PipelineResult, type Unit } from '../src/pipeline';
import { ReceiptStore } from '../src/store/store';
import type { Evidence } from '../src/store/receipt';

const bytes = (n: string) => new Uint8Array(readFileSync(`tests/fixtures/REAL-LAYOUT-SYNTHETIC-${n}.pdf`));

async function run(n: string) {
  const store = new ReceiptStore();
  const res = await runPipeline(bytes(n), store);
  if (!res.ok) throw new Error(res.detail);
  return { res: res as Extract<PipelineResult, { ok: true }>, store };
}

const quoted = (u: Unit): Evidence | null => (u.first.status === 'REFUSED' ? null : (u.first as Evidence));
const find = (units: Unit[], re: RegExp): Unit[] => units.filter((u) => re.test(quoted(u)?.quote_text ?? ''));

/** True when a CONTRADICTED ledger entry has a side matching `a` and a counterpart matching `b`. */
function contradicts(store: ReceiptStore, a: RegExp, b: RegExp): boolean {
  return store.entries().some((e) => {
    const r = e.receipt;
    return r.status === 'CONTRADICTED' && a.test(r.quote_text) && b.test(r.counterpart.quote_text);
  });
}

describe('real-layout multi-page fixture', () => {
  it('ingests superscripts into their line and keeps word spaces', async () => {
    const r = await ingestPdf(bytes('syllabus'));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const all = r.doc.pages.flatMap((p) => p.lines.map((l) => l.text));
    expect(all).toContain('Midterm Exam 1 (September 27th)');
    expect(all).toContain('Midterm Exam 2 (November 1st)');
    expect(all).toContain('Final Exam (December 8th) (Non-Cumulative)');
    expect(all).toContain('Exam Date: December 16th');
    expect(all).toContain('Final (classroom) December 16th, 2024');
    expect(all).toContain('for Midterm-II; December 16th Final.');
    expect(all.filter((t) => /^(?:st|nd|rd|th)$/.test(t))).toEqual([]);
  });

  it('attempts fields and reconciles', async () => {
    const { res } = await run('syllabus');
    expect(res.counts.attempted).toBeGreaterThan(0);
    expect(res.reconciliation.ok).toBe(true);
    const c = res.counts;
    expect(c.verified + c.contradicted + c.refused).toBe(c.attempted);
  });

  it('never proposes the unlabelled header/footer date as an assessment date', async () => {
    const { res } = await run('syllabus');
    const dates = res.units.filter((u) => u.candidate.field_type === 'due_date');
    expect(dates.length).toBeGreaterThan(0);
    expect(res.units.filter((u) => /08\/09\/2024/.test(JSON.stringify(u.candidate)))).toEqual([]);
  });

  it('extracts weights from tables, separate cells and parenthesised prose, and refuses the compound line', async () => {
    const { res } = await run('syllabus');
    const w = (re: RegExp) => find(res.units.filter((u) => u.candidate.field_type === 'assessment_weight'), re);
    expect(w(/^Homework \(submit online\) 10%$/)).toHaveLength(1);
    expect(w(/^Midterm-I 30%$/)).toHaveLength(1);
    expect(w(/^Midterm-II 30%$/)).toHaveLength(1);
    expect(w(/^Final 30%$/)).toHaveLength(1);
    // A total row is not an assessment weight and is not attempted.
    expect(w(/^Total 100%$/)).toHaveLength(0);
    expect(res.units.filter((u) => /Total/.test(JSON.stringify(u.candidate)))).toEqual([]);
    expect(w(/^Home Work \(Please Read\): \(10%\)$/)).toHaveLength(1);
    expect(w(/^Attendance: \(0%\)$/)).toHaveLength(1);
    const exams = res.units.find((u) => u.candidate.abstain && /90%/.test(u.candidate.abstain.value ?? ''));
    expect(exams?.first).toMatchObject({ status: 'REFUSED', reason: 'AMBIGUOUS', quote_text: null, page: null, line_range: null });
  });

  it('extracts the numbered schedule rows as topics', async () => {
    const { res } = await run('syllabus');
    const t = res.units.filter((u) => u.candidate.field_type === 'topic');
    expect(t.map((u) => u.candidate.proposal?.value)).toEqual(['Crystalline Structures', 'Defects and Diffusion', 'Phase Diagrams']);
    expect(find(t, /^1\. Crystalline Structures 2$/)).toHaveLength(1);
  });

  it('extracts exam dates split over lines, with superscripts, as contiguous quotes with covering line ranges', async () => {
    const { res } = await run('syllabus');
    const d = (re: RegExp) => find(res.units.filter((u) => u.candidate.field_type === 'due_date'), re);
    expect(d(/^Midterm Exam 1 \(September 27th\)$/)).toHaveLength(1);
    expect(d(/^Midterm Exam 2 \(November 1st\)$/)).toHaveLength(1);
    expect(d(/^Final Exam \(December 8th\)$/)).toHaveLength(1);
    expect(d(/^Midterm-I during class hour October 2nd$/)).toHaveLength(1);
    expect(d(/^Midterm-II during class hour November 6th$/)).toHaveLength(1);
    expect(d(/^Final \(classroom\) December 16th, 2024$/)).toHaveLength(1);
    expect(d(/^October 2nd for Midterm-I$/)).toHaveLength(1);
    expect(d(/^November 6th for Midterm-II$/)).toHaveLength(1);
    expect(d(/^December 16th Final$/)).toHaveLength(1);
    const split = d(/^Final Exam date and time Exam Date: December 16th , 2025$/);
    expect(split).toHaveLength(1);
    const e = quoted(split[0])!;
    expect(e.page).toBe(1);
    expect(e.line_range[1] - e.line_range[0]).toBeGreaterThanOrEqual(4);
  });

  it('detects the seeded contradictions and never picks a winner', async () => {
    const { res, store } = await run('syllabus');
    expect(contradicts(store, /September 27th/, /October 2nd/)).toBe(true);
    expect(contradicts(store, /November 1st/, /November 6th/)).toBe(true);
    expect(contradicts(store, /December 8th/, /December 16th Final/)).toBe(true);
    expect(contradicts(store, /December 16th, 2024/, /December 16th , 2025/)).toBe(true);
    // year-less vs year-ful is a precision difference, not a contradiction
    expect(contradicts(store, /December 8th/, /2024|2025/)).toBe(false);
    expect(contradicts(store, /December 16th Final/, /2024|2025/)).toBe(false);
    for (const e of store.entries()) {
      if (e.receipt.status !== 'CONTRADICTED') continue;
      expect(e.receipt.counterpart.quote_text).not.toBe(e.receipt.quote_text);
    }
    expect(res.counts.contradicted).toBeGreaterThan(0);
  });
});

describe('real-layout formats fixture', () => {
  it('reads label and percent from separate lines', async () => {
    const { res } = await run('formats');
    // Fix 4: FIELD_ABSENT refusals (midterm and final have dates but no weight of their own) are not quoted, so quoted() drops them here.
    const w = res.units.filter((u) => u.candidate.field_type === 'assessment_weight' && quoted(u));
    expect(w.map((u) => quoted(u)?.quote_text)).toEqual(['Homework 10%', 'Quizzes 20%', 'Project 30%', 'Exams 40%']);
    expect(res.reconciliation.ok).toBe(true);
  });

  it('reads March 3, 3rd March, 03/03/2026 and exam dates without "due"', async () => {
    const { res } = await run('formats');
    const q = res.units.filter((u) => u.candidate.field_type === 'due_date').map((u) => quoted(u)?.quote_text);
    expect(q).toEqual([
      'Quiz 1 is due March 3.',
      'Project report is due 3rd March.',
      'Lab 2 is due 03/03/2026.',
      'Midterm Exam on March 3',
      'Midterm Exam rescheduled to 4 March',
      'Final Exam 03/03/2026',
      'Final Exam: March 3',
    ]);
  });

  it('contradicts year-less dates that differ and not year-less vs year-ful for the same day', async () => {
    const { store } = await run('formats');
    expect(contradicts(store, /Midterm Exam on March 3/, /rescheduled to 4 March/)).toBe(true);
    expect(contradicts(store, /Final Exam 03\/03\/2026/, /Final Exam: March 3/)).toBe(false);
    expect(contradicts(store, /Final Exam: March 3/, /Final Exam 03\/03\/2026/)).toBe(false);
  });
});

describe('real-layout column fixture', () => {
  it('refuses to pair labels with percents by position when columns are listed separately', async () => {
    const { res } = await run('columns');
    expect(res.units.length).toBeGreaterThan(0);
    // Fix 4: the fixture also names labels with no date, so it carries FIELD_ABSENT refusals next to the AMBIGUOUS ones.
    for (const u of res.units.filter((x) => x.candidate.abstain?.reason !== 'FIELD_ABSENT')) {
      expect(u.first).toMatchObject({ status: 'REFUSED', reason: 'AMBIGUOUS', quote_text: null, page: null, line_range: null });
    }
    expect(res.reconciliation.ok).toBe(true);
  });
});

describe('buffer handling (not a regression test for the layout fix)', () => {
  it('ingests a File-derived buffer without detaching or altering it', async () => {
    const original = bytes('syllabus');
    const f = new File([original], 'upload.pdf', { type: 'application/pdf' });
    const fromFile = new Uint8Array(await f.arrayBuffer());
    const before = fromFile.byteLength;
    const r = await ingestPdf(fromFile);
    expect(r.ok).toBe(true);
    expect(fromFile.byteLength).toBe(before);
    expect(Buffer.from(fromFile).equals(Buffer.from(original))).toBe(true);
    const again = await ingestPdf(fromFile);
    expect(again.ok && r.ok && again.doc.sha256 === r.doc.sha256).toBe(true);
  });
});

import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { runPipeline, type PipelineResult } from '../src/pipeline';
import { ReceiptStore } from '../src/store/store';
import { buildView } from '../src/view/model';
import { ReceiptView } from '../src/view/Sections';
import type { RefusedReceipt } from '../src/store/receipt';

type Ok = Extract<PipelineResult, { ok: true }>;

async function pdfWith(pages: string[][]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const lines of pages) {
    const p = doc.addPage([612, 792]);
    lines.forEach((t, i) => p.drawText(t, { x: 50, y: 740 - i * 18, size: 11, font }));
  }
  return new Uint8Array(await doc.save());
}

async function run(pages: string[][]): Promise<{ res: Ok; store: ReceiptStore; bytes: Uint8Array }> {
  const bytes = await pdfWith(pages);
  const store = new ReceiptStore();
  const res = await runPipeline(bytes, store);
  if (!res.ok) throw new Error(res.detail);
  return { res: res as Ok, store, bytes };
}

const absent = (res: Ok): RefusedReceipt[] =>
  res.units.map((u) => u.first).filter((r): r is RefusedReceipt => r.status === 'REFUSED' && r.reason === 'FIELD_ABSENT');

// A label with a weight but no date, and a final exam with both.
const DOC = [
  'Grading',
  'Midterm exam is worth 30% of the final grade.',
  'Final exam is worth 40% of the final grade.',
  'The final exam is on December 8.',
];

describe('FIELD_ABSENT refusals (attempted-set rule)', () => {
  it('a label with a weight but no date gets a FIELD_ABSENT date refusal with a search scope', async () => {
    const { res } = await run([DOC]);
    const a = absent(res);
    expect(a).toHaveLength(1);
    expect(a[0].field_type).toBe('due_date');
    expect(a[0].search_scope).toBe('all 1 pages searched for a due or exam date near label midterm exam; no candidate accepted by the extractor');
    expect(a[0].value).toBeNull();
  });

  it('a label with a date but no weight gets a FIELD_ABSENT weight refusal', async () => {
    const { res } = await run([['Grading', 'The final exam is on December 8.']]);
    const a = absent(res);
    expect(a.map((r) => r.field_type)).toEqual(['assessment_weight']);
    expect(a[0].search_scope).toMatch(/a weight near label final exam/);
  });

  it('a document that never mentions a midterm gets no midterm refusal', async () => {
    const { res } = await run([['Grading', 'Final exam is worth 40% of the final grade.', 'Final exam is on December 8.']]);
    expect(absent(res)).toHaveLength(0);
    expect(res.units.some((u) => /midterm/.test((u.first as RefusedReceipt).search_scope ?? ''))).toBe(false);
  });

  it('FIELD_ABSENT receipts have null quote, page and line range, and location only in the diagnostic', async () => {
    const { res } = await run([DOC]);
    for (const r of absent(res)) {
      expect(r.quote_text).toBeNull();
      expect(r.page).toBeNull();
      expect(r.line_range).toBeNull();
      expect(r.nearest_line_diagnostic).toMatchObject({ page: 1, line: 2 });
    }
  });

  it('counts reconcile with FIELD_ABSENT records included', async () => {
    const { res } = await run([DOC]);
    expect(res.reconciliation.ok).toBe(true);
    expect(res.counts.verified + res.counts.contradicted + res.counts.refused).toBe(res.counts.attempted);
    expect(res.counts.refused).toBe(1);
  });

  it('a field that is present is never also refused FIELD_ABSENT', async () => {
    const { res } = await run([DOC]);
    const absentFor = absent(res).map((r) => `${r.field_type}|${r.search_scope}`);
    expect(absentFor.some((s) => /final exam/.test(s))).toBe(false);
    expect(absentFor.some((s) => s.startsWith('assessment_weight') && /midterm/.test(s))).toBe(false);
  });

  it('numbered siblings share a family, so Midterm 1 with a weight does not refuse Midterm 2', async () => {
    const { res } = await run([['Grading', 'Midterm 1 is worth 15% of the final grade.', 'Midterm 2 is worth 15% of the final grade.', 'Midterm 1 is on March 3.', 'Midterm 2 is on April 7.']]);
    expect(absent(res)).toHaveLength(0);
  });

  it('a schedule heading with no topic rows gets one FIELD_ABSENT topic refusal', async () => {
    const { res } = await run([['Course Schedule', 'To be announced in class.']]);
    const a = absent(res);
    expect(a).toHaveLength(1);
    expect(a[0].field_type).toBe('topic');
    expect(a[0].search_scope).toMatch(/after a schedule heading/);
  });

  it('no schedule heading and no topics gives no topic refusal', async () => {
    const { res } = await run([['Welcome to the course.']]);
    expect(absent(res)).toHaveLength(0);
  });

  it('the store accepts the receipts and replays them', async () => {
    const { res, store, bytes } = await run([DOC]);
    const replayed = ReceiptStore.replay(store.exportJson(), [res.doc]);
    expect(replayed.entries().filter((e) => e.receipt.status === 'REFUSED' && (e.receipt as RefusedReceipt).reason === 'FIELD_ABSENT')).toHaveLength(1);
    expect(bytes.length).toBeGreaterThan(0);
    const bad = new ReceiptStore();
    bad.registerDocument(res.doc);
    expect(() => bad.append(res.doc.sha256, { ...absent(res)[0], quote_text: 'x' } as unknown as RefusedReceipt)).toThrow();
  });

  it('the refusal ledger shows the reason and the search scope', async () => {
    const { res, store } = await run([DOC]);
    const entries = store.entries().filter((e) => e.doc_sha256 === res.doc.sha256);
    const model = buildView(entries, res.counts);
    if (!model.ok) throw new Error(model.reason);
    const html = renderToStaticMarkup(<ReceiptView model={model} diagnostics={res.diagnostics} />);
    expect(html).toContain('FIELD_ABSENT');
    expect(html).toContain('no candidate accepted by the extractor');
    expect(html).not.toContain('not stated in the document');
    expect(html).toContain('Search scope: all 1 pages searched for a due or exam date near label midterm exam');
  });

  it('the two seeded samples are unchanged: every label there has a weight and a date', async () => {
    // Recorded for Fix 4: the rule added no FIELD_ABSENT refusals to either sample, so 41 and 6 stand because of
    // the document contents, not because the rule was tuned.
    const { readFileSync } = await import('node:fs');
    for (const [file, n] of [['SEEDED-SYNTHETIC-contradictions.pdf', 41], ['SEEDED-SYNTHETIC-clean-syllabus.pdf', 6]] as const) {
      const store = new ReceiptStore();
      const res = await runPipeline(new Uint8Array(readFileSync(`public/samples/${file}`)), store);
      if (!res.ok) throw new Error(res.detail);
      expect(res.counts.attempted).toBe(n);
      expect(absent(res as Ok)).toHaveLength(0);
      expect(res.reconciliation.ok).toBe(true);
    }
  });
});

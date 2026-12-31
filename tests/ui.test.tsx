import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { runPipeline } from '../src/pipeline';
import { ReceiptStore } from '../src/store/store';
import { buildView } from '../src/view/model';
import { ReceiptView } from '../src/view/Sections';
import { App, Outcome, analyse } from '../src/ui/App';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { diagnose } from '../src/pipeline';
import { DiagnosticsLine } from '../src/view/Sections';

const walk = (d: string): string[] =>
  readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const sample = (n: string) => new Uint8Array(readFileSync(join('public/samples', n)));

async function view(file: string) {
  const store = new ReceiptStore();
  const res = await runPipeline(sample(file), store);
  if (!res.ok) throw new Error('rejected');
  const entries = store.entries().filter((e) => e.doc_sha256 === res.doc.sha256);
  return { res, entries, model: buildView(entries, res.counts), diag: res.diagnostics };
}

describe('view model and sections', () => {
  it('SEEDED sample: counts reconcile, 12 side by side pairs, refusal ledger present', async () => {
    const { model, diag } = await view('SEEDED-SYNTHETIC-contradictions.pdf');
    expect(model.ok).toBe(true);
    if (!model.ok) return;
    expect(model.contradictions).toHaveLength(12);
    expect(model.refusals.length).toBeGreaterThan(0);
    const html = renderToStaticMarkup(<ReceiptView model={model} diagnostics={diag} />);
    expect(html).toContain('Attempted 41 = verified 16 + contradicted 24 + refused 1');
    expect(html).toContain('Refusal ledger');
    expect(html).toContain('Contradiction ledger');
    expect(html).toContain('<details>');
    expect((html.match(/class="pair"/g) ?? []).length).toBe(12);
    // clean view never lists a contradicted or refused field
    const cleanSection = html.slice(html.indexOf('data-testid="clean"'), html.indexOf('data-testid="contradictions"'));
    expect(cleanSection).not.toContain('REFUSED');
    expect(cleanSection).not.toContain('CONTRADICTED');
  });
  it('clean sample has no contradictions and shows only VERIFIED rows', async () => {
    const { model } = await view('SEEDED-SYNTHETIC-clean-syllabus.pdf');
    expect(model.ok).toBe(true);
    if (!model.ok) return;
    expect(model.contradictions).toHaveLength(0);
    expect(model.counts.contradicted).toBe(0);
    expect(model.clean.length).toBeGreaterThan(0);
    expect(model.topics.length).toBeGreaterThan(0);
  });
  it('every verified, uncontradicted field in the header is shown in a section', async () => {
    const { model, diag } = await view('SEEDED-SYNTHETIC-clean-syllabus.pdf');
    if (!model.ok) throw new Error('model');
    expect(model.clean.length + model.topics.length).toBe(model.counts.verified);
    const html = renderToStaticMarkup(<ReceiptView model={model} diagnostics={diag} />);
    expect(html).toContain('Weekly topics');
    const topicSection = html.slice(html.indexOf('data-testid="topics"'), html.indexOf('data-testid="contradictions"'));
    for (const t of model.topics) expect(topicSection).toContain(t.evidence.value.replace(/&/g, '&amp;').replace(/'/g, '&#x27;'));
    expect((topicSection.match(/<details>/g) ?? []).length).toBe(model.topics.length);
  });
  it('refuses to render when counts do not reconcile', async () => {
    const { entries, res, diag } = await view('SEEDED-SYNTHETIC-contradictions.pdf');
    const bad = buildView(entries, { ...res.counts, verified: res.counts.verified + 1 });
    expect(bad.ok).toBe(false);
    const html = renderToStaticMarkup(<ReceiptView model={bad} diagnostics={diag} />);
    expect(html).toContain('refuse-render');
    expect(html).not.toContain('Contradiction ledger');
    expect(html).not.toContain('class="counts"');
    const mismatchLedger = buildView(entries.slice(1), res.counts);
    expect(mismatchLedger.ok).toBe(false);
  });
  it('App renders the controls', () => {
    const html = renderToStaticMarkup(<App />);
    expect(html).toContain('Upload PDF');
    expect(html).toContain('Load sample SEEDED document');
    expect(html).toContain('Load sample clean syllabus');
  });
});

describe('source rules', () => {
  const files = [...walk('src/view'), ...walk('src/ui')].filter((f) => /\.(tsx?|css)$/.test(f));
  it('src/view does not import extract', () => {
    const bad = walk('src/view').filter((f) => /from\s+['"][^'"]*extract|import\(['"][^'"]*extract/.test(readFileSync(f, 'utf8')));
    expect(bad).toEqual([]);
  });
  it('no reminders, calendar, study-time or edit controls in UI source', () => {
    const banned = /\b(reminder|remind|calendar|\.ics|study[- ]?time|study[- ]?plan|schedule|resolve|edit|contentEditable|textarea)\b/i;
    const hits = files.filter((f) => banned.test(readFileSync(f, 'utf8')));
    expect(hits).toEqual([]);
    const inputs = files.flatMap((f) => readFileSync(f, 'utf8').match(/<input[^>]*>/g) ?? []);
    expect(inputs.every((i) => /type="file"/.test(i))).toBe(true);
  });
});

describe('zero-candidate diagnostics and errors', () => {
  const pdfWith = async (pages: string[][]): Promise<Uint8Array> => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (const lines of pages) {
      const p = doc.addPage([612, 792]);
      lines.forEach((t, i) => p.drawText(t, { x: 50, y: 740 - i * 18, size: 11, font }));
    }
    return new Uint8Array(await doc.save());
  };
  const render = async (bytes: Uint8Array) => renderToStaticMarkup(<Outcome state={await analyse(bytes, 'x.pdf')} />);

  it('text with no matching patterns shows pages, lines, candidates and a reason', async () => {
    const html = await render(await pdfWith([['Welcome to the course.', 'We meet on Tuesdays in the main hall.'], ['Please be kind to each other.']]));
    expect(html).toContain('diagnostic-zero');
    expect(html).toContain('Pages read 2, lines extracted 3, candidates attempted 0.');
    expect(html).toContain('text was found but no weight, due date or topic patterns matched');
  });
  it('a PDF with no text layer says so', async () => {
    const html = await render(await pdfWith([[], []]));
    expect(html).toContain('Pages read 2, lines extracted 0, candidates attempted 0.');
    expect(html).toContain('no text layer on any page');
    expect(html).toContain('Pages with no text: 1, 2.');
  });
  it('an ingest error is shown as an error, never an empty result', async () => {
    const html = await render(new TextEncoder().encode('not a pdf at all'));
    expect(html).toContain('data-testid="rejected"');
    expect(html).toContain('This file is not a PDF.');
    expect(html).not.toContain('Attempted');
  });
  it('every successful run shows a small pages/lines/candidates line', async () => {
    const html = await render(sample('SEEDED-SYNTHETIC-clean-syllabus.pdf'));
    expect(html).toMatch(/Pages read \d+, lines extracted \d+, candidates attempted 6\./);
    expect(html).not.toContain('diagnostic-zero');
  });
  it('attempted 0 cannot render without a reason', () => {
    const d = { pages: 1, lines: 4, lines_per_page: [4], empty_pages: [], attempted: 0, reason: null };
    const html = renderToStaticMarkup(<DiagnosticsLine d={d} />);
    expect(html).toContain('Reason: unknown');
    expect(diagnose({ sha256: 'a', pages: [{ page: 1, lines: [{ n: 1, text: 'hi' }], text_empty: false }] }, 0).reason).toBeTruthy();
  });
});

describe('REFUSED receipts match the spec', () => {
  it('ledger rows show no page, line or quote as a source; nearest line is separately labelled', async () => {
    const { model, entries, diag } = await view('SEEDED-SYNTHETIC-contradictions.pdf');
    if (!model.ok) throw new Error('model');
    expect(model.refusals.length).toBeGreaterThan(0);
    const html = renderToStaticMarkup(<ReceiptView model={model} diagnostics={diag} />);
    const ledger = html.slice(html.indexOf('data-testid="refusals"'));
    expect(ledger).toContain('claimed value (unverified)');
    expect(ledger).toContain('Nearest line (diagnostic, not a source)');
    const stripped = ledger.replace(/<p class="nearest"[\s\S]*?<\/p>/g, '');
    expect(stripped).not.toMatch(/page \d|line \d|<blockquote/);
    for (const r of model.refusals) {
      expect(r.receipt).toMatchObject({ quote_text: null, page: null, line_range: null });
      expect(r.receipt.search_scope).not.toMatch(/page \d|line \d/);
    }
    // JSON export of the ledger
    const store = new ReceiptStore();
    const res = await runPipeline(sample('SEEDED-SYNTHETIC-contradictions.pdf'), store);
    if (!res.ok) throw new Error('rejected');
    const refused = (JSON.parse(store.exportJson()) as { log: Array<{ receipt: Record<string, unknown> }> }).log.map((e) => e.receipt).filter((r) => r.status === 'REFUSED');
    expect(refused.length).toBe(entries.filter((e) => e.receipt.status === 'REFUSED').length);
    for (const r of refused) {
      expect(r.quote_text).toBeNull();
      expect(r.page).toBeNull();
      expect(r.line_range).toBeNull();
      expect(r.nearest_line_diagnostic).toMatchObject({ page: expect.any(Number), line: expect.any(Number), text: expect.any(String) });
    }
  });
});

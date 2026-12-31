import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { runPipeline } from '../src/pipeline';
import { ReceiptStore } from '../src/store/store';
import { buildView } from '../src/view/model';
import { ReceiptView } from '../src/view/Sections';
import { App } from '../src/ui/App';

const walk = (d: string): string[] =>
  readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const sample = (n: string) => new Uint8Array(readFileSync(join('public/samples', n)));

async function view(file: string) {
  const store = new ReceiptStore();
  const res = await runPipeline(sample(file), store);
  if (!res.ok) throw new Error('rejected');
  const entries = store.entries().filter((e) => e.doc_sha256 === res.doc.sha256);
  return { res, entries, model: buildView(entries, res.counts) };
}

describe('view model and sections', () => {
  it('SEEDED sample: counts reconcile, 12 side by side pairs, refusal ledger present', async () => {
    const { model } = await view('SEEDED-SYNTHETIC-contradictions.pdf');
    expect(model.ok).toBe(true);
    if (!model.ok) return;
    expect(model.contradictions).toHaveLength(12);
    expect(model.refusals.length).toBeGreaterThan(0);
    const html = renderToStaticMarkup(<ReceiptView model={model} />);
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
    const { model } = await view('SEEDED-SYNTHETIC-clean-syllabus.pdf');
    if (!model.ok) throw new Error('model');
    expect(model.clean.length + model.topics.length).toBe(model.counts.verified);
    const html = renderToStaticMarkup(<ReceiptView model={model} />);
    expect(html).toContain('Weekly topics');
    const topicSection = html.slice(html.indexOf('data-testid="topics"'), html.indexOf('data-testid="contradictions"'));
    for (const t of model.topics) expect(topicSection).toContain(t.evidence.value.replace(/&/g, '&amp;').replace(/'/g, '&#x27;'));
    expect((topicSection.match(/<details>/g) ?? []).length).toBe(model.topics.length);
  });
  it('refuses to render when counts do not reconcile', async () => {
    const { entries, res } = await view('SEEDED-SYNTHETIC-contradictions.pdf');
    const bad = buildView(entries, { ...res.counts, verified: res.counts.verified + 1 });
    expect(bad.ok).toBe(false);
    const html = renderToStaticMarkup(<ReceiptView model={bad} />);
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

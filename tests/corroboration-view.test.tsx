import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { runPipeline } from '../src/pipeline';
import { ReceiptStore } from '../src/store/store';
import { buildView } from '../src/view/model';
import { ReceiptView } from '../src/view/Sections';

async function html(fixture: string): Promise<string> {
  const store = new ReceiptStore();
  const res = await runPipeline(new Uint8Array(readFileSync(`tests/fixtures/REAL-LAYOUT-SYNTHETIC-${fixture}.pdf`)), store);
  if (!res.ok) throw new Error(res.detail);
  const model = buildView(store.entries().filter((e) => e.doc_sha256 === res.doc.sha256), res.counts);
  if (!model.ok) throw new Error(model.reason);
  return renderToStaticMarkup(<ReceiptView model={model} diagnostics={res.diagnostics} />);
}

describe('corroborating_locations in the receipt detail', () => {
  it('shows "Also stated at" in small text when present', async () => {
    const out = await html('corroboration');
    expect(out).toMatch(/<small[^>]*data-testid="also-stated"[^>]*>Also stated at: p\. 2 line \d+; p\. 3 line \d+<\/small>/);
  });

  it('shows nothing when absent', async () => {
    const out = await html('corroboration-labels');
    expect(out).not.toContain('Also stated at');
  });
});

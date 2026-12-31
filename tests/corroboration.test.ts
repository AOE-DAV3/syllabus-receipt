import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { runPipeline, type PipelineResult } from '../src/pipeline';
import { ReceiptStore } from '../src/store/store';
import type { VerifiedReceipt } from '../src/store/receipt';

async function run(n: string) {
  const store = new ReceiptStore();
  const res = await runPipeline(new Uint8Array(readFileSync(`tests/fixtures/REAL-LAYOUT-SYNTHETIC-${n}.pdf`)), store);
  if (!res.ok) throw new Error(res.detail);
  return { res: res as Extract<PipelineResult, { ok: true }>, store };
}

describe('corroboration of repeated label and value', () => {
  it('folds a verified repeat on other pages into corroborating_locations on the first occurrence', async () => {
    const { res } = await run('corroboration');
    const finals = res.units.filter((u) => /Final exam: 30 percent/.test((u.first as VerifiedReceipt).quote_text ?? ''));
    expect(finals).toHaveLength(1);
    const r = finals[0].first as VerifiedReceipt;
    expect(r.status).toBe('VERIFIED');
    expect(r.page).toBe(1);
    expect(r.corroborating_locations?.map((l) => l.page)).toEqual([2, 3]);
    expect(finals[0].final).toBe('VERIFIED');
  });

  it('keeps a different value under the same label as a contradiction, never folded', async () => {
    const { res, store } = await run('corroboration');
    const projects = res.units.filter((u) => /Project:/.test((u.first as VerifiedReceipt).quote_text ?? ''));
    expect(projects).toHaveLength(2);
    expect(projects.every((u) => u.final === 'CONTRADICTED')).toBe(true);
    expect(store.entries().some((e) => e.receipt.status === 'CONTRADICTED')).toBe(true);
  });

  it('leaves a repeat on the same page refused AMBIGUOUS_MATCH (the verifier cannot narrow by line)', async () => {
    const { res } = await run('corroboration');
    const amb = res.units.filter((u) => u.first.status === 'REFUSED' && u.first.reason === 'AMBIGUOUS_MATCH');
    expect(amb).toHaveLength(2);
    for (const u of amb) {
      expect(u.first.quote_text).toBeNull();
      expect(u.first.page).toBeNull();
      expect(u.first.line_range).toBeNull();
    }
  });

  it('does not fold the same value under different labels', async () => {
    const { res } = await run('corroboration-labels');
    const v = res.units.filter((u) => u.first.status === 'VERIFIED') as Array<{ first: VerifiedReceipt }>;
    expect(v).toHaveLength(2);
    expect(v.every((u) => u.first.corroborating_locations === undefined)).toBe(true);
  });

  it('keeps attempted = verified + contradicted + refused and does not count folded repeats as attempted', async () => {
    for (const n of ['corroboration', 'corroboration-labels']) {
      const { res } = await run(n);
      const c = res.counts;
      expect(c.verified + c.contradicted + c.refused).toBe(c.attempted);
      expect(res.reconciliation.ok).toBe(true);
    }
    const { res } = await run('corroboration');
    // 3 stated "Final exam" occurrences count once.
    expect(res.units.filter((u) => /Final exam: 30/.test((u.first as VerifiedReceipt).quote_text ?? ''))).toHaveLength(1);
  });
});

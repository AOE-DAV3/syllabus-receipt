import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { runPipeline, type PipelineResult, type Unit } from '../src/pipeline';
import { ReceiptStore } from '../src/store/store';
import type { Evidence } from '../src/store/receipt';

type Ok = Extract<PipelineResult, { ok: true }>;

async function run(): Promise<Ok> {
  const res = await runPipeline(new Uint8Array(readFileSync('tests/fixtures/REAL-LAYOUT-SYNTHETIC-column-schedule.pdf')), new ReceiptStore());
  if (!res.ok) throw new Error(res.detail);
  return res as Ok;
}
const onPage = (res: Ok, page: number): Unit[] =>
  res.units.filter((u) => u.candidate.page === page && u.candidate.abstain?.reason !== 'FIELD_ABSENT');
const quote = (u: Unit): string | null => (u.first.status === 'REFUSED' ? null : (u.first as Evidence).quote_text);
const allRefusedAmbiguous = (us: Unit[]): boolean =>
  us.every((u) => u.first.status === 'REFUSED' && u.first.reason === 'AMBIGUOUS' && u.first.quote_text === null && u.first.page === null && u.first.line_range === null);

describe('column schedule and assessment fixture', () => {
  it('attempts fields, keeps the invariant, and verifies nothing from a block pairing', async () => {
    const res = await run();
    expect(res.counts.attempted).toBeGreaterThan(0);
    expect(res.counts.verified + res.counts.contradicted + res.counts.refused).toBe(res.counts.attempted);
    expect(res.reconciliation.ok).toBe(true);
    // Every verified quote holds at most one week marker and one label: nothing was paired by position.
    for (const u of res.units) {
      const q = quote(u);
      if (q !== null) expect((q.match(/\bWeek\s+\d+/g) ?? []).length).toBeLessThanOrEqual(1);
    }
  });

  it('week block then topic block with equal counts: all six lines are refused AMBIGUOUS, none paired', async () => {
    const us = onPage(await run(), 1);
    expect(us.length).toBe(6);
    expect(allRefusedAmbiguous(us)).toBe(true);
    for (const u of us) expect(u.candidate.abstain?.scope).toMatch(/3 markers and 3 topic lines in separate blocks, order preserved.*by position/);
  });

  it('mismatched counts are refused with the counts in the scope', async () => {
    const us = onPage(await run(), 2);
    expect(us.length).toBe(5);
    expect(allRefusedAmbiguous(us)).toBe(true);
    for (const u of us) expect(u.candidate.abstain?.scope).toMatch(/3 markers but 2 topic lines/);
  });

  it('alternating marker and topic lines verify as one exact two-line quote each', async () => {
    const us = onPage(await run(), 3);
    expect(us.map(quote).sort()).toEqual(['Week 7 Least Squares Fitting', 'Week 8 Iterative Solvers']);
    for (const u of us) expect(u.first.status).toBe('VERIFIED');
  });

  it('marker and topic on one line without a colon verify with their own row only', async () => {
    const us = onPage(await run(), 4);
    expect(us.map(quote).sort()).toEqual(['Week 10 Error Bounds', 'Week 9 Sparse Systems']);
  });

  it('assessment label block and percent block with equal counts: refused AMBIGUOUS with a layout scope', async () => {
    const us = onPage(await run(), 5);
    expect(us.length).toBe(4);
    expect(allRefusedAmbiguous(us)).toBe(true);
    for (const u of us) expect(u.candidate.abstain?.scope).toMatch(/column pairing was not contiguous/);
    expect(us.some((u) => /2 labels and 2 percentages in separate blocks/.test(u.candidate.abstain!.scope))).toBe(true);
  });

  it('every refusal on the fixture has a non-empty scope and null location', async () => {
    const res = await run();
    for (const u of res.units) {
      if (u.first.status !== 'REFUSED') continue;
      expect(u.first.quote_text).toBeNull();
      expect(u.first.page).toBeNull();
      expect(u.first.line_range).toBeNull();
      const scope = u.candidate.abstain?.scope ?? '';
      expect(scope.length).toBeGreaterThan(0);
    }
  });
});

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { runPipeline, type PipelineResult } from '../src/pipeline';
import { ReceiptStore } from '../src/store/store';
import type { VerifiedReceipt } from '../src/store/receipt';
import { hasComponentMarker } from '../src/contradiction/parse';

async function run(n: string) {
  const store = new ReceiptStore();
  const res = await runPipeline(new Uint8Array(readFileSync(`tests/fixtures/REAL-LAYOUT-SYNTHETIC-${n}.pdf`)), store);
  if (!res.ok) throw new Error(res.detail);
  return { res: res as Extract<PipelineResult, { ok: true }>, store };
}
const quoteOf = (u: { first: unknown }) => (u.first as VerifiedReceipt).quote_text ?? '';

describe('component vs total guard', () => {
  it('a total line and a component line under one label stand, no contradiction, no winner', async () => {
    const { res, store } = await run('component-total');
    const quizzes = res.units.filter((u) => /Quizzes:/.test(quoteOf(u)));
    expect(quizzes).toHaveLength(2);
    expect(quizzes.every((u) => u.first.status === 'VERIFIED' && u.final === 'VERIFIED')).toBe(true);
    expect(quizzes.map(quoteOf).some((q) => q.includes('37 percent in total'))).toBe(true);
    expect(store.entries().some((e) => e.receipt.status === 'CONTRADICTED' && /Quizzes/.test((e.receipt as { quote_text?: string }).quote_text ?? ''))).toBe(false);
  });

  it('a genuine same-label different-value pair with no marker still contradicts', async () => {
    const { res } = await run('component-total');
    const hw = res.units.filter((u) => /Homework:/.test(quoteOf(u)) || (u.first.status === 'CONTRADICTED' && /Homework/.test(u.first.quote_text)));
    expect(hw.length).toBeGreaterThanOrEqual(2);
    expect(hw.every((u) => u.final === 'CONTRADICTED')).toBe(true);
  });

  it('marker detection is limited to the documented list', () => {
    for (const q of ['Quizzes: 37 percent in total', 'Lab 10 percent of the lab', 'Quizzes 5 percent each', 'Exams combined 60%']) expect(hasComponentMarker(q)).toBe(true);
    for (const q of ['Final exam: 30 percent', 'Final exam 30% of the final grade', 'Quiz: 10 percent']) expect(hasComponentMarker(q)).toBe(false);
  });
});

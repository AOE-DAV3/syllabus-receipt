import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

const key = JSON.parse(readFileSync('benchmark/seeded/SEEDED-SYNTHETIC-contradictions.key.json', 'utf8'));

describe('seeded set', () => {
  it('has >=10 contradictions covering weight, date, topic', () => {
    expect(key.contradictions.length).toBeGreaterThanOrEqual(10);
    const kinds = new Set(key.contradictions.map((c: { kind: string }) => c.kind));
    expect(kinds).toEqual(new Set(['weight', 'date', 'topic']));
  });
  it('PDF text is extractable and contains each quote on its page', async () => {
    const data = new Uint8Array(readFileSync('benchmark/seeded/SEEDED-SYNTHETIC-contradictions.pdf'));
    const pdf = await getDocument({ data }).promise;
    for (const c of key.contradictions) {
      for (const loc of [c.a, c.b]) {
        const page = await pdf.getPage(loc.page);
        const text = (await page.getTextContent()).items.map((i: any) => i.str).join('\n');
        expect(text).toContain(loc.quote);
      }
    }
  });
});

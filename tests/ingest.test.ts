import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { ingestPdf } from '../src/ingest/ingest';

const f = 'benchmark/seeded/SEEDED-SYNTHETIC-clean-syllabus.pdf';
const key = JSON.parse(readFileSync('benchmark/seeded/SEEDED-SYNTHETIC-clean-syllabus.key.json', 'utf8'));

describe('ingest', () => {
  it('reads numbered lines matching the answer key and hashes the file', async () => {
    const r = await ingestPdf(new Uint8Array(readFileSync(f)));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.doc.sha256).toMatch(/^[0-9a-f]{64}$/);
    for (const k of key.fields) {
      const line = r.doc.pages[k.page - 1].lines.find((l) => l.n === k.line_range[0]);
      expect(line?.text).toContain(k.quote);
    }
    expect(r.doc.pages[0].lines[0].n).toBe(1);
    expect(r.doc.pages[0].lines[0].text).toContain('SEEDED');
  });
  it('is deterministic', async () => {
    const b = new Uint8Array(readFileSync(f));
    expect(await ingestPdf(b)).toEqual(await ingestPdf(b));
  });
  it('rejects non-PDF', async () => {
    const r = await ingestPdf(new TextEncoder().encode('hello'));
    expect(r).toMatchObject({ ok: false, error: 'NOT_PDF' });
  });
  it('rejects corrupt PDF', async () => {
    const b = new Uint8Array(readFileSync(f));
    const bad = new Uint8Array([...b.subarray(0, 200), ...new TextEncoder().encode('garbage garbage')]);
    const r = await ingestPdf(bad);
    expect(r.ok).toBe(false);
    expect(await ingestPdf(new TextEncoder().encode('%PDF-1.7\nnot really'))).toMatchObject({ ok: false, error: 'CORRUPT' });
  });
  it('rejects encrypted PDF', async () => {
    const enc = readFileSync('tests/fixtures/encrypted.pdf');
    expect(await ingestPdf(new Uint8Array(enc))).toMatchObject({ ok: false, error: 'ENCRYPTED' });
  });
  it('records text-empty pages without OCR', async () => {
    const d = await PDFDocument.create();
    d.addPage();
    const r = await ingestPdf(await d.save());
    expect(r.ok && r.doc.pages[0]).toMatchObject({ page: 1, lines: [], text_empty: true });
  });
});

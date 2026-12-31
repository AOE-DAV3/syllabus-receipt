import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

export interface Line {
  /** 1-based within the page. */
  n: number;
  text: string;
}
export interface Page {
  /** 1-based. */
  page: number;
  lines: Line[];
  /** True when the page has no extractable text. No OCR is attempted. */
  text_empty: boolean;
}
export interface IngestedDoc {
  sha256: string;
  pages: Page[];
}
export type IngestError = 'NOT_PDF' | 'ENCRYPTED' | 'CORRUPT';
export type IngestResult = { ok: true; doc: IngestedDoc } | { ok: false; error: IngestError; detail: string };

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const d = await globalThis.crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

interface Item { str: string; x: number; y: number }

function groupLines(items: Item[]): string[] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: { y: number; items: Item[] }[] = [];
  for (const it of sorted) {
    const row = rows.find((r) => Math.abs(r.y - it.y) < 2);
    if (row) row.items.push(it);
    else rows.push({ y: it.y, items: [it] });
  }
  return rows
    .sort((a, b) => b.y - a.y)
    .map((r) => r.items.sort((a, b) => a.x - b.x).map((i) => i.str).join('').replace(/\s+$/, ''))
    .filter((t) => t.trim() !== '');
}

export async function ingestPdf(input: Uint8Array): Promise<IngestResult> {
  const head = new TextDecoder('latin1').decode(input.subarray(0, 1024));
  if (!head.includes('%PDF-')) return { ok: false, error: 'NOT_PDF', detail: 'missing %PDF- header' };
  const sha256 = await sha256Hex(input);
  const task = getDocument({ data: new Uint8Array(input), verbosity: 0 });
  let pdf;
  try {
    pdf = await task.promise;
  } catch (e) {
    const name = (e as { name?: string })?.name;
    if (name === 'PasswordException') return { ok: false, error: 'ENCRYPTED', detail: 'password required' };
    return { ok: false, error: 'CORRUPT', detail: String((e as Error)?.message ?? e) };
  }
  try {
    const pages: Page[] = [];
    for (let p = 1; p <= pdf.numPages; p++) {
      const tc = await (await pdf.getPage(p)).getTextContent();
      const items: Item[] = [];
      for (const i of tc.items as Array<{ str?: string; transform?: number[] }>) {
        if (typeof i.str === 'string' && i.transform) items.push({ str: i.str, x: i.transform[4], y: i.transform[5] });
      }
      const lines = groupLines(items).map((text, k) => ({ n: k + 1, text }));
      pages.push({ page: p, lines, text_empty: lines.length === 0 });
    }
    return { ok: true, doc: { sha256, pages } };
  } catch (e) {
    return { ok: false, error: 'CORRUPT', detail: String((e as Error)?.message ?? e) };
  } finally {
    await task.destroy();
  }
}

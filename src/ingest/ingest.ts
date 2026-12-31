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

interface Item { str: string; x: number; y: number; width?: number; height?: number; eol?: boolean }

/** An item joins a row when its baseline is within this fraction of the taller font height. */
const ROW_TOLERANCE = 0.45;
/** An x-gap wider than this fraction of the font height is a word space. */
const GAP_FRACTION = 0.1;

/**
 * Clusters pdf.js text items into visual lines. Rows are matched by baseline with a tolerance relative to
 * the font height, so superscript ordinals ("27" + raised "th") and subscripts fall into the baseline row.
 * Items are joined left to right. A space is inserted where there is an x-gap and neither side already has
 * whitespace there (pdf.js does not always emit a space item between separately positioned cells).
 * Empty items are dropped. The resulting lines are the only source text for quotes.
 */
export function groupLines(items: Item[]): string[] {
  const sorted = items.filter((i) => i.str !== '').sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: { y: number; h: number; items: Item[] }[] = [];
  for (const it of sorted) {
    const h = it.height ?? 0;
    const row = rows.find((r) => Math.abs(r.y - it.y) <= Math.max(2, ROW_TOLERANCE * Math.max(r.h, h)) && (h > 0 || r.h > 0 || Math.abs(r.y - it.y) < 2));
    if (row) {
      row.items.push(it);
      row.h = Math.max(row.h, h);
    } else rows.push({ y: it.y, h, items: [it] });
  }
  return rows
    .sort((a, b) => b.y - a.y)
    .map((r) => {
      const xs = r.items.sort((a, b) => a.x - b.x);
      let text = '';
      let prev: Item | undefined;
      for (const it of xs) {
        if (prev) {
          const gap = prev.width === undefined ? 0 : it.x - (prev.x + prev.width);
          const fh = Math.max(prev.height ?? 0, it.height ?? 0, r.h);
          const spaced = /\s$/.test(text) || /^\s/.test(it.str);
          if (!spaced && (prev.eol || gap > GAP_FRACTION * fh)) text += ' ';
        }
        text += it.str;
        prev = it;
      }
      return text.replace(/\s+$/, '');
    })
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
      for (const i of tc.items as Array<{ str?: string; transform?: number[]; width?: number; height?: number; hasEOL?: boolean }>) {
        if (typeof i.str === 'string' && i.transform)
          items.push({ str: i.str, x: i.transform[4], y: i.transform[5], width: i.width, height: i.height, eol: i.hasEOL });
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

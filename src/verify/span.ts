import type { IngestedDoc } from '../ingest/ingest';
import { normalise } from './normalise';

const ALNUM = /[\p{L}\p{N}]/u;
const DIGIT = /\p{N}/u;

/**
 * True when `value` occurs in `quote` at token boundaries: the characters next to the match are
 * not letters or digits, and a decimal point or thousands comma joined to a digit does not count
 * as a boundary. So "May 1" is not found in "May 12", "5%" is not found in "15%" or "2.5%".
 * Both arguments are compared after comparison-only normalisation.
 */
export function valueAtTokenBoundary(quote: string, value: string): boolean {
  const q = normalise(quote);
  const v = normalise(value);
  if (v === '') return false;
  for (let at = q.indexOf(v); at !== -1; at = q.indexOf(v, at + 1)) {
    const end = at + v.length;
    const prev = q[at - 1];
    const next = q[end];
    const first = v[0];
    const last = v[v.length - 1];
    let ok = true;
    if (ALNUM.test(first) && prev !== undefined) {
      if (ALNUM.test(prev)) ok = false;
      else if ((prev === '.' || prev === ',') && at >= 2 && DIGIT.test(q[at - 2]) && DIGIT.test(first)) ok = false;
    }
    if (ok && ALNUM.test(last) && next !== undefined) {
      if (ALNUM.test(next)) ok = false;
      else if ((next === '.' || next === ',') && q[end + 1] !== undefined && DIGIT.test(q[end + 1]) && DIGIT.test(last)) ok = false;
    }
    if (ok) return true;
  }
  return false;
}

/** True when the quote is an exact span of the document text on `page` within `line_range`. */
export function quoteInDocument(doc: IngestedDoc, page: number, line_range: [number, number], quote: string): boolean {
  const pg = doc.pages[page - 1];
  if (!pg || pg.text_empty) return false;
  const [from, to] = line_range;
  const lines = pg.lines.filter((l) => l.n >= from && l.n <= to);
  if (lines.length !== to - from + 1) return false;
  const text = normalise(lines.map((l) => l.text.normalize('NFC')).join(' '));
  const needle = normalise(quote);
  return needle !== '' && text.includes(needle);
}

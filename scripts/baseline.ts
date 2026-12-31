import type { IngestedDoc } from '../src/ingest/ingest';
import type { Receipt } from '../src/store/receipt';

/**
 * Naive baseline: loose regexes over every line, no quote-back verification, no refusals,
 * no contradiction detection. It labels every hit as verified because nothing checks it.
 * It copies whole lines, so it can pass the zero-unquoted gate; the gate only discriminates
 * against a generator that paraphrases. Scored with the same code as the real pipeline.
 */
const PCT = /\d+(?:\.\d+)?\s*(?:%|percent)/;
const DATE = /\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2}(?:,?\s+\d{4})?/;
const WEEK = /^(?:Decoy:\s*)?Week\s+\d+[^:]*:\s*(.+?)\.?$/;

export function naiveBaseline(doc: IngestedDoc): Receipt[] {
  const out: Receipt[] = [];
  for (const p of doc.pages) {
    for (const l of p.lines) {
      const ev = (field_type: string, value: string): Receipt => ({
        field_type, value, quote_text: l.text, page: p.page, line_range: [l.n, l.n], status: 'VERIFIED',
      });
      const w = PCT.exec(l.text);
      if (w) out.push(ev('assessment_weight', w[0]));
      const d = DATE.exec(l.text);
      if (d) out.push(ev('due_date', d[0]));
      const t = WEEK.exec(l.text);
      if (t) out.push(ev('topic', t[1]));
    }
  }
  return out;
}

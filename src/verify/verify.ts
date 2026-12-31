import type { IngestedDoc } from '../ingest/ingest';
import type { ReasonCode, Receipt, RefusedReceipt } from '../store/receipt';
import type { ReceiptStore } from '../store/store';
import { collapse, normalise, normaliseChar } from './normalise';
import { valueAtTokenBoundary } from './span';

/** What an extractor proposes. Never a status: only this module can produce VERIFIED. */
export interface Proposal {
  field_type: string;
  value: string;
  quote_text: string | null;
  /** Page the extractor believes the quote is on (1-based), if any. */
  page?: number | null;
}

interface Match {
  page: number;
  line_range: [number, number];
  /** Source text of the span (NFC, lines joined by one space), otherwise unchanged. */
  source_text: string;
}

function findOnPage(doc: IngestedDoc, pageNo: number, needle: string): Match[] {
  const page = doc.pages[pageNo - 1];
  if (!page || page.text_empty) return [];
  let base = '';
  const lineStarts: number[] = [];
  page.lines.forEach((l, i) => {
    if (i > 0) base += ' ';
    lineStarts.push(base.length);
    base += l.text.normalize('NFC');
  });
  const { text, map } = collapse(normaliseChar(base));
  const lineOf = (idx: number): number => {
    let k = 0;
    while (k + 1 < lineStarts.length && lineStarts[k + 1] <= idx) k++;
    return page.lines[k].n;
  };
  const out: Match[] = [];
  for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + 1)) {
    const s = map[at];
    const e = map[at + needle.length - 1];
    out.push({ page: pageNo, line_range: [lineOf(s), lineOf(e)], source_text: base.slice(s, e + 1) });
  }
  return out;
}

function refuse(p: Proposal, reason: ReasonCode, search_scope: string): RefusedReceipt {
  return {
    field_type: p.field_type, value: p.value ?? null, quote_text: null, page: null, line_range: null,
    status: 'REFUSED', reason, search_scope,
  };
}

/** Pure and deterministic: same document and proposal always give the same receipt. */
export function verifyProposal(doc: IngestedDoc, p: Proposal): Receipt {
  const all = `all ${doc.pages.length} pages`;
  const needle = p.quote_text == null ? '' : normalise(p.quote_text);
  const value = normalise(p.value ?? '');
  if (needle === '' || value === '') return refuse(p, 'NOT_FOUND', 'no quote or value proposed');
  if (!valueAtTokenBoundary(needle, value)) return refuse(p, 'VALUE_NOT_IN_QUOTE', 'proposal only');

  const claimed = p.page ?? null;
  let matches: Match[] = [];
  let reanchoredFrom: number | undefined;
  let scope = all;
  if (claimed !== null && Number.isInteger(claimed) && claimed >= 1 && claimed <= doc.pages.length) {
    matches = findOnPage(doc, claimed, needle);
    scope = `page ${claimed}`;
    if (matches.length === 0) {
      scope = `page ${claimed}, then ${all}`;
      const elsewhere: Match[] = [];
      for (let pg = 1; pg <= doc.pages.length; pg++) if (pg !== claimed) elsewhere.push(...findOnPage(doc, pg, needle));
      matches = elsewhere;
      if (elsewhere.length === 1) reanchoredFrom = claimed;
    }
  } else {
    for (let pg = 1; pg <= doc.pages.length; pg++) matches.push(...findOnPage(doc, pg, needle));
  }
  if (matches.length === 0) return refuse(p, 'QUOTE_NOT_IN_SOURCE', scope);
  if (matches.length > 1) return refuse(p, 'AMBIGUOUS_MATCH', `${scope}: ${matches.length} matches`);

  const m = matches[0];
  const receipt: Receipt = {
    field_type: p.field_type, value: p.value, quote_text: m.source_text, page: m.page,
    line_range: m.line_range, status: 'VERIFIED',
    ...(reanchoredFrom !== undefined ? { reanchored_from: reanchoredFrom } : {}),
  };
  return receipt;
}

/** Type guard so other modules can test for the verified state without constructing it. */
export function isVerified(r: Receipt): r is Extract<Receipt, { status: 'VERIFIED' }> {
  return r.status === 'VERIFIED';
}

/** Verify every proposal and append the results. A rejected document yields zero receipts. */
export function verifyAll(
  ingest: { ok: true; doc: IngestedDoc } | { ok: false },
  proposals: Proposal[],
  store: ReceiptStore,
): Receipt[] {
  if (!ingest.ok) return [];
  store.registerDocument(ingest.doc);
  return proposals.map((p) => {
    const r = verifyProposal(ingest.doc, p);
    store.append(ingest.doc.sha256, r);
    return r;
  });
}

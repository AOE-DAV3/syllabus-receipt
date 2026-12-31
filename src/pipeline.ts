import { ingestPdf, type IngestError, type IngestedDoc } from './ingest/ingest';
import { extractCandidates, type Candidate } from './extract/extract';
import { isVerified, verifyProposal } from './verify/verify';
import { recordContradictions } from './contradiction/detect';
import { parseDate, parseWeight } from './contradiction/parse';
import type { NearestLine, Receipt, RefusedReceipt, VerifiedReceipt } from './store/receipt';
import { ReceiptStore } from './store/store';

export interface Unit {
  candidate: Candidate;
  /** The receipt written when the candidate was verified or refused. Never rewritten. */
  first: Receipt;
  /** Final status: CONTRADICTED when the unit appears in any ledger contradiction entry. */
  final: Receipt['status'];
}
export interface Counts { attempted: number; verified: number; contradicted: number; refused: number }
export interface Reconciliation { ok: boolean; detail: string }
export interface Diagnostics {
  pages: number;
  /** Total ingested lines and the count per page (index 0 is page 1). */
  lines: number;
  lines_per_page: number[];
  empty_pages: number[];
  attempted: number;
  /** Always set when attempted is 0; null otherwise. */
  reason: string | null;
}
export type PipelineResult =
  | { ok: false; error: IngestError; detail: string }
  | { ok: true; doc: IngestedDoc; units: Unit[]; counts: Counts; reconciliation: Reconciliation; diagnostics: Diagnostics };

/** Builds the diagnostics. A zero attempted count always gets a reason, by construction. */
export function diagnose(doc: IngestedDoc, attempted: number): Diagnostics {
  const lines_per_page = doc.pages.map((p) => p.lines.length);
  const lines = lines_per_page.reduce((a, b) => a + b, 0);
  const empty_pages = doc.pages.filter((p) => p.text_empty || p.lines.length === 0).map((p) => p.page);
  let reason: string | null = null;
  if (attempted === 0) {
    if (doc.pages.length === 0) reason = 'the PDF has no pages';
    else if (lines === 0) reason = 'no text layer on any page, likely a scanned PDF (no OCR is attempted)';
    else reason = 'text was found but no weight, due date or topic patterns matched';
  }
  return { pages: doc.pages.length, lines, lines_per_page, empty_pages, attempted, reason };
}

const loc = (r: { page: number | null; line_range: [number, number] | null }): string =>
  `${r.page}:${r.line_range?.[0]}-${r.line_range?.[1]}`;

export function countUnits(units: Unit[]): Counts {
  const c: Counts = { attempted: units.length, verified: 0, contradicted: 0, refused: 0 };
  for (const u of units) {
    if (u.final === 'REFUSED') c.refused++;
    else if (u.final === 'CONTRADICTED') c.contradicted++;
    else c.verified++;
  }
  return c;
}

/**
 * Checks that verified + contradicted + refused = attempted, and that the ledger agrees:
 * the ledger holds exactly one non-contradiction entry per attempted field, and every
 * CONTRADICTED entry points at a unit whose first receipt is verified.
 */
export function reconcile(units: Unit[], counts: Counts, ledgerSlice: ReturnType<ReceiptStore['entries']>): Reconciliation {
  if (counts.verified + counts.contradicted + counts.refused !== counts.attempted)
    return { ok: false, detail: `verified ${counts.verified} + contradicted ${counts.contradicted} + refused ${counts.refused} != attempted ${counts.attempted}` };
  const first = ledgerSlice.filter((e) => e.receipt.status !== 'CONTRADICTED');
  if (first.length !== counts.attempted)
    return { ok: false, detail: `ledger has ${first.length} verify/refuse entries for ${counts.attempted} attempted fields` };
  const locs = new Set(units.filter((u) => u.first.status !== 'REFUSED').map((u) => loc(u.first as { page: number; line_range: [number, number] })));
  for (const e of ledgerSlice) {
    if (e.receipt.status === 'CONTRADICTED' && !locs.has(loc(e.receipt)))
      return { ok: false, detail: `contradiction entry ${e.seq} does not point at a verified unit` };
  }
  return { ok: true, detail: `${counts.verified} + ${counts.contradicted} + ${counts.refused} = ${counts.attempted}` };
}

function nearestLine(doc: IngestedDoc, page: number, line: number): NearestLine | null {
  const text = doc.pages[page - 1]?.lines.find((l) => l.n === line)?.text;
  return text === undefined ? null : { page, line, text };
}

/** Identity of a verified weight or due date: field, normalised label and value. Null when it has none. */
function corroborationKey(r: Receipt): string | null {
  if (!isVerified(r)) return null;
  if (r.field_type === 'assessment_weight') {
    const w = parseWeight(r.quote_text);
    return w && w.label ? `w|${w.label}|${w.number}|${w.basis ?? ''}` : null;
  }
  if (r.field_type === 'due_date') {
    const d = parseDate(r.quote_text);
    return d && d.label && d.year !== null ? `d|${d.label}|${d.month}/${d.day}/${d.year}` : d && d.label ? `d|${d.label}|${d.month}/${d.day}/` : null;
  }
  return null;
}

/**
 * Corroboration: a field the verifier verified at a second place with the same label, the same value and the same words is not a
 * second attempted field. The first occurrence stays the receipt; later ones are listed on it as
 * corroborating_locations. Each later occurrence was verified on its own, so only exact spans are listed. Different
 * values or labels never fold (that is contradiction or ambiguity territory), nor do refused fields.
 */
export function foldCorroboration(firsts: Array<{ candidate: Candidate; receipt: Receipt }>): Array<{ candidate: Candidate; receipt: Receipt }> {
  const kept = new Map<string, number>();
  const out: Array<{ candidate: Candidate; receipt: Receipt }> = [];
  for (const f of firsts) {
    const key = corroborationKey(f.receipt);
    const at = key === null ? undefined : kept.get(key);
    if (key === null || at === undefined) {
      if (key !== null) kept.set(key, out.length);
      out.push(f);
      continue;
    }
    const base = out[at].receipt as VerifiedReceipt;
    const here = f.receipt as VerifiedReceipt;
    // Fold only a restatement: the same words at a different place. A different phrasing keeps its own field.
    const same = (a: string, b: string): boolean => a.replace(/\s+/g, ' ').trim().toLowerCase() === b.replace(/\s+/g, ' ').trim().toLowerCase();
    if ((base.page === here.page && base.line_range[0] === here.line_range[0]) || !same(base.quote_text, here.quote_text)) { out.push(f); continue; }
    out[at] = { ...out[at], receipt: { ...base, corroborating_locations: [...(base.corroborating_locations ?? []), { page: here.page, line_range: here.line_range }] } };
  }
  return out;
}

/** ingest -> extract -> verify -> contradiction -> store. A rejected document writes nothing. */
export async function runPipeline(bytes: Uint8Array, store: ReceiptStore): Promise<PipelineResult> {
  const ing = await ingestPdf(bytes);
  if (!ing.ok) return { ok: false, error: ing.error, detail: ing.detail };
  const { doc } = ing;
  store.registerDocument(doc);
  const start = store.length;
  const firsts: Array<{ candidate: Candidate; receipt: Receipt }> = [];
  for (const candidate of extractCandidates(doc)) {
    let receipt: Receipt;
    if (candidate.abstain) {
      const a = candidate.abstain;
      const refused: RefusedReceipt = {
        field_type: candidate.field_type, value: a.value, quote_text: null, page: null, line_range: null,
        status: 'REFUSED', reason: a.reason, search_scope: a.scope,
        nearest_line_diagnostic: nearestLine(doc, candidate.page, candidate.line),
      };
      receipt = refused;
    } else {
      receipt = verifyProposal(doc, candidate.proposal!);
      if (receipt.status === 'REFUSED') receipt = { ...receipt, nearest_line_diagnostic: nearestLine(doc, candidate.page, candidate.line) };
    }
    firsts.push({ candidate, receipt });
  }
  const folded = foldCorroboration(firsts);
  for (const f of folded) store.append(doc.sha256, f.receipt);
  recordContradictions(store);
  const slice = store.entries().slice(start).filter((e) => e.doc_sha256 === doc.sha256);
  const contradicted = new Set<string>();
  for (const e of slice) if (e.receipt.status === 'CONTRADICTED') contradicted.add(loc(e.receipt));
  const units: Unit[] = folded.map(({ candidate, receipt }) => ({
    candidate,
    first: receipt,
    final: receipt.status !== 'REFUSED' && contradicted.has(loc(receipt as { page: number; line_range: [number, number] })) ? 'CONTRADICTED' : receipt.status,
  }));
  const counts = countUnits(units);
  return { ok: true, doc, units, counts, reconciliation: reconcile(units, counts, slice), diagnostics: diagnose(doc, counts.attempted) };
}

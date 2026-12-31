import type { Evidence, LogEntry, RefusedReceipt } from '../store/receipt';
import { isVerified } from '../verify/verify';

/** Counts as reported by the pipeline. The view re-derives them from the ledger and refuses on any mismatch. */
export interface ViewCounts { attempted: number; verified: number; contradicted: number; refused: number }

export interface ReceiptRow { entry: LogEntry; evidence: Evidence; field_type: string }
export interface ContradictionRow { field_type: string; a: Evidence; b: Evidence }
export interface RefusalRow { entry: LogEntry; receipt: RefusedReceipt }

export type ViewModel =
  | { ok: false; reason: string }
  | {
      ok: true;
      counts: ViewCounts;
      /** Verified fields that no contradiction touches, weights and due dates only. */
      clean: ReceiptRow[];
      contradictions: ContradictionRow[];
      refusals: RefusalRow[];
    };

const loc = (r: Evidence): string => `${r.page}:${r.line_range[0]}-${r.line_range[1]}`;

/**
 * Builds the three sections from one document's ledger entries. If the counts do not reconcile
 * with each other or with the ledger, no model is produced and the UI shows only the failure.
 */
export function buildView(entries: readonly LogEntry[], counts: ViewCounts): ViewModel {
  if (counts.verified + counts.contradicted + counts.refused !== counts.attempted)
    return { ok: false, reason: `verified ${counts.verified} + contradicted ${counts.contradicted} + refused ${counts.refused} does not equal attempted ${counts.attempted}` };

  const firsts = entries.filter((e) => e.receipt.status !== 'CONTRADICTED');
  if (firsts.length !== counts.attempted)
    return { ok: false, reason: `ledger holds ${firsts.length} verify or refuse entries but the header says ${counts.attempted} attempted` };

  const contradictedLocs = new Set<string>();
  const pairs = new Map<string, ContradictionRow>();
  for (const e of entries) {
    const r = e.receipt;
    if (r.status !== 'CONTRADICTED') continue;
    contradictedLocs.add(loc(r));
    const [first, second] = [r as Evidence, r.counterpart].sort((x, y) => loc(x).localeCompare(loc(y)));
    pairs.set(`${r.field_type}|${loc(first!)}|${loc(second!)}`, { field_type: r.field_type, a: first!, b: second! });
  }

  const verifiedEntries = firsts.filter((e) => isVerified(e.receipt));
  const refusals = firsts.filter((e) => e.receipt.status === 'REFUSED').map((e) => ({ entry: e, receipt: e.receipt as RefusedReceipt }));
  const contradicted = verifiedEntries.filter((e) => contradictedLocs.has(loc(e.receipt as Evidence))).length;
  const verified = verifiedEntries.length - contradicted;

  if (verified !== counts.verified || contradicted !== counts.contradicted || refusals.length !== counts.refused)
    return { ok: false, reason: `ledger shows verified ${verified}, contradicted ${contradicted}, refused ${refusals.length}; header says ${counts.verified}, ${counts.contradicted}, ${counts.refused}` };

  const clean = verifiedEntries
    .filter((e) => !contradictedLocs.has(loc(e.receipt as Evidence)))
    .filter((e) => e.receipt.field_type === 'assessment_weight' || e.receipt.field_type === 'due_date')
    .map((e) => ({ entry: e, evidence: e.receipt as Evidence, field_type: e.receipt.field_type }));

  return { ok: true, counts, clean, contradictions: [...pairs.values()], refusals };
}

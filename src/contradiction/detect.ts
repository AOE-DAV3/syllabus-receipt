import type { ContradictedReceipt, Evidence, LogEntry } from '../store/receipt';
import type { ReceiptStore } from '../store/store';
import { isVerified } from '../verify/verify';
import { hasComponentMarker, parseDate, parseTopic, parseWeight } from './parse';

/**
 * Conservative contradiction identity. Two receipts are compared only if all hold:
 *  - same document, both VERIFIED, different source location;
 *  - same field_type, one of assessment_weight, due_date, topic;
 *  - same non-empty label after normalisation and the alias table (see aliases.ts).
 *    A value with no label never contradicts anything.
 * Then, by field type:
 *  - weight: numbers differ, and basis is unstated on both sides or stated identically on both.
 *    Stated vs unstated basis, or two different stated bases, is not a contradiction.
 *    Either quote carrying a total/component/basis marker (see hasComponentMarker) is not a contradiction.
 *  - date: both carry a year and (month, day, year) differ, or neither carries a year and (month, day)
 *    differ. A year-less date vs a year-ful one is a precision difference and never a contradiction.
 *  - topic: normalised topics differ and neither contains the other (containment is a precision difference).
 *    Topic labels are "week N", "lecture N", "unit N", "module N" and similar, each its own namespace (see parseTopic).
 *    Date-anchored rows and unnumbered rows have no label and are never compared.
 * The detector never chooses a winner, merges, averages or edits earlier entries. It only appends.
 */
export const COMPARED_FIELD_TYPES = ['assessment_weight', 'due_date', 'topic'] as const;

interface Item { entry: LogEntry; ev: Evidence; field_type: string; label: string; key: string; marked: boolean }
export interface ContradictionPair { a: LogEntry; b: LogEntry; field_type: string; label: string }

function describe(entry: LogEntry): { label: string; key: string; marked: boolean } | null {
  const r = entry.receipt;
  if (!isVerified(r)) return null;
  if (r.field_type === 'assessment_weight') {
    const w = parseWeight(r.quote_text);
    return w && w.label ? { label: w.label, key: `${w.number}|${w.basis ?? ''}`, marked: hasComponentMarker(r.quote_text) } : null;
  }
  if (r.field_type === 'due_date') {
    const d = parseDate(r.quote_text);
    return d && d.label ? { label: d.label, key: `${d.month}/${d.day}/${d.year ?? ''}`, marked: false } : null;
  }
  if (r.field_type === 'topic') {
    const t = parseTopic(r.quote_text);
    return t ? { label: t.label, key: t.topic, marked: false } : null;
  }
  return null;
}

function conflicts(field_type: string, ka: string, kb: string): boolean {
  if (ka === kb) return false;
  if (field_type === 'assessment_weight') {
    const [na, ba] = ka.split('|');
    const [nb, bb] = kb.split('|');
    return Number(na) !== Number(nb) && ba === bb;
  }
  if (field_type === 'due_date') {
    const [ma, da, ya] = ka.split('/');
    const [mb, db, yb] = kb.split('/');
    if (ya === '' && yb === '') return ma !== mb || da !== db;
    return ya !== '' && yb !== '' && `${ma}/${da}/${ya}` !== `${mb}/${db}/${yb}`;
  }
  return !ka.includes(kb) && !kb.includes(ka);
}

const loc = (r: Evidence): string => `${r.page}:${r.line_range[0]}-${r.line_range[1]}`;

const evidenceOf = (e: LogEntry): Evidence => {
  const r = e.receipt as Evidence;
  return { value: r.value, quote_text: r.quote_text, page: r.page, line_range: [r.line_range[0], r.line_range[1]] };
};

/** Pure. Pairs are returned in ledger order (earlier entry first). */
export function detectContradictions(entries: readonly LogEntry[]): ContradictionPair[] {
  const items: Item[] = [];
  for (const entry of entries) {
    const d = describe(entry);
    if (d) items.push({ entry, ev: evidenceOf(entry), field_type: entry.receipt.field_type, ...d });
  }
  const pairs: ContradictionPair[] = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const x = items[i], y = items[j];
      if (x.entry.doc_sha256 !== y.entry.doc_sha256) continue;
      if (x.field_type !== y.field_type || x.label !== y.label) continue;
      if (loc(x.ev) === loc(y.ev)) continue;
      if (x.marked || y.marked) continue; // component vs total: both stand, no contradiction (see hasComponentMarker)
      if (conflicts(x.field_type, x.key, y.key)) pairs.push({ a: x.entry, b: y.entry, field_type: x.field_type, label: x.label });
    }
  }
  return pairs;
}

const sideKey = (doc: string, e: Evidence): string => `${doc}|${loc(e)}`;

/**
 * Appends two CONTRADICTED entries per new pair, one from each side, each carrying the other as
 * counterpart. Existing entries are untouched and pairs already recorded are not repeated.
 */
export function recordContradictions(store: ReceiptStore): LogEntry[] {
  const before = store.entries();
  const seen = new Set<string>();
  for (const e of before) {
    if (e.receipt.status === 'CONTRADICTED') seen.add(`${sideKey(e.doc_sha256, e.receipt)}~${sideKey(e.doc_sha256, e.receipt.counterpart)}`);
  }
  const added: LogEntry[] = [];
  for (const p of detectContradictions(before)) {
    const ea = evidenceOf(p.a), eb = evidenceOf(p.b), doc = p.a.doc_sha256;
    const forward: ContradictedReceipt = { field_type: p.field_type, status: 'CONTRADICTED', ...ea, counterpart: eb };
    const backward: ContradictedReceipt = { field_type: p.field_type, status: 'CONTRADICTED', ...eb, counterpart: ea };
    for (const r of [forward, backward]) {
      const k = `${sideKey(doc, r)}~${sideKey(doc, r.counterpart)}`;
      if (seen.has(k)) continue;
      seen.add(k);
      added.push(store.append(doc, r));
    }
  }
  return added;
}

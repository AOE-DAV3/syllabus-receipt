import type { IngestedDoc } from '../src/ingest/ingest';
import type { Evidence, Receipt } from '../src/store/receipt';
import { normalise } from '../src/verify/normalise';

/** Scoring per benchmark/rubric.md. Counts are primary, percentages are derived. */

export interface KeyField { field_type: string; value: string; quote: string; page: number; line_range: [number, number] }
export interface KeySide { quote: string; page: number; line_range: [number, number] }
export interface KeyContradiction { id: string; kind: string; key: string; a: KeySide; b: KeySide }
export interface KeyDecoy { id: string; kind: string; a: KeySide; b: KeySide }
export interface AnswerKey {
  file: string;
  fields?: KeyField[];
  contradictions: KeyContradiction[];
  decoys: KeyDecoy[];
  refused: Array<{ field_type: string; reason: string }>;
}

export type Family = 'assessment_weight' | 'due_date' | 'topic' | 'other';
const KIND_FAMILY: Record<string, Family> = { weight: 'assessment_weight', date: 'due_date', topic: 'topic' };
export function familyOfFieldType(t: string): Family {
  if (/_weight$/.test(t)) return 'assessment_weight';
  if (/_due$/.test(t)) return 'due_date';
  if (/^week\d+_topic$/.test(t)) return 'topic';
  return 'other';
}

export interface QuotableItem { id: string; family: Family; quote: string; page: number; line_range: [number, number]; value?: string }

/** Quotable key fields: key.fields plus both sides of every planted contradiction. */
export function quotableItems(key: AnswerKey): QuotableItem[] {
  const items: QuotableItem[] = [];
  for (const f of key.fields ?? []) items.push({ id: f.field_type, family: familyOfFieldType(f.field_type), quote: f.quote, page: f.page, line_range: f.line_range, value: f.value });
  for (const c of key.contradictions) {
    for (const [side, s] of [['a', c.a], ['b', c.b]] as const) {
      items.push({ id: `${c.id}.${side}`, family: KIND_FAMILY[c.kind] ?? 'other', quote: s.quote, page: s.page, line_range: s.line_range });
    }
  }
  return items;
}

const FAMILY_OF_RECEIPT = (t: string): Family =>
  t === 'assessment_weight' || t === 'due_date' || t === 'topic' ? t : 'other';

const locKey = (page: number | null, lr: [number, number] | null, quote: string | null): string =>
  `${page}:${lr?.[0]}-${lr?.[1]}:${quote === null ? '' : normalise(quote)}`;

type Quoted = Receipt & Evidence;
const isQuoted = (r: Receipt): r is Quoted => r.status === 'VERIFIED' || r.status === 'CONTRADICTED';

/** Zero-unquoted gate. The quote must appear verbatim (no normalisation) in the stated lines of the stated page. */
export function quoteInDocument(doc: IngestedDoc, e: Evidence): boolean {
  const page = doc.pages[e.page - 1];
  if (!page || !Array.isArray(e.line_range) || !e.quote_text) return false;
  const [s, t] = e.line_range;
  const text = page.lines.filter((l) => l.n >= s && l.n <= t).map((l) => l.text.normalize('NFC')).join(' ');
  return text.includes(e.quote_text);
}

export interface DocScore {
  file: string;
  /** Receipts the system produced. For the pipeline this is the doc's ledger slice. */
  receipts_total: number;
  quotable: number;
  covered: number;
  missed: string[];
  key_refusals: number;
  correct_refusals: number;
  /** Of correct_refusals, those matched only because a FIELD_ABSENT receipt stood in for a NOT_FOUND key reason. */
  correct_refusals_field_absent: number;
  key_refusals_attempted: number;
  other_refusals: Record<string, number>;
  planted: number;
  planted_found: number;
  missed_contradictions: string[];
  decoys: number;
  decoy_false_contradictions: number;
  unplanted_contradiction_pairs: number;
  gate_checked: number;
  gate_failed: number;
  gate_failures: string[];
}

export function scoreDoc(doc: IngestedDoc, key: AnswerKey, receipts: Receipt[]): DocScore {
  const quotedReceipts = receipts.filter(isQuoted);
  const items = quotableItems(key);
  const missed: string[] = [];
  let covered = 0;
  for (const it of items) {
    const want = locKey(it.page, it.line_range, it.quote);
    const hit = quotedReceipts.some(
      (r) => locKey(r.page, r.line_range, r.quote_text) === want && FAMILY_OF_RECEIPT(r.field_type) === it.family &&
        (it.value === undefined || r.value === it.value),
    );
    if (hit) covered++;
    else missed.push(it.id);
  }

  const refused = receipts.filter((r) => r.status === 'REFUSED');
  let correctRefusals = 0, viaAbsent = 0, attempted = 0;
  for (const kr of key.refused) {
    const sameType = refused.filter((r) => r.field_type === kr.field_type);
    if (sameType.some((r) => r.reason === kr.reason)) correctRefusals++;
    else if (kr.reason === 'NOT_FOUND' && sameType.some((r) => r.reason === 'FIELD_ABSENT')) { correctRefusals++; viaAbsent++; }
    if (receipts.some((r) => r.field_type === kr.field_type)) attempted++;
  }
  const keyed = new Set(key.refused.map((k) => k.field_type));
  const other: Record<string, number> = {};
  for (const r of refused) {
    if (r.status === 'REFUSED' && !keyed.has(r.field_type)) other[r.reason] = (other[r.reason] ?? 0) + 1;
  }

  const contradicted = quotedReceipts.filter((r) => r.status === 'CONTRADICTED') as Array<Quoted & { counterpart: Evidence }>;
  const pairKey = (a: string, b: string) => [a, b].sort().join(' ~ ');
  const found = new Set(contradicted.map((r) => pairKey(locKey(r.page, r.line_range, r.quote_text), locKey(r.counterpart.page, r.counterpart.line_range, r.counterpart.quote_text))));
  const plantedKeys = new Set<string>();
  let plantedFound = 0;
  const missedC: string[] = [];
  for (const c of key.contradictions) {
    const k = pairKey(locKey(c.a.page, c.a.line_range, c.a.quote), locKey(c.b.page, c.b.line_range, c.b.quote));
    plantedKeys.add(k);
    if (found.has(k)) plantedFound++;
    else missedC.push(c.id);
  }
  const decoyLocs = new Set(key.decoys.flatMap((d) => [locKey(d.a.page, d.a.line_range, d.a.quote), locKey(d.b.page, d.b.line_range, d.b.quote)]));
  const decoyFalse = new Set(
    contradicted.filter((r) => decoyLocs.has(locKey(r.page, r.line_range, r.quote_text)) || decoyLocs.has(locKey(r.counterpart.page, r.counterpart.line_range, r.counterpart.quote_text)))
      .map((r) => pairKey(locKey(r.page, r.line_range, r.quote_text), locKey(r.counterpart.page, r.counterpart.line_range, r.counterpart.quote_text))),
  ).size;
  const unplanted = [...found].filter((k) => !plantedKeys.has(k)).length;

  const failures: string[] = [];
  let checked = 0;
  for (const r of quotedReceipts) {
    const sides: Evidence[] = [r, ...(r.status === 'CONTRADICTED' ? [r.counterpart] : [])];
    for (const e of sides) {
      checked++;
      if (!quoteInDocument(doc, e)) failures.push(`${r.field_type} p${e.page} ${JSON.stringify(e.quote_text)}`);
    }
  }

  return {
    file: key.file, receipts_total: receipts.length, quotable: items.length, covered, missed,
    key_refusals: key.refused.length, correct_refusals: correctRefusals, correct_refusals_field_absent: viaAbsent, key_refusals_attempted: attempted, other_refusals: other,
    planted: key.contradictions.length, planted_found: plantedFound, missed_contradictions: missedC,
    decoys: key.decoys.length, decoy_false_contradictions: decoyFalse, unplanted_contradiction_pairs: unplanted,
    gate_checked: checked, gate_failed: failures.length, gate_failures: failures,
  };
}

export function sumScores(label: string, rows: DocScore[]): DocScore {
  const sum = (f: (r: DocScore) => number) => rows.reduce((a, r) => a + f(r), 0);
  const other: Record<string, number> = {};
  for (const r of rows) for (const [k, v] of Object.entries(r.other_refusals)) other[k] = (other[k] ?? 0) + v;
  return {
    file: label, receipts_total: sum((r) => r.receipts_total), quotable: sum((r) => r.quotable), covered: sum((r) => r.covered),
    missed: rows.flatMap((r) => r.missed.map((m) => `${r.file}:${m}`)),
    key_refusals: sum((r) => r.key_refusals), correct_refusals: sum((r) => r.correct_refusals), correct_refusals_field_absent: sum((r) => r.correct_refusals_field_absent), key_refusals_attempted: sum((r) => r.key_refusals_attempted),
    other_refusals: other, planted: sum((r) => r.planted), planted_found: sum((r) => r.planted_found),
    missed_contradictions: rows.flatMap((r) => r.missed_contradictions.map((m) => `${r.file}:${m}`)),
    decoys: sum((r) => r.decoys), decoy_false_contradictions: sum((r) => r.decoy_false_contradictions),
    unplanted_contradiction_pairs: sum((r) => r.unplanted_contradiction_pairs),
    gate_checked: sum((r) => r.gate_checked), gate_failed: sum((r) => r.gate_failed),
    gate_failures: rows.flatMap((r) => r.gate_failures),
  };
}

const pct = (n: number, d: number): string => (d === 0 ? 'n/a' : `${((100 * n) / d).toFixed(1)}%`);

export function formatScore(s: DocScore): string[] {
  const other = Object.entries(s.other_refusals).map(([k, v]) => `${k}=${v}`).join(', ') || 'none';
  return [
    `  receipts in ledger/output: ${s.receipts_total}`,
    `  coverage: ${s.covered} of ${s.quotable} quotable key fields (${pct(s.covered, s.quotable)})`,
    `  missed quotable fields: ${s.missed.length}${s.missed.length ? ` [${s.missed.join(', ')}]` : ''}`,
    `  correct refusals: ${s.correct_refusals} of ${s.key_refusals} key-listed refusals (${pct(s.correct_refusals, s.key_refusals)}; ${s.correct_refusals - s.correct_refusals_field_absent} strict reason matches, ${s.correct_refusals_field_absent} via FIELD_ABSENT); fields of those the system attempted at all: ${s.key_refusals_attempted}`,
    `  other refusals (not in key): ${other}`,
    `  seeded contradiction recall: ${s.planted_found} of ${s.planted} (${pct(s.planted_found, s.planted)})${s.missed_contradictions.length ? ` missed [${s.missed_contradictions.join(', ')}]` : ''}`,
    `  false contradictions on decoys: ${s.decoy_false_contradictions} of ${s.decoys} decoys; unplanted contradiction pairs: ${s.unplanted_contradiction_pairs}`,
    `  zero-unquoted gate: ${s.gate_failed === 0 ? 'PASS' : 'FAIL'} (${s.gate_checked} quotes checked, ${s.gate_failed} not found verbatim)`,
    ...s.gate_failures.map((f) => `    unquoted: ${f}`),
  ];
}

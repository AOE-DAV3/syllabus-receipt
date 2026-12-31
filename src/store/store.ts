import { REASON_CODES, type Evidence, type LogEntry, type Receipt } from './receipt';

function checkEvidence(e: unknown, label: string): void {
  const ev = e as Partial<Evidence> | null;
  if (!ev || typeof ev !== 'object') throw new Error(`${label}: evidence missing`);
  if (typeof ev.value !== 'string' || ev.value === '') throw new Error(`${label}: value required`);
  if (typeof ev.quote_text !== 'string' || ev.quote_text === '') throw new Error(`${label}: quote_text required`);
  if (!Number.isInteger(ev.page) || (ev.page as number) < 1) throw new Error(`${label}: page must be an integer >= 1`);
  const lr = ev.line_range;
  if (
    !Array.isArray(lr) || lr.length !== 2 ||
    !Number.isInteger(lr[0]) || !Number.isInteger(lr[1]) || lr[0] < 1 || lr[1] < lr[0]
  ) throw new Error(`${label}: line_range must be [start,end] with 1 <= start <= end`);
}

/** Invariants enforced on every append (and therefore on replay). */
export function assertReceiptInvariants(r: Receipt): void {
  if (!r || typeof r.field_type !== 'string' || r.field_type === '') throw new Error('field_type required');
  switch (r.status) {
    case 'VERIFIED':
      checkEvidence(r, 'VERIFIED');
      return;
    case 'REFUSED':
      if (r.quote_text !== null || r.page !== null || r.line_range !== null)
        throw new Error('REFUSED requires null quote_text, page and line_range');
      if (!(REASON_CODES as readonly string[]).includes(r.reason as string))
        throw new Error('REFUSED requires a valid reason code');
      return;
    case 'CONTRADICTED':
      checkEvidence(r, 'CONTRADICTED');
      checkEvidence(r.counterpart, 'CONTRADICTED counterpart');
      return;
    default:
      throw new Error('unknown status');
  }
}

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object') {
    Object.values(o as object).forEach(deepFreeze);
    Object.freeze(o);
  }
  return o;
}

/** Append-only run log. There is deliberately no update or delete API. */
export class ReceiptStore {
  #log: LogEntry[] = [];

  append(doc_sha256: string, receipt: Receipt): LogEntry {
    if (typeof doc_sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(doc_sha256))
      throw new Error('doc_sha256 must be 64 lowercase hex chars');
    assertReceiptInvariants(receipt);
    const entry: LogEntry = deepFreeze({
      seq: this.#log.length,
      doc_sha256,
      receipt: JSON.parse(JSON.stringify(receipt)) as Receipt,
    });
    this.#log.push(entry);
    return entry;
  }

  entries(): readonly LogEntry[] {
    return [...this.#log];
  }

  get length(): number {
    return this.#log.length;
  }

  exportJson(): string {
    return JSON.stringify({ version: 1, log: this.#log }, null, 2);
  }

  /** Rebuild a store by re-appending every entry in order, so invariants are re-checked. */
  static replay(json: string): ReceiptStore {
    const parsed = JSON.parse(json) as { version: number; log: LogEntry[] };
    if (parsed.version !== 1 || !Array.isArray(parsed.log)) throw new Error('unsupported log');
    const s = new ReceiptStore();
    parsed.log.forEach((e, i) => {
      if (e.seq !== i) throw new Error('log sequence broken');
      s.append(e.doc_sha256, e.receipt);
    });
    return s;
  }
}

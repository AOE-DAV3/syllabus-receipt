import { describe, it, expect } from 'vitest';
import { ReceiptStore } from '../src/store/store';
import type { Receipt } from '../src/store/receipt';
import type { IngestedDoc } from '../src/ingest/ingest';

const H = 'a'.repeat(64);
const ok: Receipt = {
  field_type: 'midterm_weight', value: '40%', quote_text: 'Midterm exam is worth 40% of the final grade.',
  page: 1, line_range: [4, 4], status: 'VERIFIED',
};
const refused: Receipt = {
  field_type: 'final_due', value: null, quote_text: null, page: null, line_range: null,
  status: 'REFUSED', reason: 'NOT_FOUND', search_scope: 'all pages',
};
const contra: Receipt = {
  ...ok, status: 'CONTRADICTED',
  counterpart: { value: '30%', quote_text: 'Midterm is 30% of the grade.', page: 2, line_range: [3, 3] },
} as Receipt;

const pad = (n: number): { n: number; text: string }[] => Array.from({ length: n }, (_, i) => ({ n: i + 1, text: `filler ${i + 1}` }));
const p1 = pad(5);
p1[3].text = 'Midterm exam is worth 40% of the final grade.';
const p2 = pad(5);
p2[2].text = 'Midterm is 30% of the grade.';
const DOC: IngestedDoc = {
  sha256: H,
  pages: [{ page: 1, text_empty: false, lines: p1 }, { page: 2, text_empty: false, lines: p2 }],
};
const mk = (): ReceiptStore => { const s = new ReceiptStore(); s.registerDocument(DOC); return s; };

describe('store invariants at append', () => {
  it('accepts valid receipts', () => {
    const s = mk();
    [ok, refused, contra].forEach((r) => s.append(H, r));
    expect(s.length).toBe(3);
  });
  it('rejects VERIFIED missing quote, page or line_range', () => {
    const s = mk();
    for (const bad of [{ ...ok, quote_text: null }, { ...ok, quote_text: '' }, { ...ok, page: null }, { ...ok, page: 0 },
      { ...ok, line_range: null }, { ...ok, line_range: [5, 4] }, { ...ok, value: '' }])
      expect(() => s.append(H, bad as unknown as Receipt)).toThrow();
    expect(s.length).toBe(0);
  });
  it('rejects REFUSED with any non-null evidence or without reason', () => {
    const s = mk();
    for (const bad of [{ ...refused, quote_text: 'x' }, { ...refused, page: 1 }, { ...refused, line_range: [1, 1] },
      { ...refused, reason: undefined }, { ...refused, reason: 'BOGUS' }])
      expect(() => s.append(H, bad as unknown as Receipt)).toThrow();
    expect(s.length).toBe(0);
  });
  it('rejects CONTRADICTED without both sides', () => {
    const s = mk();
    expect(() => s.append(H, { ...contra, counterpart: undefined } as unknown as Receipt)).toThrow();
    expect(() => s.append(H, { ...contra, counterpart: { ...(contra as any).counterpart, quote_text: null } } as unknown as Receipt)).toThrow();
    expect(() => s.append(H, { ...contra, quote_text: null } as unknown as Receipt)).toThrow();
  });
  it('rejects bad document hash', () => {
    expect(() => new ReceiptStore().append('nope', ok)).toThrow();
  });
});

describe('append-only', () => {
  it('has no update or delete API', () => {
    const names = Object.getOwnPropertyNames(ReceiptStore.prototype);
    expect(names.filter((n) => /update|delete|remove|set|clear|splice|pop/i.test(n))).toEqual([]);
  });
  it('stored entries cannot be mutated through returned values', () => {
    const s = mk();
    const e = s.append(H, ok);
    expect(() => { (e.receipt as any).value = '99%'; }).toThrow();
    (s.entries() as any[]).pop();
    (s.entries() as any[]).length = 0;
    expect(s.length).toBe(1);
    expect(s.entries()[0].receipt.value).toBe('40%');
  });
  it('does not alias the caller object', () => {
    const s = mk();
    const mine = { ...ok };
    s.append(H, mine);
    mine.value = '99%';
    expect(s.entries()[0].receipt.value).toBe('40%');
  });
});

describe('export and replay', () => {
  it('replay of the JSON export rebuilds identical state', () => {
    const s = mk();
    [ok, refused, contra].forEach((r) => s.append(H, r));
    const json = s.exportJson();
    const r = ReceiptStore.replay(json, [DOC]);
    expect(r.entries()).toEqual(s.entries());
    expect(r.exportJson()).toBe(json);
  });
  it('replay re-checks invariants and sequence', () => {
    const s = mk();
    s.append(H, ok);
    const o = JSON.parse(s.exportJson());
    o.log[0].receipt.quote_text = null;
    expect(() => ReceiptStore.replay(JSON.stringify(o), [DOC])).toThrow();
    const o2 = JSON.parse(s.exportJson());
    o2.log[0].seq = 5;
    expect(() => ReceiptStore.replay(JSON.stringify(o2), [DOC])).toThrow();
  });
});

describe('store checks quotes against the document', () => {
  it('rejects a VERIFIED receipt with a fabricated quote', () => {
    expect(() => mk().append(H, { ...ok, value: '99%', quote_text: 'fabricated 99%' })).toThrow(/exact span/);
  });
  it('rejects a real quote claimed at the wrong page or lines', () => {
    expect(() => mk().append(H, { ...ok, page: 2 })).toThrow(/exact span/);
    expect(() => mk().append(H, { ...ok, line_range: [1, 1] })).toThrow(/exact span/);
    expect(() => mk().append(H, { ...ok, page: 9 })).toThrow(/exact span/);
  });
  it('rejects a VERIFIED receipt whose value is not a token in its quote', () => {
    expect(() => mk().append(H, { ...ok, value: '0%' })).toThrow(/not a token/);
  });
  it('rejects VERIFIED and CONTRADICTED for an unregistered document', () => {
    expect(() => new ReceiptStore().append(H, ok)).toThrow(/not registered/);
    expect(() => new ReceiptStore().append(H, contra)).toThrow(/not registered/);
  });
  it('rejects CONTRADICTED when the counterpart quote is fabricated', () => {
    const bad = { ...contra, counterpart: { ...(contra as any).counterpart, quote_text: 'Midterm is 31% of the grade.', value: '31%' } } as Receipt;
    expect(() => mk().append(H, bad)).toThrow(/exact span/);
  });
  it('still accepts REFUSED without any document', () => {
    expect(() => new ReceiptStore().append(H, refused)).not.toThrow();
  });
  it('replay rejects a log with a forged VERIFIED entry, or without the document', () => {
    const s = mk();
    s.append(H, ok);
    const o = JSON.parse(s.exportJson());
    expect(() => ReceiptStore.replay(s.exportJson(), [])).toThrow();
    o.log[0].receipt.quote_text = 'fabricated 40%';
    expect(() => ReceiptStore.replay(JSON.stringify(o), [DOC])).toThrow();
  });
});

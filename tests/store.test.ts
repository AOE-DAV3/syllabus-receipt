import { describe, it, expect } from 'vitest';
import { ReceiptStore } from '../src/store/store';
import type { Receipt } from '../src/store/receipt';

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

describe('store invariants at append', () => {
  it('accepts valid receipts', () => {
    const s = new ReceiptStore();
    [ok, refused, contra].forEach((r) => s.append(H, r));
    expect(s.length).toBe(3);
  });
  it('rejects VERIFIED missing quote, page or line_range', () => {
    const s = new ReceiptStore();
    for (const bad of [{ ...ok, quote_text: null }, { ...ok, quote_text: '' }, { ...ok, page: null }, { ...ok, page: 0 },
      { ...ok, line_range: null }, { ...ok, line_range: [5, 4] }, { ...ok, value: '' }])
      expect(() => s.append(H, bad as unknown as Receipt)).toThrow();
    expect(s.length).toBe(0);
  });
  it('rejects REFUSED with any non-null evidence or without reason', () => {
    const s = new ReceiptStore();
    for (const bad of [{ ...refused, quote_text: 'x' }, { ...refused, page: 1 }, { ...refused, line_range: [1, 1] },
      { ...refused, reason: undefined }, { ...refused, reason: 'BOGUS' }])
      expect(() => s.append(H, bad as unknown as Receipt)).toThrow();
    expect(s.length).toBe(0);
  });
  it('rejects CONTRADICTED without both sides', () => {
    const s = new ReceiptStore();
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
    const s = new ReceiptStore();
    const e = s.append(H, ok);
    expect(() => { (e.receipt as any).value = '99%'; }).toThrow();
    (s.entries() as any[]).pop();
    (s.entries() as any[]).length = 0;
    expect(s.length).toBe(1);
    expect(s.entries()[0].receipt.value).toBe('40%');
  });
  it('does not alias the caller object', () => {
    const s = new ReceiptStore();
    const mine = { ...ok };
    s.append(H, mine);
    mine.value = '99%';
    expect(s.entries()[0].receipt.value).toBe('40%');
  });
});

describe('export and replay', () => {
  it('replay of the JSON export rebuilds identical state', () => {
    const s = new ReceiptStore();
    [ok, refused, contra].forEach((r) => s.append(H, r));
    const json = s.exportJson();
    const r = ReceiptStore.replay(json);
    expect(r.entries()).toEqual(s.entries());
    expect(r.exportJson()).toBe(json);
  });
  it('replay re-checks invariants and sequence', () => {
    const s = new ReceiptStore();
    s.append(H, ok);
    const o = JSON.parse(s.exportJson());
    o.log[0].receipt.quote_text = null;
    expect(() => ReceiptStore.replay(JSON.stringify(o))).toThrow();
    const o2 = JSON.parse(s.exportJson());
    o2.log[0].seq = 5;
    expect(() => ReceiptStore.replay(JSON.stringify(o2))).toThrow();
  });
});

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { ingestPdf, type IngestedDoc } from '../src/ingest/ingest';
import { verifyProposal } from '../src/verify/verify';
import { ReceiptStore } from '../src/store/store';
import { detectContradictions, recordContradictions } from '../src/contradiction/detect';
import { normaliseLabel } from '../src/contradiction/aliases';

const key = JSON.parse(readFileSync('benchmark/seeded/SEEDED-SYNTHETIC-contradictions.key.json', 'utf8'));
const TYPE: Record<string, string> = { weight: 'assessment_weight', date: 'due_date', topic: 'topic' };
const VALUE = /\d+(?:\.\d+)?%|\d+ percent|(?:January|February|March|April|May|June) \d{1,2}(?:, \d{4})?|(?<=topic: ).+?(?=\.$)/;

let doc: IngestedDoc;
beforeAll(async () => {
  const r = await ingestPdf(new Uint8Array(readFileSync('benchmark/seeded/SEEDED-SYNTHETIC-contradictions.pdf')));
  if (!r.ok) throw new Error('ingest');
  doc = r.doc;
});

function load(store: ReceiptStore, field_type: string, quote: string, page: number) {
  store.registerDocument(doc);
  const value = VALUE.exec(quote)![0];
  const r = verifyProposal(doc, { field_type, value, quote_text: quote, page });
  expect(r.status).toBe('VERIFIED');
  return store.append(doc.sha256, r);
}

describe('seeded set', () => {
  it('detects all planted contradictions and no decoy', () => {
    const store = new ReceiptStore();
    for (const c of key.contradictions) for (const s of [c.a, c.b]) load(store, TYPE[c.kind], s.quote, s.page);
    for (const d of key.decoys) for (const s of [d.a, d.b]) {
      const type = d.kind.startsWith('year') ? 'due_date' : 'assessment_weight';
      load(store, type, s.quote, s.page);
    }
    const pairs = detectContradictions(store.entries());
    expect(pairs.length).toBe(12);
    for (const c of key.contradictions) {
      const hit = pairs.filter((p) => {
        const q = [(p.a.receipt as any).quote_text, (p.b.receipt as any).quote_text];
        return q.includes(c.a.quote) && q.includes(c.b.quote);
      });
      expect(hit.length, c.id).toBe(1);
    }
  });
});

const doc2 = (lines: string[]): IngestedDoc => ({ sha256: 'a'.repeat(64), pages: [{ page: 1, text_empty: false, lines: lines.map((t, i) => ({ n: i + 1, text: t })) }] });
function run(lines: string[], items: Array<[string, string, string]>) {
  const d = doc2(lines);
  const store = new ReceiptStore();
  store.registerDocument(d);
  for (const [ft, value, quote] of items) {
    const r = verifyProposal(d, { field_type: ft, value, quote_text: quote, page: 1 });
    expect(r.status).toBe('VERIFIED');
    store.append(d.sha256, r);
  }
  return store;
}

describe('identity rules', () => {
  it('normalises labels through the documented alias table only', () => {
    expect(normaliseLabel('Mid-term')).toBe('midterm exam');
    expect(normaliseLabel('The Final Exam')).toBe('final exam');
    expect(normaliseLabel('Lab report 1')).toBe('lab report 1');
    expect(normaliseLabel('Lab reports')).not.toBe(normaliseLabel('Lab report 1'));
  });
  it('contradicts across alias spellings', () => {
    const s = run(['Midterm is worth 30% of the grade.', 'The mid-term exam is worth 25% of the grade.'], [
      ['assessment_weight', '30%', 'Midterm is worth 30% of the grade.'],
      ['assessment_weight', '25%', 'The mid-term exam is worth 25% of the grade.'],
    ]);
    expect(detectContradictions(s.entries())).toHaveLength(1);
  });
  it('different labels never contradict', () => {
    const s = run(['Midterm is worth 30% of the grade.', 'Final exam is worth 25% of the grade.'], [
      ['assessment_weight', '30%', 'Midterm is worth 30% of the grade.'],
      ['assessment_weight', '25%', 'Final exam is worth 25% of the grade.'],
    ]);
    expect(detectContradictions(s.entries())).toHaveLength(0);
  });
  it('different field types never contradict', () => {
    const s = run(['Week 3 topic: Sampling.', 'Week 3 is due on May 1, 2027.'], [
      ['topic', 'Sampling', 'Week 3 topic: Sampling.'],
      ['due_date', 'May 1, 2027', 'Week 3 is due on May 1, 2027.'],
    ]);
    expect(detectContradictions(s.entries())).toHaveLength(0);
  });
  it('unlabelled value never contradicts a labelled one', () => {
    const s = run(['30% of the grade.', 'Midterm is worth 25% of the grade.'], [
      ['assessment_weight', '30%', '30% of the grade.'],
      ['assessment_weight', '25%', 'Midterm is worth 25% of the grade.'],
    ]);
    expect(detectContradictions(s.entries())).toHaveLength(0);
  });
  it('stated basis vs unstated basis is not a contradiction; same basis is', () => {
    const lines = ['Journal is worth 10% of the grade, based on best 8 of 10.', 'Journal is worth 15% of the grade.', 'Journal is worth 12% of the grade, based on best 8 of 10.'];
    const mk = (idx: number[]) => run(lines, idx.map((i) => ['assessment_weight', /\d+%/.exec(lines[i])![0], lines[i]] as [string, string, string]));
    expect(detectContradictions(mk([0, 1]).entries())).toHaveLength(0);
    expect(detectContradictions(mk([0, 2]).entries())).toHaveLength(1);
  });
  it('different stated bases are not a contradiction', () => {
    const lines = ['Journal is worth 10% of the grade, based on best 8 of 10.', 'Journal is worth 12% of the grade, based on best 5 of 10.'];
    const s = run(lines, lines.map((l) => ['assessment_weight', /\d+%/.exec(l)![0], l] as [string, string, string]));
    expect(detectContradictions(s.entries())).toHaveLength(0);
  });
  it('year-less vs year-ful is a precision difference, even when month and day differ', () => {
    const s = run(['Poster is due on April 9.', 'Poster is due on April 12, 2027.', 'Poster is due on April 9, 2027.'], [
      ['due_date', 'April 9', 'Poster is due on April 9.'],
      ['due_date', 'April 12, 2027', 'Poster is due on April 12, 2027.'],
    ]);
    expect(detectContradictions(s.entries())).toHaveLength(0);
  });
  it('two year-ful dates that differ contradict, equal ones do not', () => {
    const l = ['Poster is due on April 9, 2027.', 'Poster is due on April 9, 2028.', 'Poster is due on Apr 9, 2027.'];
    const mk = (idx: number[]) => run(l, idx.map((i) => ['due_date', /[A-Z][a-z]+ \d+, \d{4}/.exec(l[i])![0], l[i]] as [string, string, string]));
    expect(detectContradictions(mk([0, 1]).entries())).toHaveLength(1);
    expect(detectContradictions(mk([0, 2]).entries())).toHaveLength(0);
  });
  it('a line with two dates is not parsed', () => {
    const l = ['Poster is due on April 9, 2027 or April 10, 2027.', 'Poster is due on May 9, 2027.'];
    const s = run(l, [['due_date', 'April 9, 2027', l[0]], ['due_date', 'May 9, 2027', l[1]]]);
    expect(detectContradictions(s.entries())).toHaveLength(0);
  });
  it('topics: containment is precision, disjoint is a contradiction', () => {
    const l = ['Week 3 topic: Sampling.', 'Week 3 topic: Sampling methods.', 'Week 3: Bootstrapping'];
    const mk = (idx: number[]) => run(l, idx.map((i) => ['topic', i === 2 ? 'Bootstrapping' : i === 0 ? 'Sampling' : 'Sampling methods', l[i]] as [string, string, string]));
    expect(detectContradictions(mk([0, 1]).entries())).toHaveLength(0);
    expect(detectContradictions(mk([0, 2]).entries())).toHaveLength(1);
  });
});

describe('ledger behaviour', () => {
  const l = ['Midterm is worth 30% of the grade.', 'Midterm is worth 25% of the grade.'];
  const items: Array<[string, string, string]> = [
    ['assessment_weight', '30%', l[0]],
    ['assessment_weight', '25%', l[1]],
  ];
  it('appends one entry per side with both values, quotes, pages and lines; earlier entries unchanged', () => {
    const s = run(l, items);
    const before = JSON.stringify(s.entries());
    const added = recordContradictions(s);
    expect(added).toHaveLength(2);
    expect(JSON.stringify(s.entries().slice(0, 2))).toBe(before);
    const [f, b] = added.map((e) => e.receipt) as any[];
    expect(f).toMatchObject({ status: 'CONTRADICTED', value: '30%', quote_text: l[0], page: 1, line_range: [1, 1] });
    expect(f.counterpart).toMatchObject({ value: '25%', quote_text: l[1], page: 1, line_range: [2, 2] });
    expect(b.value).toBe('25%');
    expect(b.counterpart.value).toBe('30%');
    expect(JSON.stringify(added)).not.toMatch(/winner|average|resolved/i);
  });
  it('is idempotent and replayable', () => {
    const s = run(l, items);
    recordContradictions(s);
    expect(recordContradictions(s)).toHaveLength(0);
    expect(ReceiptStore.replay(s.exportJson(), [doc2(l)]).exportJson()).toBe(s.exportJson());
  });
  it('does not pair entries from different documents', () => {
    const s = run(l, items);
    const other = s.entries()[1];
    const t = new ReceiptStore();
    t.registerDocument(doc2(l));
    t.registerDocument({ ...doc2(l), sha256: 'b'.repeat(64) });
    t.append(s.entries()[0].doc_sha256, s.entries()[0].receipt);
    t.append('b'.repeat(64), other.receipt);
    expect(detectContradictions(t.entries())).toHaveLength(0);
  });
});

describe('year-less dates', () => {
  const dl = ['Midterm is due March 3.', 'Midterm is due March 10.', 'Midterm is due March 3, 2026.', 'Essay is due May 4.', 'Essay will be due May 4.'];
  const dated = (a: number, b: number) =>
    run(dl, [a, b].map((i) => ['due_date', dl[i].replace(/^.*due /, '').replace(/\.$/, ''), dl[i]] as [string, string, string]));
  it('flags two year-less dates for the same label when month or day differ', () => {
    expect(detectContradictions(dated(0, 1).entries())).toHaveLength(1);
  });
  it('treats year-less vs year-ful as a precision difference', () => {
    expect(detectContradictions(dated(0, 2).entries())).toHaveLength(0);
    expect(detectContradictions(dated(1, 2).entries())).toHaveLength(0);
  });
  it('does not flag identical year-less dates on different lines', () => {
    expect(detectContradictions(dated(3, 4).entries())).toHaveLength(0);
  });
  it('records both sides without choosing one', () => {
    const s = dated(0, 1);
    const added = recordContradictions(s);
    expect(added).toHaveLength(2);
  });
});

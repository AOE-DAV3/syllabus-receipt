import { readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ingestPdf, type IngestedDoc } from '../src/ingest/ingest';
import { runPipeline, type Counts } from '../src/pipeline';
import { ReceiptStore } from '../src/store/store';
import type { Receipt } from '../src/store/receipt';
import { naiveBaseline } from './baseline';
import { formatScore, scoreDoc, sumScores, type AnswerKey, type DocScore } from './score-lib';

const DIRS = [
  { name: 'benchmark/seeded', dir: 'benchmark/seeded' },
  { name: 'public/samples', dir: 'public/samples' },
];
const LABEL = 'SEEDED / SYNTHETIC documents only. Not the real-20 benchmark.';

interface DocRun { dir: string; file: string; sha256: string; pipeline: DocScore; counts: Counts; reconciliation: { ok: boolean; detail: string }; baseline: DocScore }

async function runDoc(dir: string, pdf: string): Promise<DocRun> {
  const bytes = new Uint8Array(readFileSync(join(dir, pdf)));
  const key = JSON.parse(readFileSync(join(dir, pdf.replace(/\.pdf$/, '.key.json')), 'utf8')) as AnswerKey;
  const store = new ReceiptStore();
  const run = await runPipeline(bytes, store);
  if (!run.ok) throw new Error(`${pdf} rejected: ${run.error}`);
  const ledger: Receipt[] = store.entries().filter((e) => e.doc_sha256 === run.doc.sha256).map((e) => e.receipt);
  const doc: IngestedDoc = run.doc;
  return {
    dir, file: pdf, sha256: doc.sha256,
    pipeline: scoreDoc(doc, key, ledger), counts: run.counts, reconciliation: run.reconciliation,
    baseline: scoreDoc(doc, key, naiveBaseline(doc)),
  };
}

async function main(): Promise<void> {
  const lines: string[] = [];
  const out = (s = ''): void => { lines.push(s); };
  const date = new Date().toISOString().slice(0, 10);
  out(`Syllabus Receipt score, run date ${date}`);
  out(LABEL);
  out('Counts first, percentages second. Rubric: benchmark/rubric.md (dated 2026-12-31).');

  const runs: DocRun[] = [];
  const json: Record<string, unknown> = { run_date: date, label: LABEL, sets: {} };
  let ok = true;
  for (const d of DIRS) {
    const pdfs = readdirSync(d.dir).filter((f) => f.endsWith('.pdf')).sort();
    const rows: DocRun[] = [];
    for (const f of pdfs) rows.push(await runDoc(d.dir, f));
    runs.push(...rows);
    out();
    out(`=== ${d.name} (${rows.length} documents) ===`);
    for (const r of rows) {
      out(`-- ${r.file}  sha256 ${r.sha256.slice(0, 12)}`);
      out(`  PIPELINE attempted fields: ${r.counts.attempted} = verified ${r.counts.verified} + contradicted ${r.counts.contradicted} + refused ${r.counts.refused}; reconcile: ${r.reconciliation.ok ? 'OK' : 'FAILED'} (${r.reconciliation.detail})`);
      formatScore(r.pipeline).forEach((l) => out(l));
      out(`  BASELINE (naive, no quote-back; not the real-20 benchmark)`);
      formatScore(r.baseline).forEach((l) => out(l));
      if (!r.reconciliation.ok || r.pipeline.gate_failed > 0) ok = false;
    }
    const tp = sumScores(`${d.name} total`, rows.map((r) => r.pipeline));
    const tb = sumScores(`${d.name} total`, rows.map((r) => r.baseline));
    const att = rows.reduce((a, r) => ({ attempted: a.attempted + r.counts.attempted, verified: a.verified + r.counts.verified, contradicted: a.contradicted + r.counts.contradicted, refused: a.refused + r.counts.refused }), { attempted: 0, verified: 0, contradicted: 0, refused: 0 });
    out(`-- TOTAL ${d.name}`);
    out(`  PIPELINE attempted fields: ${att.attempted} = verified ${att.verified} + contradicted ${att.contradicted} + refused ${att.refused}`);
    formatScore(tp).forEach((l) => out(l));
    out('  BASELINE (naive, no quote-back; not the real-20 benchmark)');
    formatScore(tb).forEach((l) => out(l));
    (json.sets as Record<string, unknown>)[d.name] = { documents: rows, pipeline_total: { counts: att, score: tp }, baseline_total: { score: tb } };
  }
  const shas = new Map<string, string[]>();
  for (const r of runs) shas.set(r.sha256, [...(shas.get(r.sha256) ?? []), `${r.dir}/${r.file}`]);
  const dupes = [...shas.values()].filter((v) => v.length > 1).length;
  out();
  out(`Note: ${dupes} of ${shas.size} distinct documents appear in both directories (public/samples holds copies of benchmark/seeded), so the two sets are not independent.`);
  out(`Gate and reconcile result: ${ok ? 'PASS' : 'FAIL'}`);
  json.gate_and_reconcile = ok ? 'PASS' : 'FAIL';

  mkdirSync('benchmark/results', { recursive: true });
  writeFileSync(`benchmark/results/score-${date}.txt`, lines.join('\n') + '\n');
  writeFileSync(`benchmark/results/score-${date}.json`, JSON.stringify(json, null, 2) + '\n');
  console.log(lines.join('\n'));
  console.log(`\nWrote benchmark/results/score-${date}.txt and .json`);
  if (!ok) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });

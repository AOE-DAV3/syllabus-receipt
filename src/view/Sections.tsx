import type { Diagnostics } from '../pipeline';
import type { Evidence } from '../store/receipt';
import type { ContradictionRow, ReceiptRow, RefusalRow, ViewCounts, ViewModel } from './model';

const FIELD_LABEL: Record<string, string> = { assessment_weight: 'Weight', due_date: 'Due date', topic: 'Topic' };
const label = (t: string): string => FIELD_LABEL[t] ?? t;
const lines = (e: Evidence): string => (e.line_range[0] === e.line_range[1] ? `line ${e.line_range[0]}` : `lines ${e.line_range[0]} to ${e.line_range[1]}`);

/** "Also stated at: ..." from corroborating_locations, or null when there are none. Display only. */
function also(r: ReceiptRow): string | null {
  const locs = (r.entry.receipt as { corroborating_locations?: Array<{ page: number; line_range: [number, number] }> }).corroborating_locations;
  if (!locs || locs.length === 0) return null;
  const parts = locs.map((l) => `p. ${l.page} ${l.line_range[0] === l.line_range[1] ? `line ${l.line_range[0]}` : `lines ${l.line_range[0]}\u2013${l.line_range[1]}`}`);
  return `Also stated at: ${parts.join('; ')}`;
}

export function CountsHeader({ counts }: { counts: ViewCounts }) {
  return (
    <p className="counts" data-testid="counts">
      Attempted {counts.attempted} = verified {counts.verified} + contradicted {counts.contradicted} + refused {counts.refused}
    </p>
  );
}

/** One small line on every run. When nothing was attempted it also states the reason, and it cannot render without one. */
export function DiagnosticsLine({ d }: { d: Diagnostics }) {
  const base = `Pages read ${d.pages}, lines extracted ${d.lines}, candidates attempted ${d.attempted}.`;
  if (d.attempted === 0) {
    const reason = d.reason && d.reason.trim() !== '' ? d.reason : 'unknown, the pipeline gave no reason (this is a bug)';
    return (
      <div role="alert" className="diagnostic zero" data-testid="diagnostic-zero">
        <p>{base} Reason: {reason}.</p>
        {d.empty_pages.length > 0 && <p>Pages with no text: {d.empty_pages.join(', ')}.</p>}
        <p>Lines per page: {d.lines_per_page.join(', ') || 'none'}.</p>
      </div>
    );
  }
  return <p className="diagnostic" data-testid="diagnostic">{base}</p>;
}

export function LimitHeader() {
  return (
    <p className="limit" data-testid="limit">
      Every value here is quoted from the PDF text and found in it character for character after whitespace, quote and hyphen normalisation. Only weights, due dates and topics are looked for. Scanned PDFs have no text layer and are not read.
    </p>
  );
}

export function CleanView({ rows }: { rows: ReceiptRow[] }) {
  return (
    <section aria-labelledby="clean-h" data-testid="clean">
      <h2 id="clean-h">Weights and dates</h2>
      <LimitHeader />
      {rows.length === 0 && <p>No uncontradicted weights or dates were verified.</p>}
      <ReceiptList rows={rows} />
    </section>
  );
}

export function TopicsView({ rows }: { rows: ReceiptRow[] }) {
  return (
    <section aria-labelledby="top-h" data-testid="topics">
      <h2 id="top-h">Weekly topics</h2>
      {rows.length === 0 && <p>No uncontradicted weekly topics were verified.</p>}
      <ReceiptList rows={rows} />
    </section>
  );
}

function ReceiptList({ rows }: { rows: ReceiptRow[] }) {
  return (
    <ul className="rows">
        {rows.map((r) => (
          <li key={r.entry.seq}>
            <details>
              <summary>
                <span className="kind">{label(r.field_type)}</span> <strong>{r.evidence.value}</strong>{' '}
                <span className="badge ok">VERIFIED</span>
              </summary>
              <blockquote>{r.evidence.quote_text}</blockquote>
              <p className="where">page {r.evidence.page}, {lines(r.evidence)}</p>
              {also(r) && <small className="also" data-testid="also-stated">{also(r)}</small>}
            </details>
          </li>
        ))}
    </ul>
  );
}

function Side({ e }: { e: Evidence }) {
  return (
    <div className="side">
      <blockquote>{e.quote_text}</blockquote>
      <p><span className="kind">Value</span> <strong>{e.value}</strong></p>
      <p className="where">page {e.page}, {lines(e)}</p>
    </div>
  );
}

export function ContradictionLedger({ rows }: { rows: ContradictionRow[] }) {
  return (
    <section aria-labelledby="con-h" data-testid="contradictions">
      <h2 id="con-h">Contradiction ledger</h2>
      <p>Both statements are kept. This tool does not say which one is right.</p>
      {rows.length === 0 && <p>No contradictions found among the verified fields.</p>}
      {rows.map((r, i) => (
        <article className="pair" key={i}>
          <h3>{label(r.field_type)}</h3>
          <div className="sides"><Side e={r.a} /><Side e={r.b} /></div>
        </article>
      ))}
    </section>
  );
}

export function RefusalLedger({ rows }: { rows: RefusalRow[] }) {
  return (
    <section aria-labelledby="ref-h" data-testid="refusals" className="refusals">
      <h2 id="ref-h">Refusal ledger</h2>
      <p>Refusing is a valid result. These fields were found but not stated as verified.</p>
      {rows.length === 0 && <p>Nothing was refused.</p>}
      <ul className="rows">
        {rows.map((r) => (
          <li key={r.entry.seq}>
            <span className="kind">{label(r.receipt.field_type)}</span> <span className="badge refused">REFUSED</span>{' '}
            <code>{r.receipt.reason}</code>
            {r.receipt.reason === 'FIELD_ABSENT' && <> no candidate accepted by the extractor</>}
            {r.receipt.value !== null && <> claimed value (unverified) <strong>{r.receipt.value}</strong></>}
            <p className="where">Search scope: {r.receipt.search_scope}</p>
            {r.receipt.nearest_line_diagnostic && (
              <p className="nearest" data-testid="nearest-line">
                Nearest line (diagnostic, not a source): page {r.receipt.nearest_line_diagnostic.page}, line {r.receipt.nearest_line_diagnostic.line}, {JSON.stringify(r.receipt.nearest_line_diagnostic.text)}
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ReceiptView({ model, diagnostics }: { model: ViewModel; diagnostics: Diagnostics }) {
  if (!model.ok)
    return (
      <>
        <DiagnosticsLine d={diagnostics} />
        <p role="alert" className="refuse-render" data-testid="refuse-render">
          The counts do not reconcile, so nothing is shown. {model.reason}
        </p>
      </>
    );
  return (
    <>
      <DiagnosticsLine d={diagnostics} />
      <CountsHeader counts={model.counts} />
      <CleanView rows={model.clean} />
      <TopicsView rows={model.topics} />
      <ContradictionLedger rows={model.contradictions} />
      <RefusalLedger rows={model.refusals} />
    </>
  );
}

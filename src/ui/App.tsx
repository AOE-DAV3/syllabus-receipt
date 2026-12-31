import { useState } from 'react';
import { runPipeline, type Diagnostics } from '../pipeline';
import { ReceiptStore } from '../store/store';
import { buildView, type ViewModel } from '../view/model';
import { ReceiptView } from '../view/Sections';

export type State =
  | { kind: 'idle' }
  | { kind: 'busy' }
  | { kind: 'rejected'; message: string }
  | { kind: 'done'; name: string; model: ViewModel; diagnostics: Diagnostics };

const REJECT_TEXT = {
  NOT_PDF: 'This file is not a PDF.',
  ENCRYPTED: 'This PDF is password protected and was not read.',
  CORRUPT: 'This PDF could not be parsed.',
} as const;

export async function analyse(bytes: Uint8Array, name: string): Promise<State> {
  const store = new ReceiptStore();
  const res = await runPipeline(bytes, store);
  if (!res.ok) return { kind: 'rejected', message: `${REJECT_TEXT[res.error]} ${res.detail}` };
  const entries = store.entries().filter((e) => e.doc_sha256 === res.doc.sha256);
  const model = res.reconciliation.ok
    ? buildView(entries, res.counts)
    : ({ ok: false, reason: res.reconciliation.detail } as ViewModel);
  return { kind: 'done', name, model, diagnostics: res.diagnostics };
}

const SAMPLES = [
  { label: 'Load sample SEEDED document', file: 'SEEDED-SYNTHETIC-contradictions.pdf' },
  { label: 'Load sample clean syllabus', file: 'SEEDED-SYNTHETIC-clean-syllabus.pdf' },
];

/** Every state renders something: a failure is shown as an error, a finished run always carries its diagnostics. */
export function Outcome({ state }: { state: State }) {
  if (state.kind === 'busy') return <p>Reading...</p>;
  if (state.kind === 'rejected') return <p role="alert" data-testid="rejected">{state.message}</p>;
  if (state.kind === 'done')
    return (
      <>
        <p className="docname">Document: {state.name}</p>
        <ReceiptView model={state.model} diagnostics={state.diagnostics} />
      </>
    );
  return null;
}

export function App() {
  const [state, setState] = useState<State>({ kind: 'idle' });

  const run = async (get: () => Promise<Uint8Array>, name: string) => {
    setState({ kind: 'busy' });
    try {
      setState(await analyse(await get(), name));
    } catch (e) {
      setState({ kind: 'rejected', message: `Could not read the file. ${String((e as Error)?.message ?? e)}` });
    }
  };

  return (
    <main>
      <h1>Syllabus Receipt</h1>
      <p>Upload a syllabus PDF. Every weight and due date shown comes with the exact quote and page it was found on.</p>
      <div className="controls">
        <label>
          Upload PDF{' '}
          <input
            type="file"
            accept="application/pdf"
            onChange={(ev) => {
              const f = ev.target.files?.[0];
              if (f) void run(async () => new Uint8Array(await f.arrayBuffer()), f.name);
            }}
          />
        </label>
        {SAMPLES.map((s) => (
          <button
            key={s.file}
            type="button"
            onClick={() =>
              void run(async () => {
                const r = await fetch(import.meta.env.BASE_URL + 'samples/' + s.file);
                if (!r.ok) throw new Error(`sample fetch failed: ${r.status}`);
                return new Uint8Array(await r.arrayBuffer());
              }, s.file)
            }
          >
            {s.label}
          </button>
        ))}
      </div>
      <Outcome state={state} />
    </main>
  );
}

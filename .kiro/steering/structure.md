# Structure
`src/<module>/` modules: ingest, extract, verify, contradiction, store, view (plus ui shell).
- ingest: PDF to pages and lines with positions.
- extract: proposes candidate fields with quotes.
- verify: only path to VERIFIED.
- contradiction: pairs of verified fields with conflicting values.
- store: append-only records.
- view: renders receipts and ledger. **view must never import extract.**
Other: `benchmark/{rubric.md,seeded,real-20}`, `scripts/`, `public/samples/`, `tests/`.

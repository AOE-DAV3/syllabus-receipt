# Design
Pipeline: ingest -> extract (proposals) -> verify (VERIFIED or REFUSED) -> contradiction (marks CONTRADICTED, keeps both) -> store (append-only) -> view.
View depends on store and shared types only, never on extract.
Receipt field shape: `{field_type, value, quote_text, page, line_range, status, reason?}`.
Normalisation function lives in verify and is applied to both quote and source span; comparison is exact string equality of the normalised forms.
Scoring script compares receipts to answer keys per benchmark/rubric.md.

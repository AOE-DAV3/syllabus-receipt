# Benchmark rubric

Dated: 2026-12-31

All documents in `benchmark/seeded/` are SEEDED / SYNTHETIC. No number is reported unless produced by running the scoring command.

## Metrics
- **Coverage**: verified fields with a correct value and quote, divided by fields in the answer key that are quotable.
- **Correct refusals**: key-listed fields that are REFUSED with the key's reason code, divided by all key-listed refusals. A key entry matches a receipt by exact field_type and reason; a `FIELD_ABSENT` receipt also satisfies a key reason of `NOT_FOUND` for the same field_type. The pipeline only attempts assessment_weight, due_date and topic, so key entries for other field types (late policy, attendance, office hours) are never matched and are not invented.
- **Missed quotable fields**: quotable key fields that were REFUSED or absent. Reported as a count and a list.
- **Seeded contradiction recall**: planted contradictions in the key whose two quotes both appear in a ledger entry, divided by planted contradictions. Also report false contradictions on decoys (must be 0).
- **Zero-unquoted gate**: pass only if every VERIFIED or CONTRADICTED field has a quote that matches the source span exactly after normalisation, with page and line_range. Any failure fails the gate regardless of other metrics.

## Rules
- Exact span matching only. Normalisation: NFC, whitespace collapse, curly to straight quotes, hyphen variants. Case, digits and months are untouched.
- Decoys (year-less vs year-ful, unlabelled vs labelled, stated vs unstated basis) must not produce contradictions.
- The ledger shows both quotes and never resolves them.

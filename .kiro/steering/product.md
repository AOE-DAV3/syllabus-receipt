# Product: Syllabus Receipt

A static, client-only tool that reads a course syllabus PDF and produces a receipt of fields. Every field is either backed by evidence or explicitly refused.

## Rules (binding)
- Every field has a verbatim quote, a page, and a line_range, or it is REFUSED with a reason code. A REFUSED field has null quote, page and line_range.
- Only the verifier can set status VERIFIED. Extractors only propose.
- The contradiction ledger shows both quotes side by side and never resolves or ranks them.
- No reminders, calendar export, study-time suggestions, or edit controls.
- Matching is exact span matching only. Normalisation is limited to NFC, whitespace collapse, curly to straight quotes, and hyphen variants. Case is preserved. Digits and months are never normalised.
- Seeded documents are labelled SEEDED / SYNTHETIC in filename and text.
- The store is append-only.
- Never fabricate benchmark results. Every reported number comes from a command that was run. The real-20 benchmark has no numbers until collected.

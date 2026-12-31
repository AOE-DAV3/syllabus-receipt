# Requirements
1. Ingest a PDF locally and expose pages and numbered lines.
2. Attempted-field set: course_title, instructor, assessment_weight (per assessment), due_date (per assessment), topic (per week), late_policy, attendance_policy.
3. Each field: field_type, value, quote_text, page, line_range, status in {VERIFIED, REFUSED, CONTRADICTED}.
4. REFUSED requires a reason code: NOT_FOUND, AMBIGUOUS, AMBIGUOUS_MATCH (quote matches more than one span), QUOTE_NOT_IN_SOURCE, VALUE_NOT_IN_QUOTE, UNSTATED_BASIS, MISSING_YEAR, UNLABELLED_VALUE. Quote, page, line_range are null.
5. Verification: quote must match source span exactly after normalisation (NFC, whitespace collapse, curly to straight quotes, hyphen variants). Case preserved; digits and months untouched.
6. Contradictions: same identity (field_type + assessment/topic key) with different values, both verified. Identity rules: year-less vs year-ful dates, unlabelled vs labelled values, and stated vs unstated basis are not contradictions. Ledger shows both quotes and never resolves.
7. Store is append-only.
8. No reminders, calendar, study-time, or edit controls.
9. Seeded docs labelled SEEDED / SYNTHETIC; benchmark rubric dated 2026-12-31.

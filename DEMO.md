# Demo script (3 minutes)

Setup: run the dev server (`npm run dev`) or open the live page at https://aoe-dav3.github.io/syllabus-receipt/. Say up front that the sample documents are synthetic and labelled SEEDED.

## 0:00 to 0:30 The claim and the numbers

Say this is for the College+ division. "Syllabus Receipt only shows a value if it can quote the PDF back, character for character, with page and line. Otherwise it refuses. If the PDF contradicts itself, it shows both and does not choose."

Then give the real-20 numbers, including the misses (draft answer keys, human spot-check still needed): zero unquoted, 202 quotes, 0 failed. Overall 107 of 363 fields, up from 89. Topics only 40 of 255. Dates 13 of 30. Contradictions found 2 of 6 in scope. Correct refusals 19 of 48, and 0 by strict reason match. AMBIGUOUS refusals 16, some on real weights. This round's fixes are not yet measured on real-20.

## 0:30 to 1:15 Clean view

1. Click **Load sample clean syllabus**.
2. Point at the counts header: `Attempted 6 = verified 6 + contradicted 0 + refused 0`.
3. Read the limit line above the weights and dates.
4. Expand one receipt: quote, page, line range.

## 1:15 to 2:15 Contradictions

1. Click **Load sample SEEDED document**.
2. Header: `Attempted 41 = verified 16 + contradicted 24 + refused 1`. Say the numbers must add up or the view will not render.
3. Scroll to the contradiction ledger. Pick the midterm weight (30% on page 1, 25% on page 4) and the Week 7 topic. Both quotes and pages sit side by side. Point out there is no resolve button, on purpose.

## 2:15 to 2:45 Refusal

1. Scroll to the refusal ledger. One entry: `UNLABELLED_VALUE`, "5 percent" with no grade context.
2. Say refusing is a valid result, not a failure.

## 2:45 to 3:00 Honest limits

State plainly: the sample documents are synthetic, the real-20 numbers are on draft keys and predate this round's fixes, no OCR for scanned PDFs, the extractor handles only weights, dates and topics, and 0 of 4 key-listed refusals were made. Optionally upload a non-PDF to show the rejection message.

# Demo script (3 minutes)

Setup: run the dev server (`npm run dev`) or open the Pages URL once it exists. Say up front that the sample documents are synthetic and labelled SEEDED.

## 0:00 to 0:30 The claim

"Syllabus Receipt only shows a value if it can quote the PDF back, character for character, with page and line. Otherwise it refuses. If the PDF contradicts itself, it shows both and does not choose."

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

State plainly: synthetic data only, no real-syllabus numbers yet, no OCR for scanned PDFs, the extractor handles only weights, dates and topics, and 0 of 4 key-listed refusals were made. Optionally upload a non-PDF to show the rejection message.

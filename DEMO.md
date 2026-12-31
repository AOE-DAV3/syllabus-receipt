# Demo script (3 minutes)

Live page: https://aoe-dav3.github.io/syllabus-receipt/ (or `npm run dev`).

Prep: no real syllabus PDF is bundled. The presenter brings their own text-layer syllabus (not a scan). The seeded sample, labelled SEEDED and synthetic, is the fallback for showing contradictions.

## 0:00 to 0:30 The claim and the numbers

Say, for the College+ division:

- Headline: zero unquoted. 216 quotes checked, 0 failed. Every value shown is quoted back from the PDF with page and line, or it is refused.
- Real-20 v3, on draft answer keys that still need a human spot-check:
  - Weights 54 of 78.
  - Dates 13 of 30.
  - Topics 55 of 255. This is the weakest field.
- False contradictions are down from 15 to 2.
- Refusal is the product. If the tool cannot quote it, it says so and does not guess.

## 0:30 to 1:00 Real syllabus upload

1. Upload the presenter's own text-layer syllabus with the upload control.
2. Point at the counts header: `Attempted N = verified V + contradicted C + refused R`. The numbers must add up or the view will not render.

## 1:00 to 1:30 A verified quote

1. In Weights and dates, expand one receipt.
2. Show the quote, page and line range. If the document states the same value in more than one place, small text under the receipt reads "Also stated at".

## 1:30 to 1:50 A refusal

1. Scroll to the refusal ledger and pick one entry. Read its reason code and search scope.
2. Say refusing is a valid result, not an error.

## 1:50 to 2:25 A contradiction with both quotes

1. If the uploaded syllabus has none, click **Load sample SEEDED document**. Header: `Attempted 41 = verified 16 + contradicted 24 + refused 1`.
2. In the contradiction ledger, pick the midterm weight (30% on page 1, 25% on page 4). Both quotes, values and pages sit side by side.
3. Say there is no resolve button, on purpose.

## 2:25 to 2:40 Clean verified-only view

1. Click **Load sample clean syllabus**. Header: `Attempted 6 = verified 6 + contradicted 0 + refused 0`.
2. Say the top sections list only verified, uncontradicted values.

## 2:40 to 3:00 What it does not do

- No reminders, no calendar export, no study-time suggestions, no hand edits.
- No OCR, so scanned PDFs are not read. It looks only for weights, due dates and topics.
- Known defect: a "FINAL EXAM 30 percent" line (Carleton-style) is still refused as `UNLABELLED_VALUE`.
- Real-20 numbers are v3 on draft keys, 2 of 6 contradictions found, and correct refusals are 19 of 48 (0 by strict reason match). Nothing beyond v3 is claimed.

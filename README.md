# Syllabus Receipt

Upload a syllabus PDF and get back its assessment weights, due dates and weekly topics, each with the exact quote, page and line range it came from. Anything that cannot be quoted back from the PDF text is refused instead of guessed. If the document states two different values for the same item, both are shown side by side and the tool does not pick one.

## Status

Early prototype. **Headline: zero unquoted: 216 quotes, 0 failed (v3)** (real-20 gate). The real-20 numbers below are measured on **draft answer keys; human spot-check still needed**. The v3 run measures the code at `2ffbaa0`. No numbers beyond v3 are claimed anywhere in this README. The real-20 PDFs are not in this repository. Live demo: [aoe-dav3.github.io/syllabus-receipt](https://aoe-dav3.github.io/syllabus-receipt/) (deployed via GitHub Pages from `main`).

## Real-20 results: v1, v2, v3

**Label: draft answer keys; human spot-check still needed.** Same 20 PDFs, same draft keys and same adapter in all three runs. The PDFs are not in this repo. v1 is the first run (pre-tuning, at 68ea1dd). v2 is the re-run after fixes 1 to 6 below. v3 is the re-run of the code at `2ffbaa0`. No extractor tuning was done between v3 and this documentation.

| Measure | v1 | v2 | v3 |
| --- | --- | --- | --- |
| Zero-unquoted gate | PASS, 196 quotes, 0 failed | PASS, 202 quotes, 0 failed | PASS, 216 quotes, 0 failed |
| Attempted = verified + contradicted + refused | 143 = 116 + 20 + 7 | 246 = 173 + 9 + 64 | 262 = 193 + 7 + 62 |
| Weights attributed | 47 of 78 | 54 of 78 | 54 of 78 |
| Nigerian outlines (weights) | 12 of 12 | 12 of 12 | 12 of 12 |
| Dates attributed | 13 of 30 | 13 of 30 | 13 of 30 |
| Dates, value found anywhere | 17 of 30 | 17 of 30 | 17 of 30 |
| Topics | 29 of 255 | 40 of 255 | 55 of 255 |
| Nigerian topics | 1 of 51 | 5 of 51 | 20 of 51 |
| Overall | 89 of 363 | 107 of 363 | 122 of 363 |
| Baseline (naive, for comparison) | 99 of 363 (weights 69, dates 15, topics 15) | same | same |
| Correct refusals (known-absent entries), all via FIELD_ABSENT | 0 of 48 | 19 of 48 | 19 of 48 |
| Contradictions detected (in scope) | 2 of 6 (both Virginia Tech) | 2 of 6 (both Virginia Tech) | 2 of 6 (both Virginia Tech) |
| False contradictions | 15 of 20 | 4 of 9 | 2 of 7 |
| HKUST DSAA2012 attempted, verified | 0, 0 | 5, 0 | 5, 0 |
| AMBIGUOUS refusals | 4 | 16 | 16 |

Strict reason-matched correct refusals: 0 of 48 in all three runs, reported separately from the FIELD_ABSENT row above.

Reading the table:

- In v3 the pipeline leads the baseline overall (122 vs 99) and on topics (55 vs 15). The baseline still leads on weights (69 vs 54) and dates (15 vs 13). It attempts everything, including totals and grade scales, and it never refuses, detects contradictions or proves quotes.
- Topics are the weakest field, 55 of 255.
- Dates attributed stayed at 13 of 30 in all three runs. 17 of 30 have the value found somewhere in the document.
- Contradictions detected stayed at 2 of 6 in scope, both Virginia Tech.
- False contradictions fell from 15 of 20 (v1) to 4 of 9 (v2) to 2 of 7 (v3).
- HKUST DSAA2012: 5 attempted, 0 verified in v2 and v3, all refused.
- No document lost coverage from v2 to v3.
- Known defect: the Carleton-style "FINAL EXAM 30 percent" refusal (`UNLABELLED_VALUE`) is still refused in v3. See Limits.
- The human spot-check of the draft answer keys is still needed. All numbers above depend on those keys.

Observed failure cases in the v1 run (the Carleton one persists in v3):

- Attempted 0 on one column-layout document that has a clear assessment table and a weekly schedule.
- A final exam worth 30 percent was refused as unlabelled.
- Several sentences with more than one percent were refused.

### Improvement work behind the v2 run

Fixes 1 to 6 produced the v2 numbers above. Each was also tested on synthetic fixtures. The later round of fixes (label window, column schedule blocks, date rows, corroboration, component/total guard, same-page AMBIGUOUS_MATCH) is part of the v3 run at `2ffbaa0`; v3 measures the code as a whole, not each fix on its own.

1. **Grade scales are not weights.** Root cause: any short label followed by a percent was read as an assessment weight, so "A 90%" or "Total 100%" became weights and then contradicted each other. Letter grades, totals, cumulative rows, ranges ("90-100%") and thresholds ("90% and above") are now not attempted at all.
2. **More topics.** Root cause: only "Week N:" sentences and a few numbered rows were attempted. Schedule rows under a schedule heading (numbered, or starting with a date) and "Lecture/Class/Session/Unit/Module/Part/Chapter N: text" lines are now proposed, each with its exact row as the quote.
3. **Column layouts.** Root cause: a table header joined to the first row read as a label with a date, rows with a date after the percent matched nothing, and label blocks produced no candidates. Header rows are now recognised, "Label N% date" rows are read, and label or date blocks beside a percent run are refused as AMBIGUOUS instead of being paired by position.
4. **Absent fields are refused.** Root cause: a field the document names but never states produced no unit. An exam-type label (midterm, final, quiz) with no weight or no date now gets a `FIELD_ABSENT` refusal, and a schedule heading with no topics gets one topic refusal.
5. **Several percents in one sentence.** Root cause: a sentence with two or more percents became one AMBIGUOUS refusal, and a no-colon line such as "FINAL EXAM 30 percent" needed a grading heading. Each percent is now split by clause and verified with its own label, and a label that names an assessment is enough context for a no-colon line.
6. **Date attribution and numbered labels.** Root cause: "Midterm One", "Midterm #1" and "first midterm" lost their number, and dates on a line that also held a weight were skipped. Number forms are now aliased, dates on weight lines are proposed, and a date quote that also holds another label's percent is refused.

### Real-PDF fix

- **Root cause.** Two defects compounded, and no error path was involved. (1) Ingest line grouping used a fixed y tolerance and joined items with no separator. Superscript ordinals ("27th") landed on their own row, and spaces were lost or fused ("December 16Final."), so dates never read as "Month day" on one line. (2) The extractor only matched same-line sentence patterns (a label and a percent with a colon or verb, "due" plus a date, "Week N:" topics). Real layouts put the label and percent on separate lines, give exam dates without "due", and use numbered schedule rows. Zero candidates is not an error in the pipeline, so the page showed Attempted 0 and nothing else.
- **Fix.** Ingest groups items by font-relative baseline and inserts a space at gaps. The extractor widens to multi-line label and percent cells, exam dates without "due", day-first and numeric dates, and numbered schedule rows. The verifier is unchanged and still requires an exact span. Every run now shows a diagnostics line (pages, lines, lines per page, empty pages, attempted, reason), and zero candidates renders an alert with a reason.
- **REFUSED receipts.** Refused entries no longer carry a quote, page or line range. The extractor's search-scope text no longer embeds "page N line M". A separate optional `nearest_line_diagnostic` (page, line, text) is shown as "Nearest line (diagnostic, not a source)". The ledger row shows the claimed value (unverified), the reason code and the search scope.

### How it was verified

- Synthetic real-layout fixtures (invented course "ECE 0000 Fixture Course"), generated by `scripts/gen-real-layout.ts` into `tests/fixtures/REAL-LAYOUT-SYNTHETIC-*.pdf`. They reproduce a repeated header/footer date, a split info table, superscript ordinals, separate label and percent lines, and numbered schedule rows. `tests/real-layout.test.ts` failed 11 of 12 before the fix and passes after.
- Diagnostic UI tests in `tests/ui.test.tsx` (6 new), which fail on the old source.
- Extractor limit tests in `tests/extractor-limits.test.ts` (19): numbered labels against day-first dates, loose "final"/"exam" labels, sentence boundaries, day-first dates followed by a time or count, and restored final-exam phrasings. 7 of the 19 fail on the v2 source (the other 12 are from v1).
- Fixture counts, from running the pipeline on each `tests/fixtures/REAL-LAYOUT-SYNTHETIC-*.pdf` at the current commit (attempted = verified + contradicted + refused):

| Fixture | Attempted | Verified | Contradicted | Refused |
| --- | --- | --- | --- | --- |
| syllabus | 23 | 9 | 10 | 4 |
| formats | 13 | 9 | 2 | 2 |
| columns | 5 | 0 | 0 | 5 |
| columns-assessment | 45 | 21 | 0 | 24 |
| gradescale | 7 | 4 | 0 | 3 |
| schedule | 15 | 13 | 0 | 2 |
| multipercent | 13 | 9 | 0 | 4 |
| dates | 15 | 12 | 0 | 3 |

- No live check and no real-browser check was done from the sandbox. No Chromium or Playwright was available, so the built app and pdf.js worker were not exercised in a browser. Only the built asset paths were read.

### Not verified

- The actual PDF that failed is not in the repo. It has not been run through this code here.
- A live check on GitHub Pages is pending the user.
- The real-20 numbers are on draft answer keys and have not had a human spot-check.

## Run it

```
npm install
npm run dev          # local dev server
npm run build        # tsc --noEmit, then vite build into dist/
npx vitest run       # tests
npm run score        # scores the seeded sets, writes benchmark/results/
npm run gen:samples  # regenerates the synthetic PDFs and answer keys
```

Everything runs in the browser. There is no server and no network call except fetching the bundled sample PDFs. The page has an upload control and two buttons that load the sample SEEDED document and the sample clean syllabus.

## What the screen shows

One screen, four sections, under a header that reads `Attempted N = verified V + contradicted C + refused R`. If those numbers do not reconcile with each other and with the ledger, the view refuses to render and shows only the mismatch.

1. **Weights and dates.** Verified, uncontradicted values only, each with an expandable receipt (quote, page, lines) and a header stating the limits.
2. **Weekly topics.** Verified, uncontradicted topics, each with an expandable receipt. Every verified, uncontradicted field counted in the header appears in section 1 or 2, and the view refuses to render if the two disagree.
3. **Contradiction ledger.** Both quotes, both values, both pages side by side. There is no resolve action.
4. **Refusal ledger.** Fields that were found but not stated as verified, or named but not stated (`FIELD_ABSENT`), with a reason code. Styled as a valid result, not an error.

There are no reminders, calendar export, study-time suggestions or edit controls. A test scans the UI source for them.

## Attempted-set rule

Normal extraction only attempts fields that match a pattern, so a field the document names but never states would vanish from the counts. Two rules add it back as a refusal (code in `src/extract/attempted.ts`, run after extraction):

1. **Labels.** Every exam-type label the document mentions (midterm, final, quiz, the vocabulary the date extractor reads) is checked for a weight and for a due or exam date. If no candidate of that field type is about that label, one `FIELD_ABSENT` refusal is recorded, with a search scope such as `all 4 pages searched for a due or exam date near label midterm exam; no candidate accepted by the extractor`. Labels compare by family ("Midterm 1" and "Midterm 2" are one family), and a bare "exam" or "test" names no item and gets no refusal.
2. **Topics.** If a schedule, calendar, outline or course content heading exists and no topic candidate was produced, one `FIELD_ABSENT` topic refusal is recorded.

A document that never mentions a midterm gets no midterm refusal, and fields with no basis in the document (late policy, office hours) are not attempted. `FIELD_ABSENT` receipts have a null value, quote, page and line range; the first line that mentioned the label is shown only as a diagnostic, not a source. Because they are ordinary refused units, attempted = verified + contradicted + refused still holds. Risk: a field stated in a form the extractor cannot read is reported as absent, which means "not quotable by this tool", not "not in the document".

## Architecture

Modules live in `src/<module>/`. Data flows `ingest -> extract -> verify -> contradiction -> store -> view`, wired together in `src/pipeline.ts`.

- `ingest`: PDF to pages and numbered lines using pdf.js (legacy build). Rejects non-PDF, encrypted and corrupt files. Pages with no text layer are flagged. No OCR.
- `extract`: rule-based candidate generator for three field types (assessment weight, due date, topic). It proposes a value plus a quote. It never sets a status.
- `verify`: the only path to VERIFIED. The quote must appear in the page text as an exact span after NFC, whitespace collapse, curly to straight quotes and hyphen-variant normalisation. Case is kept. Digits and months are never normalised. The proposed value must also occur in the quote at token boundaries (`May 1` is not found in "May 12", `5%` is not found in "15%" or "2.5%"). Otherwise the field is REFUSED with a reason code.
- `contradiction`: compares verified fields with the same label and field type. Dates with a year on both sides, or with no year on both sides, conflict when they differ (year-less dates compare month and day). A year-less date against a year-ful one is a precision difference, not a contradiction. Appends CONTRADICTED entries for both sides. Never picks a winner.
- `store`: append-only log. No update or delete API. Documents are registered with the store, and `append` and `replay` re-check that every VERIFIED or CONTRADICTED quote is an exact span of the registered document at the stated page and lines, and that the value is a token in the quote. An unregistered document, a fabricated quote or a wrong location throws. `replay(json, docs)` needs the source documents. The check relies on the ingested text the caller registers; the store cannot tell whether that text came from a real PDF, so a caller that registers fabricated pages defeats it.
- `view` (`src/view`): builds the four sections from ledger entries and re-checks the counts. It must not import `extract`; a test enforces that.
- `ui` (`src/ui`): React shell, file upload, sample buttons, pdf.js worker setup.

## Metrics

All figures in this section come from commands run in this repository at the current commit. The dataset is two **synthetic** PDFs generated by `scripts/gen-samples.ts` (one with planted contradictions, one clean). The score run date is 2026-12-31 (system clock). These are not real-20 numbers; the real-20 numbers are the v1, v2 and v3 ones above.

`npx vitest run`:

```
 Test Files  24 passed (24)
      Tests  266 passed (266)
```

`npm run score`, total over `benchmark/seeded` (2 documents):

```
PIPELINE attempted fields: 47 = verified 22 + contradicted 24 + refused 1
coverage: 28 of 31 quotable key fields (90.3%)
correct refusals: 0 of 4 key-listed refusals (0.0%; 0 strict reason matches, 0 via FIELD_ABSENT); fields of those the system attempted at all: 0
other refusals (not in key): UNLABELLED_VALUE=1
seeded contradiction recall: 12 of 12 (100.0%)
false contradictions on decoys: 0 of 3 decoys; unplanted contradiction pairs: 0
zero-unquoted gate: PASS (94 quotes checked, 0 not found verbatim)
BASELINE (naive, no quote-back; not the real-20 benchmark)
  coverage: 28 of 31 quotable key fields (90.3%)
  seeded contradiction recall: 0 of 12 (0.0%)
  zero-unquoted gate: PASS (48 quotes checked, 0 not found verbatim)
```

The total of 47 is over both documents in `public/samples`. The live UI analyses one document at a time, so the contradictions sample shows 41 and the clean sample shows 6 (41 + 6 = 47; 16 + 6 = 22 verified).

Per document: the contradictions PDF gives 41 attempted = 16 verified + 24 contradicted + 1 refused (12 contradiction pairs, one ledger entry per side). The clean PDF gives 6 attempted = 6 verified. The sample counts did not change across fixes 1 to 6 (every label in both samples already has a weight and a date, so `FIELD_ABSENT` added nothing). The full output is in `benchmark/results/score-2026-12-31.txt`. `npm run build` and `npx tsc --noEmit` also pass.

## Limits

- **Scanned PDFs are not read.** There is no OCR. A page with no text layer yields nothing.
- **Real-20 numbers are on draft keys.** The only real-20 numbers are v1, v2 and v3 above, on draft answer keys that still need a human spot-check. Nothing beyond v3 is claimed. Everything under Metrics is on synthetic documents.
- **Known defect: Carleton-style final exam.** A line such as "FINAL EXAM 30 percent" is still refused as `UNLABELLED_VALUE` in v3, so that weight is not verified. It was not fixed in this round.
- **Real-20 coverage is partial.** v3 weights are 54 of 78, dates attributed 13 of 30, topics 55 of 255 (weakest), contradictions 2 of 6 in scope, and 2 of 7 contradictions reported were false. Correct refusals are 19 of 48 (all `FIELD_ABSENT`) and 0 of 48 by strict reason match. HKUST had 5 attempted and 0 verified. AMBIGUOUS refusals are 16.
- **The seeded set is synthetic and tuned by construction.** The extractor and detector were built while looking at these documents, so 12 of 12 recall shows the pipeline works on its own test data, not that it generalises. `public/samples` holds copies of `benchmark/seeded`, so the two scored sets are not independent.
- **Baseline gate caveat.** The naive baseline copies whole lines, so it also passes the zero-unquoted gate. The gate only separates systems that paraphrase. The contradiction recall (12 of 12 against 0 of 12) is the real difference here.
- **Extractor limits.** It is rule-based and handles only weights, dates (due and exam) and topics ("Week N", lecture, class, session, unit, module, part and chapter lines (only Week, Lecture, Class and Session lines have a contradiction identity; unit, module, part and chapter lines are proposed and quoted but never contradict, because an outline and a schedule number them separately and may word them differently), and numbered or date-led rows under a schedule heading). It missed 3 of 31 quotable key fields (course title, instructor, late policy), which are outside its scope. **Correct refusals are 0 of 4** on the seeded set: the late, attendance and office-hours items in the key are outside the three extracted types, so they are never attempted and never refused. `FIELD_ABSENT` refusals only cover a weight or date for an exam-type label the document names, or a topic list under a schedule heading, so they do not match those key entries. The only refusal on the samples is `UNLABELLED_VALUE`, on a decoy sentence that is not in the key. `FIELD_ABSENT` means "not quotable by this tool", not "not in the document".
- **Verification limits.** Spans do not cross pages. Words hyphenated across line ends are not repaired. Year-less dates are verified as written. Year-less dates for the same label are compared with each other (`March 3` vs `March 10` is a contradiction), but a year-less date is never compared with a year-ful one.
- **Repeated sentences are refused.** If the same quote occurs more than once on the page searched (or more than once across the document when the page is wrong), the verifier refuses with `AMBIGUOUS_MATCH` rather than choosing a location. This is deliberate: it never guesses a location, at the cost of refusing harmless repeats such as a grading sentence in a summary box. The verifier is given a page but no line, so two identical lines on the same page cannot be told apart and stay refused (null quote, page and line range); this is a known limit and no location is picked. The same label and value restated on different pages or lines with identical words are verified separately and folded into the first receipt as `corroborating_locations`; different wording of the same value is not folded. The receipt detail shows the extra locations as small "Also stated at" text when present.
- **Line grouping is only tested on synthetic layouts.** `groupLines` now uses a font-relative baseline tolerance and inserts spaces at gaps, which fixed the superscript and fused-word cases in the fixtures. Other real PDF layouts may still group wrongly. The failure mode is a refusal or lower coverage, not a false verification, because the verifier checks against the same constructed text. Only the real-20 benchmark will show how often this happens.
- **Real-layout extractor limits.** "Midterm I" is matched case-insensitively, so a sentence such as "Midterm I will ..." could be read as Midterm 1. A word number after a label ("exam one day") could be read as a label number. A day-first date directly after a label word ("Exam 1 April", "Quiz 2 March") is refused as `AMBIGUOUS` because the number may belong to the label; "Quiz 1 March 3" is read as March 3 (this skip applies only after a label word, so "due 1 March 5 pm" is still March 1). A bare "final" counts as a label only as "final exam/test", at the start of a sentence, or ending a clause, and a label followed by words such as review, session, room or meeting ("Exam review session") is not a label, so some real dates in those phrasings produce no candidate. "The final is on May 7.", "The final will be held May 7." and "Final exam period: May 7." are read; "The final exam week is May 7." and "The exam day is May 7." still produce no candidate. The label scan stops at sentence-ending punctuation, so a label in the previous sentence is not attached. Rules like these cannot be complete: an assessment name outside the fixed vocabulary is never proposed. Column-layout percent lists (two or more percent lines in a row), the label lines beside them, date columns beside a table block, and a block of bare week markers followed by a block of topic lines are refused as `AMBIGUOUS`, never paired by position, so a document laid out that way gets refusals instead of verified weights. A label line followed by two date-only lines gives the first date `AMBIGUOUS` and the second is dropped with it. A label, a lone colon line and a percent line are read as one contiguous quote; a blank or unrelated line between a label and its percent still leaves the percent `UNLABELLED_VALUE`. Date labels stay exam-type only (midterm, final, quiz, exam, test), so Assignment, Homework, Project and Lab rows get no date candidate, and year-less numeric dates such as `10/2` are never read as dates. A one-line `Week 7 Least Squares Fitting` row without a colon is proposed but has no contradiction identity, so it never contradicts. A table header row is not a label. A sentence with several percents is split by clause; two percents in one clause, or a percent with no label, are refused as `AMBIGUOUS`. Grade scales, letter grades, totals and ranges ("Total 100%", "A 90%", "90-100%") are not attempted at all, so they appear in neither the verified nor the refused counts; a real weight under a nearby "grading scale" word can be dropped the same way. A no-colon line such as "Midterm 40%" verifies when the label names an assessment, but "Midterm: 30%" with a colon still needs a grading heading, and a bare "30 percent" is refused as `UNLABELLED_VALUE`. Topic rows that name an exam, quiz, holiday or assignment are not topics. A bare "final" mention excludes "final grade", "final project", "final paper", "final report" and "final presentation". Numeric dates that cannot be told apart as dd/mm or mm/dd get no month and are never used for contradictions. An unlabelled date (such as a header or footer date) produces no candidate.
- **Label aliases.** The alias table is fixed in source (`src/contradiction/aliases.ts`) and never learned from a document. Midterm I, 1, One, #1, Exam 1 spelled "Midterm Exam 1", and "first midterm" are one item (likewise 2 to 4). "Exam 1", "Test 1" and "Quiz 1" keep their own keys: "Exam 1" being the same as "Midterm 1" is unproven, and merging them could report a false contradiction. A bare "midterm" and "Midterm 1" are different items, so they never contradict. A plural such as "midterms 40%" is not aliased to "midterm", because it may be a combined weight. `FIELD_ABSENT` correct refusals are reported separately from strict reason matches in the score output. An assessment name must be a whole word ("Labor Day 10%" is not a weight), and a scale word such as "minimum" only drops the percent in its own clause, while one before the first percent ("Grading scale: ...") drops the sentence. A parenthetical cross-reference such as "(see grading scale below)" is ignored when deciding whether a percent is a scale figure, so the weight beside it is kept; a bare "label N% (remark)" line with no colon or weight verb is still not read, and a scale word elsewhere in the clause still drops the percent. A date whose contiguous quote would also hold another label's percent is refused as `AMBIGUOUS`. Two weights with the same label and different numbers are not reported as a contradiction when either verified quote carries a component or total marker (total, subtotal, combined, overall, each, per, out of, includes, part of, and similar). Both receipts stay verified and no winner is picked. A marker word in an unrelated clause can hide a real contradiction (a miss, never a false report); "of the final grade" is deliberately not a marker. A bare subtotal with no marker word still contradicts. Only weights are guarded.
- **Verifier refusal scope text.** Verifier refusals keep the verifier's own search scope wording, such as "page 2, then all pages". It describes where the verifier searched, not a source location.
- **Browser testing is minimal.** The deployed page has been confirmed in a browser to load the upload screen. Processing a PDF (upload or the sample buttons, which rely on the pdf.js worker in the built app) has not been confirmed in a browser, including after the real-PDF fix. The same pipeline is covered by the Node tests.
- **Deployment.** The source is at [AOE-DAV3/syllabus-receipt](https://github.com/AOE-DAV3/syllabus-receipt). The live demo at [https://aoe-dav3.github.io/syllabus-receipt/](https://aoe-dav3.github.io/syllabus-receipt/) is deployed by `.github/workflows/deploy.yml` on push to `main`. The workflow builds and publishes without running the tests first. The Vite base path is `/syllabus-receipt/`.

## AI-use disclosure

This project was built with Kiro AI agents, via Muse. The code, tests, seeded documents and this README were produced by those agents under human direction. Treat all of it as AI-generated and review accordingly.

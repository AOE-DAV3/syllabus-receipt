import type { IngestedDoc } from '../ingest/ingest';
import type { ReasonCode } from '../store/receipt';
import type { Proposal } from '../verify/verify';
import { ASSESSMENT_NAME, assessmentMentions, isGradeScaleLabel, isScalePercentText } from '../contradiction/aliases';
import { findDates } from './dates';
import { absentCandidates } from './attempted';

/**
 * Rule-based candidate generator for three field types only: assessment_weight, due_date, topic.
 *
 * The extractor never produces a status. It returns either a Proposal (a value plus the exact
 * sentence it came from, which the verifier must find in the source) or an Abstention (a field it
 * found but will not propose, with a reason code). Every candidate is one attempted field.
 *
 * Attempted-field set: every sentence that matches a weight, due-date or topic pattern, where
 *  - weight: "<label> is worth|counts for|makes up N%", or "<label>: N%" under a grading heading;
 *  - due_date: "<label> is due [on|by] <Month> <day>[, <year>]";
 *  - topic: "Week N [topic]: <text>".
 * Anything that matches none of these is not attempted (for example course title, instructor and
 * policy text are outside this extractor's scope).
 *
 * Widened forms (real-layout syllabi), read over the ingested lines only, quote always an exact contiguous
 * span of one or more lines and the verifier is unchanged:
 *  - weight: "<label> N%" on one line, "<label>: (N%)", and a label line followed by a line holding only "N%";
 *  - due_date: month-first, day-first and numeric dates ("March 3", "3rd March", "03/03/2026"), with or without
 *    "due", when an exam-type label (midterm, final, quiz, exam, test) sits next to the date in the same clause
 *    (a date is never proposed without such a label, so a revision date in a page header is not attempted);
 *  - topic: numbered rows ("1. Crystalline Structures 2") after a heading that names topics and lectures.
 * A label line and percent line pair only when exactly one percent line follows: two or more percent lines in
 * a row (column layout) are refused as AMBIGUOUS rather than paired by position.
 *
 * Column layouts (table cells drawn as separate lines, see the long comment above columnBlockCandidates):
 *  - rows that can be quoted exactly are proposed: "Label N%" on one line, "Label N% <date>" on one line (the weight
 *    quote is the prefix up to the percent), label line + percent line + date line, and date-only lines directly after
 *    one such row. A table header (two or more of assessment|component|item, weight|%|percent|worth|points,
 *    date|due|when, on one line or on adjacent lines) counts as a grading heading and is never a label or a date's label.
 *  - blocks (all labels, then all percents, then all dates, in either order) are NEVER paired by position. Every label,
 *    percent and date in such a block still becomes an attempted field, refused AMBIGUOUS with a scope that says why.
 *  - a line holding two column cells ("Week 1: A   Week 4: B") is not read as one topic: refused AMBIGUOUS.
 *
 * Grade scales and totals are not assessment weights (see isNotWeight): a percent whose label is a letter grade
 * ("A", "B+"), a total/cumulative/overall/scale row, a range ("90-100%") or a threshold ("90% and above", ">= 90%"),
 * or that sits in a line or within two lines of a scale/cutoff/threshold word (unless its own label names an
 * assessment), is NOT attempted at all: it is not an assessment field, so it is neither proposed nor refused.
 * A single letter inside a longer label with an assessment name ("Lab A 10%") stays a weight.
 *
 *  - topic (schedule forms): "Lecture|Lec|Class|Session|Unit|Module|Part|Chapter N: text" anywhere; under a schedule,
 *    outline, calendar or course content heading also "3. Heat Transfer" and date-anchored rows ("Sep 9  Heat Transfer").
 *    Rows about exams, quizzes, deadlines, holidays or breaks are not topics. The value is the text after the anchor.
 *
 * Abstentions: AMBIGUOUS (two or more percentages or dates in one sentence) and
 * UNLABELLED_VALUE (a percentage with no grade context).
 *
 * Fields the document names but never states are added last as FIELD_ABSENT refusals (see attempted.ts).
 */
export interface Abstention { value: string | null; reason: ReasonCode; scope: string }
export interface Candidate {
  id: string;
  field_type: 'assessment_weight' | 'due_date' | 'topic';
  page: number;
  /** Line the candidate starts on. */
  line: number;
  proposal?: Proposal;
  abstain?: Abstention;
}

const PCT_G = /\d+(?:\.\d+)?\s*(?:%|percent)/g;
const PCT_ANY = /\d+(?:\.\d+)?\s*(?:%|percent)/;
const WEIGHT_VERB =
  '(?:(?:is|are)\\s+worth|(?:is|are)\\s+weighted(?:\\s+at)?|(?:count|counts|account|accounts)\\s+for|(?:make|makes)\\s+up|(?:is|are))';
const WEIGHT_SENTENCE = new RegExp(`^(.+?)\\s+${WEIGHT_VERB}\\s+(\\d+(?:\\.\\d+)?\\s*(?:%|percent))`, 'i');
const WEIGHT_TABLE = /^(.+?)\s*[:\-]\s*\(?(\d+(?:\.\d+)?\s*(?:%|percent))/i;
const DUE = /^(.+?)\s+(?:(?:is|are|will be)\s+)?due\b/i;
const TOPIC = /^(?:Week|Wk\.?)\s+\d+\s*(?:topics?)?\s*[:\-]\s*(.+?)\s*[.]?$/i;
/** A topic anchor such as "Week 4:" or "Lecture 2 -". Two on one line mean two table columns were joined. */
const TOPIC_MARKER_G = /\b(?:Week|Wk\.?|Lecture|Lec|Class|Session|Unit|Module|Chapter)\.?\s+\d{1,2}\s*[:\u2010-\u2015-]/gi;
const GRADE_CONTEXT = /grade|mark|total|weight/i;
const GRADING_HEADING = /grad(?:e|ing)|assessment|weight|evaluation/i;
const NOT_AN_ASSESSMENT = /\b(?:passing|minimum|late|penalty|scale|cutoff|threshold|curve|attendance policy)\b/i;
/** Scale words on the percent's own line. They exclude it even when the label names an assessment. */
const LINE_SCALE = /\b(?:scale|cut-?offs?|thresholds?|minimum|at\s+least|or\s+(?:above|higher|better)|and\s+above|below|range)\b/i;
/** Scale words within two lines. They exclude a percent only when its own label names no assessment. */
const NEAR_SCALE = /\b(?:scale|cut-?offs?|thresholds?|letter\s+grades?)\b/i;

/**
 * Whether a percent is a grade-scale, total or threshold figure instead of an assessment weight.
 * `label` is the text naming the percent, `line` its own text, `near` the page text within two lines of it.
 */
function isNotWeight(label: string, line: string, near: string): boolean {
  if (isScalePercentText(line) || isGradeScaleLabel(label) || LINE_SCALE.test(line)) return true;
  return NEAR_SCALE.test(near) && !ASSESSMENT_NAME.test(label);
}
/** A parenthetical cross-reference such as "(see grading scale below)" points elsewhere and says nothing about this percent. Only "see", "refer to" and "per" openers are removed. */
const stripXref = (s: string): string => s.replace(/\(\s*(?:see|refer\s+to|per)\b[^)]*\)/gi, '');
const HEADING_PREFIX = /^[A-Za-z][A-Za-z ]{0,19}:\s+/;
const MAX_LABEL_WORDS = 6;

function sentences(line: string): string[] {
  return line.split(/(?<=[.!?])\s+(?=[A-Z])/).map((s) => s.trim()).filter((s) => s !== '');
}

const words = (s: string): number => s.trim().split(/\s+/).length;

interface Ctx { page: number; line: number; k: number; gradingHeadingSeen: boolean; near: string }

function fromSentence(sent: string, ctx: Ctx): Candidate[] {
  const id = `${ctx.page}:${ctx.line}:${ctx.k}`;
  const base = { id, page: ctx.page, line: ctx.line };

  const t = TOPIC.exec(sent);
  if (t && t[1].trim() !== '' && (sent.match(TOPIC_MARKER_G) ?? []).length > 1) {
    return [{ ...base, field_type: 'topic', abstain: { value: t[1].trim(), reason: 'AMBIGUOUS', scope: 'two topic markers on one line, probably two table columns; the topic text cannot be separated exactly' } }];
  }
  if (t && t[1].trim() !== '') {
    return [{ ...base, field_type: 'topic', proposal: { field_type: 'topic', value: t[1].trim(), quote_text: sent, page: ctx.page } }];
  }

  const body = sent.replace(HEADING_PREFIX, '');
  const dates = findDates(body).map((d) => d.text);
  if (dates.length > 0 && /\bdue\b/i.test(body)) {
    const m = DUE.exec(body);
    if (m && words(m[1]) <= MAX_LABEL_WORDS) {
      if (dates.length > 1) {
        return [{ ...base, field_type: 'due_date', abstain: { value: dates.join(' | '), reason: 'AMBIGUOUS', scope: `${dates.length} dates in one sentence` } }];
      }
      return [{ ...base, field_type: 'due_date', proposal: { field_type: 'due_date', value: dates[0] as string, quote_text: body, page: ctx.page } }];
    }
  }

  const pcts = body.match(PCT_G) ?? [];
  if (pcts.length > 1) return splitPercents(body, sent, ctx);
  if (pcts.length > 0) {
    const sm = WEIGHT_SENTENCE.exec(body);
    const tableForm = !sm;
    // Table form is read from the whole sentence, because its "Label:" is not a heading prefix.
    const m = sm ?? WEIGHT_TABLE.exec(sent);
    const quote = sm ? body : sent;
    if (m && words(m[1]) <= MAX_LABEL_WORDS && !NOT_AN_ASSESSMENT.test(m[1]) && !isNotWeight(m[1], stripXref(sent), ctx.near)) {
      const hasContext = tableForm ? ctx.gradingHeadingSeen : GRADE_CONTEXT.test(body);
      if (!hasContext) {
        return [{ ...base, field_type: 'assessment_weight', abstain: { value: m[2], reason: 'UNLABELLED_VALUE', scope: `no grade context for the value` } }];
      }
      return [{ ...base, field_type: 'assessment_weight', proposal: { field_type: 'assessment_weight', value: m[2], quote_text: quote, page: ctx.page } }];
    }
  }
  return [];
}

/**
 * Multi-percent sentences ("quizzes 10%, midterms 40%, final 30%"). The sentence is cut into clauses at commas,
 * semicolons and "and|while|but|plus". A clause with exactly one percent is one candidate. Its label is the nearest
 * assessment vocabulary to the left of the percent in the same clause ("midterms 40%", "FINAL EXAM 30 percent",
 * "final is worth 30%"), or, when nothing precedes the percent in its clause, to the right ("40% midterms").
 * The quote is the minimal contiguous span from the label through its percent (a verbatim substring of the sentence),
 * extended to include a basis phrase of the same clause ("best 4 of 5 quizzes 15%", "quizzes 15% (lowest dropped)").
 * Abstentions are per percent, never per sentence: AMBIGUOUS when the clause holds two percents without a separator,
 * when no clause-local assessment label exists, or when a short assessment word stands alone in the clause before
 * ("Reading and Writing 10%": the label may continue before the "and"). Grade-scale percents (isNotWeight, tested
 * against the whole sentence and the quote) are dropped without an attempt, as for single percents. Sentences with no
 * labelled percent and no grade context are not attempted at all.
 */
const CLAUSE_SPLIT = /,\s+|;\s*|\s+(?:and|while|but|plus)\s+/gi;
const LABEL_STOP = new Set(['is', 'are', 'was', 'were', 'be', 'will', 'worth', 'weighted', 'at', 'for', 'of', 'the', 'a', 'an', 'on', 'in', 'to', 'by', 'with', 'as', 'up', 'each', 'or', 'from', 'consists', 'consist', 'counts', 'count', 'makes', 'make', 'accounts', 'account', 'comprises', 'comprise', 'totals', 'total']);
const MAX_SPLIT_LABEL_WORDS = 4;
const BASIS_LEFT_G = /best\s+\d+\s+of\s+\d+|\(?lowest[^,;.()]*?(?:dropped|excluded)\)?/gi;
const BASIS_RIGHT = /^(\s*\(?\s*(?:best\s+\d+\s+of\s+\d+|lowest[^,;.()]*?(?:dropped|excluded)|drop(?:s|ped|ping)?\s+[^,;.()]+|averag(?:e|ed)\s+(?:of|over)\s+[^,;.()]+))(\s*\))?/i;
const TRAILING_VERB = new RegExp(`\\s+${WEIGHT_VERB}$`, 'i');
const bareWord = (w: string): string => w.toLowerCase().replace(/^[("']+|[)"',.:;]+$/g, '');

interface Tok { text: string; start: number; end: number }
const tokens = (s: string, from: number): Tok[] => [...s.matchAll(/\S+/g)].map((m) => ({ text: m[0], start: from + (m.index as number), end: from + (m.index as number) + m[0].length }));

/** A scale word before the first percent of a sentence ("Grading scale: ...") makes the whole sentence a scale. One after it ("... minimum of 40%") only affects its own clause. */
const SCALE_LEAD = /\b(?:scale|cut-?offs?|thresholds?)\b/i;

function splitPercents(body: string, sent: string, ctx: Ctx): Candidate[] {
  const id = `${ctx.page}:${ctx.line}:${ctx.k}`;
  const mk = (p: number): { id: string; page: number; line: number } => ({ id: `${id}.${p}`, page: ctx.page, line: ctx.line });
  const pctMatches = [...body.matchAll(PCT_G)].map((m) => ({ text: m[0], start: m.index as number, end: (m.index as number) + m[0].length }));
  // Clause ranges.
  const clauses: { s: number; e: number }[] = [];
  let at = 0;
  for (const d of body.matchAll(CLAUSE_SPLIT)) {
    clauses.push({ s: at, e: d.index as number });
    at = (d.index as number) + d[0].length;
  }
  clauses.push({ s: at, e: body.length });

  type Draft = { p: number; value: string; quote?: string; abstain?: string; labelled: boolean };
  const drafts: Draft[] = [];
  let p = 0;
  clauses.forEach((cl, ci) => {
    const inside = pctMatches.filter((m) => m.start >= cl.s && m.end <= cl.e);
    if (inside.length === 0) return;
    if (inside.length > 1) {
      // Ranges and thresholds ("90% - 100%") are scale figures, not weights, whatever precedes them.
      if (isNotWeight(body.slice(cl.s, inside[0].start), body.slice(cl.s, cl.e), ctx.near)) return;
      for (const m of inside) drafts.push({ p: p++, value: m.text, abstain: `${inside.length} percentages in one clause with no separator between them`, labelled: false });
      return;
    }
    const m = inside[0];
    const idx = p++;
    const leftRaw = body.slice(cl.s, m.start);
    // Text before the percent without a trailing separator, "(" or weight verb ("is worth").
    let left = leftRaw.replace(/[\s:(\-\u2010-\u2015]+$/, '');
    const hadParen = /\(\s*$/.test(leftRaw);
    left = left.replace(TRAILING_VERB, '').replace(/[\s:\-\u2010-\u2015]+$/, '');
    const leftBase = cl.s + (leftRaw.length - leftRaw.trimStart().length);
    const spans = [...left.matchAll(BASIS_LEFT_G)].map((b) => ({ s: cl.s + (b.index as number), e: cl.s + (b.index as number) + b[0].length }));
    const inBasis = (t: Tok): boolean => spans.some((x) => t.start >= x.s && t.end <= x.e);
    const toks = tokens(left.slice(leftBase - cl.s), leftBase);
    let from = toks.length;
    let used = 0;
    for (let i = toks.length - 1; i >= 0; i--) {
      const t = toks[i];
      if (inBasis(t)) { from = i; continue; }
      if (LABEL_STOP.has(bareWord(t.text)) || /:$/.test(t.text) || used >= MAX_SPLIT_LABEL_WORDS) break;
      from = i;
      used++;
    }
    const labelToks = toks.slice(from).filter((t) => !inBasis(t));
    const labelText = labelToks.map((t) => t.text).join(' ');
    let quote: string | undefined;
    let labelForScale = left;
    let labelled = false;
    let abstain: string | undefined;
    const end = m.end + (hadParen && body[m.end] === ')' ? 1 : 0);
    if (ASSESSMENT_NAME.test(labelText)) {
      const qs = toks[from].start;
      let qe = end;
      const bm = BASIS_RIGHT.exec(body.slice(end, cl.e));
      if (bm) qe = end + bm[1].length + (bm[2] ? bm[2].length : 0);
      quote = body.slice(qs, qe);
      labelForScale = labelText;
      labelled = true;
    } else {
      const right = body.slice(m.end, cl.e);
      const rt = tokens(right, m.end);
      let n = 0;
      for (const t of rt) {
        if (LABEL_STOP.has(bareWord(t.text)) || n >= MAX_SPLIT_LABEL_WORDS) break;
        n++;
      }
      const rl = rt.slice(0, n);
      const rlJoined = rl.map((t) => t.text).join(' ');
      const rlText = rlJoined.replace(/[.,;:!?)]+$/, '');
      // Percent first ("40% midterms"): the clause before the percent is lead-in prose without assessment vocabulary.
      if (n > 0 && ASSESSMENT_NAME.test(rlText) && !isNotWeight(left, body.slice(cl.s, cl.e), ctx.near)) {
        quote = body.slice(m.start, rl[n - 1].end - (rlJoined.length - rlText.length));
        labelForScale = rlText;
        labelled = true;
      }
    }
    if (quote === undefined) abstain = left === '' ? 'no assessment label in the clause of this percentage' : 'no clear assessment label next to this percentage';
    // An assessment word standing alone in the clause before may be the start of this label ("Reading and Writing 10%").
    const prev = ci > 0 ? body.slice(clauses[ci - 1].s, clauses[ci - 1].e) : '';
    if (quote !== undefined && prev !== '' && !PCT_ANY.test(prev) && words(prev) <= 3 && ASSESSMENT_NAME.test(prev) && !/\d/.test(prev)) {
      quote = undefined;
      abstain = 'a label word before the separator may belong to this percentage';
    }
    const qtext = quote ?? m.text;
    if (NOT_AN_ASSESSMENT.test(labelForScale) || isNotWeight(labelForScale, stripXref(body.slice(cl.s, cl.e)), ctx.near) || SCALE_LEAD.test(sent.slice(0, Math.max(0, sent.indexOf(body)) + pctMatches[0].start)) || isNotWeight(labelForScale, qtext, ctx.near)) return;
    drafts.push({ p: idx, value: m.text, quote, abstain, labelled });
  });
  const graded = drafts.some((d) => d.quote !== undefined) || ctx.gradingHeadingSeen || GRADE_CONTEXT.test(body);
  if (!graded) return [];
  return drafts.map((d) =>
    d.quote !== undefined
      ? { ...mk(d.p), field_type: 'assessment_weight' as const, proposal: { field_type: 'assessment_weight' as const, value: d.value, quote_text: d.quote, page: ctx.page } }
      : { ...mk(d.p), field_type: 'assessment_weight' as const, abstain: { value: d.value, reason: 'AMBIGUOUS' as const, scope: d.abstain ?? 'no clear label' } },
  );
}

function fromText(text: string, ctx: Omit<Ctx, 'k'>): Candidate[] {
  const out: Candidate[] = [];
  sentences(text).forEach((s, k) => {
    out.push(...fromSentence(s, { ...ctx, k }));
  });
  return out;
}

const PCT_ONLY = /^\(?(\d+(?:\.\d+)?\s*(?:%|percent))\)?$/i;
const PCT_TRAILING = /^(.+?)\s+\(?(\d+(?:\.\d+)?\s*(?:%|percent))\)?$/i;
/** "Label N% <rest>": the weight sits mid-line and a date cell follows. The weight quote is the prefix up to the percent. */
const PCT_ROW_DATE = /^(.+?)\s+(\(?(\d+(?:\.\d+)?\s*(?:%|percent))\)?)(\s+\S.*)$/i;
const nearText = (lines: { text: string }[], i: number): string => lines.slice(Math.max(0, i - 2), i + 3).map((x) => x.text).join(' ');
const TOPIC_HEADING = /\btopics?\b.*\b(?:lectures?|hours?|weeks?|sessions?)\b/i;
const TOPIC_ROW = /^(\d{1,2})\.\s+([A-Za-z].*?)\s+(\d{1,2})$/;
/** Headings that open a schedule, outline or topic list. Short lines only, so a sentence mentioning a schedule is not one. */
const SCHEDULE_HEADING = /\b(?:schedule|calendar|outline|course\s+content|weekly\s+plan|lecture\s+topics?|course\s+plan|tentative)\b/i;
/** Short headings of other sections: a schedule list ends there. */
const OTHER_HEADING = /\b(?:polic(?:y|ies)|attendance|integrity|accommodations?|textbooks?|contact|office\s+hours|grad(?:e|ing)|assessment|evaluation|weights?)\b/i;
const NUMBERED_TOPIC = /^(\d{1,2})\.\s+([A-Za-z][^%]*)$/;
const LECTURE_TOPIC = /^(?:Lecture|Lec|Class|Session|Unit|Module|Part|Chapter)\.?\s+(\d{1,2})\s*[:.\u2010-\u2015-]\s*([A-Za-z][^%]*)$/i;
const WEEKDAY = '(?:Mon|Tue|Tues|Wed|Thu|Thur|Thurs|Fri|Sat|Sun)(?:day|sday|nesday|rsday|urday)?';
const NUMERIC_DAY = /^\d{1,2}\/\d{1,2}(?:\/\d{2,4})?(?![\d/])/;
const LEADING_WEEKDAY = new RegExp(`^${WEEKDAY}\\.?,?\\s+`, 'i');
/** Rows about assessments, deadlines or days off. They are never topics (assessments have their own fields). */
const NON_TOPIC =
  /\b(?:mid-?terms?|exams?|quiz(?:zes)?|tests?|finals?|due|deadlines?|holidays?|no\s+(?:class(?:es)?|lectures?)|(?:class(?:es)?|lectures?)\s+(?:cancel+ed|suspended)|cancel+ed|breaks?|recess|vacation|reading\s+week|homework|assignments?|labs?|projects?|presentations?|submi(?:t|ssion)s?|review\s+session)\b/i;
const MAX_TOPIC_WORDS = 12;
const MAX_LOOKBACK_LINES = 3;
const WEEKDAY_WORD = '(?:Mon|Tue|Tues|Wed|Thu|Thur|Thurs|Fri|Sat|Sun)(?:day|sday|nesday|rsday|urday)?';
const MAX_LOOKAHEAD_LINES = 2;

const signature = (t: string): string => t.replace(/\d+/g, '#');

/** Line numbers that are page furniture: the first or last line, repeated (digits ignored) on two or more pages. */
function furnitureLines(doc: IngestedDoc): Map<number, Set<number>> {
  const seen = new Map<string, Set<number>>();
  for (const pg of doc.pages) {
    if (pg.text_empty) continue;
    for (const l of [pg.lines[0], pg.lines[pg.lines.length - 1]]) {
      const sig = signature(l.text);
      if (!seen.has(sig)) seen.set(sig, new Set());
      seen.get(sig)!.add(pg.page);
    }
  }
  const out = new Map<number, Set<number>>();
  for (const pg of doc.pages) {
    const set = new Set<number>();
    if (!pg.text_empty) {
      for (const l of [pg.lines[0], pg.lines[pg.lines.length - 1]]) if ((seen.get(signature(l.text))?.size ?? 0) >= 2) set.add(l.n);
    }
    out.set(pg.page, set);
  }
  return out;
}

/** Words that can appear in a table header cell, with the column kind they name (null: neutral filler). */
const HEADER_WORD: Record<string, 'label' | 'weight' | 'date' | null> = {
  assessment: 'label', assessments: 'label', component: 'label', components: 'label', item: 'label', items: 'label',
  weight: 'weight', weights: 'weight', '%': 'weight', percent: 'weight', percentage: 'weight', worth: 'weight', points: 'weight',
  date: 'date', dates: 'date', due: 'date', when: 'date',
  name: null, type: null, of: null, grade: null, '(%)': 'weight',
};
/** Column kinds named by a header-cell text, or null when the text holds any word that is not a header word (or a digit). */
function headerKinds(t: string): Set<string> | null {
  const ws = t.trim().toLowerCase().split(/\s+/).filter((w) => w !== '');
  if (ws.length === 0 || ws.length > 5) return null;
  const kinds = new Set<string>();
  for (const w of ws) {
    if (!(w in HEADER_WORD)) return null;
    const k = HEADER_WORD[w];
    if (k) kinds.add(k);
  }
  return kinds.size > 0 ? kinds : null;
}
/** A header cell: one header word group such as "Weight" or "Due date". */
const isHeaderCell = (t: string): boolean => headerKinds(t) !== null;

/** Line numbers that are table header lines: one line naming two or more column kinds, or adjacent cell lines that do. */
function headerLines(lines: { n: number; text: string }[]): Set<number> {
  const out = new Set<number>();
  for (let i = 0; i < lines.length; i++) {
    const k = headerKinds(lines[i].text);
    if (!k) continue;
    if (k.size >= 2) { out.add(lines[i].n); continue; }
    // A run of consecutive header cells naming two or more kinds.
    let a = i;
    let b = i;
    while (a > 0 && headerKinds(lines[a - 1].text)) a--;
    while (b + 1 < lines.length && headerKinds(lines[b + 1].text)) b++;
    const kinds = new Set<string>();
    for (let j = a; j <= b; j++) headerKinds(lines[j].text)!.forEach((x) => kinds.add(x));
    if (kinds.size >= 2) out.add(lines[i].n);
  }
  return out;
}

/**
 * A short line that names an assessment and only adds a weight word ("FINAL EXAM GRADE", "Final Exam Weight:") is a
 * label, not a section heading: once "grade", "grading" and "weight" are removed no heading word is left and an
 * assessment name remains. "Grading and Assessment of Exams" keeps a heading word and stays a heading.
 */
const WEIGHT_WORD_G = /\b(?:grade|grades|weights?|weighting)\b/gi;
const isWeightedLabel = (t: string): boolean => {
  const rest = t.replace(WEIGHT_WORD_G, ' ');
  return ASSESSMENT_NAME.test(rest) && !GRADING_HEADING.test(rest);
};
const labelLike = (t: string): boolean =>
  /\p{L}/u.test(t) && !/%/.test(t) && words(t) <= MAX_LABEL_WORDS && !/[.;!?]$/.test(t.trim()) && !(GRADING_HEADING.test(t) && !/\d/.test(t) && !isWeightedLabel(t)) && !isHeaderCell(t);

/** True when a line is a label that names an assessment: an exam-type word or an assessment name. */
const isAssessLabel = (t: string): boolean => ASSESSMENT_NAME.test(t) || assessmentMentions(t).length > 0;

const isShortHeading = (t: string): boolean => t !== '' && words(t) <= 6 && !/[.!?;]$/.test(t) && !/\d/.test(t);

const plainText = (t: string): boolean => !/[.!?;]$/.test(t) && words(t) <= MAX_TOPIC_WORDS && !NON_TOPIC.test(t) && !ASSESSMENT_NAME.test(t) && !/\d\s*(?:%|percent)/.test(t);

/** Text after a leading date (optionally with a weekday) on a schedule row, or null when the line is not date-anchored. */
function dateRowTopic(text: string): string | null {
  const body = text.replace(LEADING_WEEKDAY, '');
  let end = 0;
  const first = findDates(body)[0];
  if (first && first.start === 0 && !first.labelNumberClash) end = first.end;
  else {
    const n = NUMERIC_DAY.exec(body);
    if (n) end = n[0].length;
  }
  if (end === 0) return null;
  const rest = body.slice(end).replace(/^[\s:,\u2010-\u2015-]+/, '');
  // A second date (a range, or a deadline in the row) makes the row unreadable as one topic: never guess.
  if (!/^[A-Za-z]/.test(rest) || rest.length < 3 || findDates(rest).length > 0 || NUMERIC_DAY.test(rest) || /\s\d{1,2}\/\d{1,2}\b/.test(rest)) return null;
  return plainText(rest) ? rest.trim() : null;
}

/** Topic value for a row in a schedule-style form, or null. `sched` says a schedule heading is in force. */
function scheduleTopic(text: string, sched: boolean): string | null {
  const lec = LECTURE_TOPIC.exec(text);
  if (lec) {
    const v = lec[2].trim().replace(/\.$/, '');
    return plainText(v) ? v : null;
  }
  if (!sched) return null;
  const num = NUMBERED_TOPIC.exec(text);
  if (num) return plainText(num[2].trim()) ? num[2].trim() : null;
  return dateRowTopic(text);
}

/**
 * Column blocks. When a table is written as a block of label lines, a block of percent lines and a block of date lines
 * (in any order), the value that belongs to label k is the k-th line of the other block. That is a position pairing,
 * and it cannot be verified conservatively:
 *  - the quote must be an exact contiguous span of the page lines, so the quote for label k and its percent k would be
 *    everything from label k through percent k, which also carries every other label after label k and every percent
 *    before percent k. Such a quote does not say which percent belongs to which label, so the receipt would show text
 *    that proves nothing about the pairing, and the contradiction parser would read a quote with several labels;
 *  - the pairing itself is a guess about how the producer ordered its text (the cell order is not in the text).
 * So block pairing is never verified, not even when the counts match. Instead every label, percent and date in the
 * block becomes an attempted field refused AMBIGUOUS, with a scope stating the counts and that the column pairing
 * was not contiguous. What can be quoted exactly (rows on one line, label/percent/date on adjacent lines) is proposed.
 * The labels in a block are the assessment-label lines directly before (or after) a run of percent-only lines.
 */
function labelBlock(lines: { n: number; text: string }[], covered: Set<number>, from: number, step: 1 | -1): number[] {
  const out: number[] = [];
  for (let j = from; j >= 0 && j < lines.length; j += step) {
    const t = lines[j].text.trim();
    if (covered.has(lines[j].n) || !labelLike(t) || findDates(t).length > 0 || NOT_AN_ASSESSMENT.test(t)) break;
    out.push(j);
  }
  return out.filter((j) => isAssessLabel(lines[j].text)).sort((a, b) => a - b);
}

/**
 * Schedule tables extracted as columns: a bare marker line ("Week 3") with the topic text on other lines.
 *  - one marker followed by one topic line, and then a marker or the end of the topic text: the two adjacent lines are an
 *    exact contiguous quote, so the pair is proposed (the quote itself shows marker and topic together);
 *  - a block of markers and a block of topic lines (week column, then topic column): the topic for marker k would be the
 *    k-th line of the other block, a position pairing that no contiguous quote can show. Every marker and every topic
 *    line is attempted and refused AMBIGUOUS with the counts, even when the counts match and the order looks preserved.
 */
const MARKER_ONLY = /^(?:Week|Wk\.?|Lecture|Lec|Class|Session)\.?\s+\d{1,2}$/i;
const MARKER_ROW = /^(?:Week|Wk\.?|Lecture|Lec|Class|Session)\.?\s+\d{1,2}\s+([A-Za-z].*)$/i;
/** Any line that opens with a numbered schedule marker is its own row, never the topic cell of the line before. */
const ANY_MARKER_START = /^(?:Week|Wk\.?|Lecture|Lec|Class|Session|Unit|Module|Part|Chapter)\.?\s+\d/i;
function topicCell(t: string): boolean {
  if (t === '' || ANY_MARKER_START.test(t) || MARKER_ONLY.test(t) || MARKER_ROW.test(t) || !/^[A-Za-z]/.test(t) || !plainText(t) || findDates(t).length > 0) return false;
  return !(isShortHeading(t) && (SCHEDULE_HEADING.test(t) || OTHER_HEADING.test(t)));
}
function markerBlock(lines: { n: number; text: string }[], covered: Set<number>, i: number): { markers: number[]; topics: number[] } {
  const markers: number[] = [];
  let j = i;
  while (j < lines.length && !covered.has(lines[j].n) && MARKER_ONLY.test(lines[j].text.trim())) markers.push(j++);
  const topics: number[] = [];
  while (j < lines.length && !covered.has(lines[j].n) && topicCell(lines[j].text.trim())) topics.push(j++);
  return { markers, topics };
}

/** Weights and topics in the forms the sentence reader does not handle. Only lines without a candidate are read. */
function widenLines(page: IngestedDoc['pages'][number], covered: Set<number>, headingAt: boolean[], schedulePrior: boolean): Candidate[] {
  const out: Candidate[] = [];
  const { lines } = page;
  let scheduleSeen = false;
  let sched = schedulePrior;
  const blockSeen = new Set<number>();
  const skip = new Set<number>();
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const text = l.text.trim();
    const base = { page: page.page, line: l.n };
    if (skip.has(i)) continue;
    if (TOPIC_HEADING.test(text)) scheduleSeen = true;
    if (isShortHeading(text)) {
      if (SCHEDULE_HEADING.test(text)) sched = true;
      else if (OTHER_HEADING.test(text)) sched = false;
    }
    if (TOPIC_HEADING.test(text)) sched = true;
    if (covered.has(l.n)) continue;
    if (sched && MARKER_ONLY.test(text)) {
      const { markers, topics } = markerBlock(lines, covered, i);
      markers.concat(topics).forEach((j) => skip.add(j));
      if (markers.length === 1 && topics.length === 1) {
        const topicLine = lines[topics[0]];
        const quote = `${text} ${topicLine.text.trim()}`;
        out.push({ id: `${page.page}:${l.n}:t`, ...base, field_type: 'topic', proposal: { field_type: 'topic', value: topicLine.text.trim(), quote_text: quote, page: page.page } });
      } else if (markers.length > 1 || topics.length > 0) {
        // A lone marker with no topic text beside it is not a table block: nothing to attempt.
        const counts = topics.length === 0 ? `${markers.length} markers with no topic text beside them` : markers.length === topics.length ? `${markers.length} markers and ${topics.length} topic lines in separate blocks, order preserved` : `${markers.length} markers but ${topics.length} topic lines`;
        const scope = `schedule table in column layout, ${counts}; topics cannot be paired with markers by position, the span would carry other rows; column pairing was not contiguous`;
        for (const j of markers) out.push({ id: `${page.page}:${lines[j].n}:t`, page: page.page, line: lines[j].n, field_type: 'topic', abstain: { value: lines[j].text.trim(), reason: 'AMBIGUOUS', scope } });
        for (const j of topics) out.push({ id: `${page.page}:${lines[j].n}:t`, page: page.page, line: lines[j].n, field_type: 'topic', abstain: { value: lines[j].text.trim(), reason: 'AMBIGUOUS', scope } });
      }
      continue;
    }
    if (sched) {
      const mr = MARKER_ROW.exec(text);
      if (mr && plainText(mr[1].trim()) && findDates(mr[1]).length === 0) {
        out.push({ id: `${page.page}:${l.n}:t`, ...base, field_type: 'topic', proposal: { field_type: 'topic', value: mr[1].trim(), quote_text: text, page: page.page } });
        continue;
      }
    }
    // A clear assessment label in the quote is itself grade context ("FINAL EXAM 30 percent" with no heading).
    const weight = (value: string, quote: string, first: number, id: string, label: string): Candidate =>
      headingAt[i] || ASSESSMENT_NAME.test(label)
        ? { id, ...base, line: first, field_type: 'assessment_weight', proposal: { field_type: 'assessment_weight', value, quote_text: quote, page: page.page } }
        : { id, ...base, line: first, field_type: 'assessment_weight', abstain: { value, reason: 'UNLABELLED_VALUE', scope: `no grade context for the value` } };

    const only = PCT_ONLY.exec(text);
    if (only) {
      let run = 1;
      for (let j = i - 1; j >= 0 && PCT_ONLY.test(lines[j].text.trim()); j--) run++;
      for (let j = i + 1; j < lines.length && PCT_ONLY.test(lines[j].text.trim()); j++) run++;
      const prev = lines[i - 1];
      if (run > 1) {
        let first = i;
        while (first > 0 && PCT_ONLY.test(lines[first - 1].text.trim())) first--;
        const last = first + run - 1;
        const labels = [...labelBlock(lines, covered, first - 1, -1), ...labelBlock(lines, covered, last + 1, 1)];
        const counts = labels.length === 0 ? '' : labels.length === run ? `, ${labels.length} labels and ${run} percentages in separate blocks` : `, ${labels.length} labels but ${run} percentages`;
        const scope = `${run} percentages listed in a row, labels cannot be paired by position${counts}; column pairing was not contiguous`;
        out.push({ id: `${page.page}:${l.n}:w`, ...base, field_type: 'assessment_weight', abstain: { value: only[1], reason: 'AMBIGUOUS', scope } });
        if (i === first) {
          for (const j of labels) {
            if (blockSeen.has(lines[j].n)) continue;
            blockSeen.add(lines[j].n);
            out.push({ id: `${page.page}:${lines[j].n}:wl`, page: page.page, line: lines[j].n, field_type: 'assessment_weight', abstain: { value: lines[j].text.trim(), reason: 'AMBIGUOUS', scope: `label in a block of ${labels.length} labels beside ${run} percentages; the weight cannot be paired by position, the span from this label to its percent would carry other labels; column pairing was not contiguous` } });
          }
        }
      } else if (prev && lines[i - 2] && /^[:\-\u2013]$/.test(prev.text.trim()) && !covered.has(prev.n) && !covered.has(lines[i - 2].n) && labelLike(lines[i - 2].text) && !NOT_AN_ASSESSMENT.test(lines[i - 2].text) && findDates(lines[i - 2].text).length === 0) {
        // Label line, a lone colon line, then the percent line: one contiguous quote from the label through the percent.
        const lab = lines[i - 2];
        const quote = `${lab.text.trim()} ${prev.text.trim()} ${text}`;
        if (isNotWeight(lab.text, quote, nearText(lines, i))) continue;
        out.push(weight(only[1], quote, lab.n, `${page.page}:${lab.n}:w`, lab.text));
      } else if (prev && !covered.has(prev.n) && labelLike(prev.text) && !NOT_AN_ASSESSMENT.test(prev.text) && findDates(prev.text).length === 0) {
        if (isNotWeight(prev.text, `${prev.text} ${text}`, nearText(lines, i))) continue;
        out.push(weight(only[1], `${prev.text.trim()} ${text}`, prev.n, `${page.page}:${prev.n}:w`, prev.text));
      } else {
        out.push({ id: `${page.page}:${l.n}:w`, ...base, field_type: 'assessment_weight', abstain: { value: only[1], reason: 'UNLABELLED_VALUE', scope: `no label line directly before the value` } });
      }
      continue;
    }
    const tr = PCT_TRAILING.exec(text);
    if (tr && (text.match(PCT_G) ?? []).length === 1 && words(tr[1]) <= MAX_LABEL_WORDS && /\p{L}/u.test(tr[1]) && !NOT_AN_ASSESSMENT.test(tr[1])) {
      if (isNotWeight(tr[1], text, nearText(lines, i))) continue;
      out.push(weight(tr[2], text, l.n, `${page.page}:${l.n}:w`, tr[1]));
      continue;
    }
    const rd = PCT_ROW_DATE.exec(text);
    if (rd && words(rd[1]) <= MAX_LABEL_WORDS && /\p{L}/u.test(rd[1]) && !NOT_AN_ASSESSMENT.test(rd[1]) && findDates(rd[4]).length > 0 && (rd[4].match(PCT_G) ?? []).length === 0) {
      const quote = text.slice(0, text.length - rd[4].length);
      if (!isNotWeight(rd[1], quote, nearText(lines, i))) out.push(weight(rd[3], quote, l.n, `${page.page}:${l.n}:w`, rd[1]));
      continue;
    }
    const row = TOPIC_ROW.exec(text);
    if (row && scheduleSeen) {
      out.push({ id: `${page.page}:${l.n}:t`, ...base, field_type: 'topic', proposal: { field_type: 'topic', value: row[2].trim(), quote_text: text, page: page.page } });
      continue;
    }
    const topic = scheduleTopic(text, sched);
    if (topic !== null && LECTURE_TOPIC.test(text) && (text.match(TOPIC_MARKER_G) ?? []).length > 1) {
      out.push({ id: `${page.page}:${l.n}:t`, ...base, field_type: 'topic', abstain: { value: topic, reason: 'AMBIGUOUS', scope: 'two topic markers on one line, probably two table columns; the topic text cannot be separated exactly' } });
      continue;
    }
    if (topic !== null) {
      out.push({ id: `${page.page}:${l.n}:t`, ...base, field_type: 'topic', proposal: { field_type: 'topic', value: topic, quote_text: text, page: page.page } });
    }
  }
  return out;
}

/** Words allowed between a label and its own percent in a date quote ("Midterm 1 is worth 15%"). */
const OWN_PERCENT_GAP = /^[\s:(\-\u2013,]*(?:(?:is|are|will\s+be|worth|weight|weighted|at|counts?|for|of|the|grade|final|exam|examination|test)\b[\s:(\-\u2013,]*)*$/i;

/**
 * Whether a date quote holds a percent that might belong to a label other than the one the quote is read for.
 * Left-context quotes start at the label: one percent is fine when only weight wording sits between label and percent.
 * Right-context quotes (date first, label after) and quotes with two or more percents are always refused.
 */
function foreignPercent(quote: string, labelFirst: boolean): boolean {
  const pcts = [...quote.matchAll(PCT_G)];
  if (pcts.length === 0) return false;
  if (!labelFirst || pcts.length > 1) return true;
  const before = quote.slice(0, pcts[0].index as number);
  const ms = assessmentMentions(before);
  const last = ms.length > 0 ? ms[ms.length - 1].end : 0;
  const gap = before.slice(last).replace(/\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?,?(?:\s+\d{4})?|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?/gi, ' ');
  return !OWN_PERCENT_GAP.test(gap);
}

/**
 * Dates read over the page as one stream (lines joined by one space, exactly as the verifier joins them), so a
 * date split over lines still yields one contiguous quote. A date needs an exam-type label in its own clause:
 * to its left (same line, then up to three short lines back) or, failing that, to its right.
 */
function widenDates(page: IngestedDoc['pages'][number], covered: Set<number>, dateLines: Set<number>, furniture: Set<number>, headers: Set<number>): Candidate[] {
  const out: Candidate[] = [];
  const { lines } = page;
  const starts: number[] = [];
  let stream = '';
  lines.forEach((l, i) => {
    if (i > 0) stream += ' ';
    starts.push(stream.length);
    stream += l.text;
  });
  const lineIdx = (off: number): number => {
    let k = 0;
    while (k + 1 < starts.length && starts[k + 1] <= off) k++;
    return k;
  };
  const lineEnd = (k: number): number => starts[k] + lines[k].text.length;
  const mentions = findDates(stream);

  // Table forms. A date-only line is one date cell. Two or more in a row beside a table block (labels or weights)
  // are a date column: the date of label k would be the k-th date, a position pairing that no contiguous quote can
  // express (see labelBlock), so each is refused. A single date-only line directly after one row (label and weight
  // on one line, or a label line and a weight line) belongs to that row: the quote is the row plus the date.
  const dateOnly = (k: number): boolean => {
    const t = lines[k].text.trim();
    const f = findDates(t);
    if (f.length !== 1 || f[0].labelNumberClash) return false;
    return t.replace(f[0].text, '').replace(new RegExp(`\\b${WEEKDAY_WORD}\\b`, 'gi'), '').replace(/[\s,.()\-]/g, '') === '';
  };
  const labelRow = (t: string): boolean => {
    const m = PCT_TRAILING.exec(t.trim());
    return m !== null && (t.match(PCT_G) ?? []).length === 1 && words(m[1]) <= MAX_LABEL_WORDS && isAssessLabel(m[1]) && !isGradeScaleLabel(m[1]);
  };
  const tableLine = (k: number): boolean => {
    const t = lines[k].text.trim();
    return !covered.has(lines[k].n) && !furniture.has(lines[k].n) && (PCT_ONLY.test(t) || labelRow(t) || (labelLike(t) && isAssessLabel(t) && findDates(t).length === 0));
  };
  const columnDates = new Map<number, number>();
  for (let k = 0; k < lines.length; k++) {
    if (!dateOnly(k) || (k > 0 && dateOnly(k - 1))) continue;
    let e = k;
    while (e + 1 < lines.length && dateOnly(e + 1)) e++;
    const n = e - k + 1;
    const before = k >= 2 && tableLine(k - 1) && tableLine(k - 2);
    const after = e + 2 < lines.length && tableLine(e + 1) && tableLine(e + 2);
    if (n >= 2 && (before || after)) for (let j = k; j <= e; j++) columnDates.set(j, n);
  }
  /** Row (label+weight line, or label line + weight line) directly before date line k, as its first line index. */
  const rowBefore = (k: number): number | null => {
    if (k < 1 || dateOnly(k - 1) || !quoteable(k - 1)) return null;
    const t = lines[k - 1].text.trim();
    let first: number;
    if (labelRow(t)) first = k - 1;
    else if (PCT_ONLY.test(t) && k >= 2 && quoteable(k - 2) && labelLike(lines[k - 2].text) && isAssessLabel(lines[k - 2].text) && findDates(lines[k - 2].text).length === 0 && !(k >= 3 && PCT_ONLY.test(lines[k - 3].text.trim()))) first = k - 2;
    else return null;
    // The line before the row must not be another label or weight: a stack of rows followed by one date is not attributable.
    if (first >= 1 && tableLine(first - 1)) return null;
    return quoteable(first) ? first : null;
  };
  const quoteable = (k: number): boolean => !covered.has(lines[k].n) && !furniture.has(lines[k].n);

  mentions.forEach((d, mi) => {
    const sL = lineIdx(d.start);
    const eL = lineIdx(d.end - 1);
    // A line already covered by a weight candidate still gets its dates ("Midterm 1 is worth 15% and is held Oct 2");
    // only a line that already has its own date candidate is skipped.
    if (dateLines.has(lines[sL].n) || furniture.has(lines[sL].n)) return;
    if (d.labelNumberClash) {
      out.push({
        id: `${page.page}:${lines[sL].n}:d${mi}`, page: page.page, line: lines[sL].n, field_type: 'due_date',
        abstain: { value: d.text, reason: 'AMBIGUOUS', scope: 'a number after a label word may belong to the label or to the date' },
      });
      return;
    }
    if (columnDates.has(sL) && sL === eL && dateOnly(sL)) {
      out.push({
        id: `${page.page}:${lines[sL].n}:d${mi}`, page: page.page, line: lines[sL].n, field_type: 'due_date',
        abstain: { value: d.text, reason: 'AMBIGUOUS', scope: `${columnDates.get(sL)} dates in a column beside a table block; the date cannot be paired to a label by position, column pairing was not contiguous` },
      });
      return;
    }
    if (sL === eL && dateOnly(sL)) {
      const first = rowBefore(sL);
      if (first !== null) {
        const quote = stream.slice(starts[first], lineEnd(sL));
        if (new Set(assessmentMentions(quote).map((m) => m.label)).size === 1) {
          out.push({
            id: `${page.page}:${lines[first].n}:d${mi}`, page: page.page, line: lines[first].n, field_type: 'due_date',
            proposal: { field_type: 'due_date', value: d.text, quote_text: quote, page: page.page },
          });
          return;
        }
      }
    }
    const prevEnd = mi > 0 ? mentions[mi - 1].end : 0;
    const nextStart = mi + 1 < mentions.length ? mentions[mi + 1].start : stream.length;
    const hasDate = (k: number): boolean => mentions.some((m) => m.start < lineEnd(k) && m.end > starts[k]);

    // Left context: from the clause start on this line, else (when no specific label is there) a few short lines back.
    const sentenceEnd = [...stream.slice(0, d.start).matchAll(/[.!?](?=\s)/g)].pop();
    let leftFrom = Math.max(starts[sL], prevEnd, stream.lastIndexOf(';', d.start - 1) + 1, sentenceEnd ? (sentenceEnd.index as number) + 1 : 0);
    let left = assessmentMentions(stream.slice(leftFrom, d.start));
    if (left.every((m) => m.label === 'exam' || m.label === 'test') && leftFrom === starts[sL]) {
      for (let k = sL - 1, n = 0; k >= 0 && n < MAX_LOOKBACK_LINES; k--, n++) {
        const t = lines[k].text.trim();
        if (!quoteable(k) || headers.has(lines[k].n) || isHeaderCell(lines[k].text) || starts[k] < prevEnd || hasDate(k) || /%/.test(t) || /[.;!?]$/.test(t) || words(t) > MAX_LABEL_WORDS) break;
        leftFrom = starts[k];
      }
      left = assessmentMentions(stream.slice(leftFrom, d.start));
    }
    let qs = d.start;
    let qe = d.end;
    const base = { page: page.page, line: lines[sL].n };
    const distinct = (ms: { label: string }[]): number => new Set(ms.map((m) => m.label)).size;
    const ambiguous = (ms: { label: string }[]): Candidate => ({
      id: `${page.page}:${lines[sL].n}:d${mi}`, ...base, field_type: 'due_date',
      abstain: { value: d.text, reason: 'AMBIGUOUS', scope: `labels ${[...new Set(ms.map((m) => m.label))].join(' | ')} could each own this date` },
    });
    if (left.length > 0) {
      if (distinct(left) > 1) { out.push(ambiguous(left)); return; }
      // A label on an earlier line, then this date-only line, then another date-only line: the label may own either.
      if (sL === eL && leftFrom < starts[sL] && dateOnly(sL) && sL + 1 < lines.length && quoteable(sL + 1) && dateOnly(sL + 1)) {
        out.push({
          id: `${page.page}:${lines[sL].n}:d${mi}`, ...base, field_type: 'due_date',
          abstain: { value: d.text, reason: 'AMBIGUOUS', scope: 'a label line is followed by two date-only lines; either date could belong to the label' },
        });
        return;
      }
      qs = leftFrom + left[left.length - 1].start;
    } else {
      // Right context: rest of this clause, continuing onto a lower-case continuation line without dates or percentages.
      let rightTo = Math.min(nextStart, lineEnd(eL));
      const cut = (from: number, to: number): number => {
        const m = /;|[.!?](?=\s|$)/.exec(stream.slice(from, to));
        return m ? from + m.index : to;
      };
      let end = cut(d.end, rightTo);
      let open = end === rightTo && rightTo === lineEnd(eL);
      for (let k = eL + 1, n = 0; open && k < lines.length && n < MAX_LOOKAHEAD_LINES; k++, n++) {
        const t = lines[k].text;
        if (!quoteable(k) || /%/.test(t) || !/^[a-z(]/.test(t)) break;
        rightTo = Math.min(nextStart, lineEnd(k));
        end = cut(d.end, rightTo);
        open = end === rightTo && rightTo === lineEnd(k);
      }
      const right = assessmentMentions(stream.slice(d.end, end));
      if (right.length === 0) return;
      if (distinct(right) > 1) { out.push(ambiguous(right)); return; }
      qe = d.end + right[0].end;
    }
    // The contiguous quote must not carry the percent of another label ("Midterm 1 15% Homework 20% Oct 2"): refuse.
    if (foreignPercent(stream.slice(qs, qe), left.length > 0)) {
      out.push({
        id: `${page.page}:${lines[sL].n}:d${mi}`, ...base, field_type: 'due_date',
        abstain: { value: d.text, reason: 'AMBIGUOUS', scope: 'the quote that reaches this date also holds a percentage that may belong to another label' },
      });
      return;
    }
    let quote = stream.slice(qs, qe);
    if ((quote.match(/\(/g)?.length ?? 0) > (quote.match(/\)/g)?.length ?? 0) && stream[qe] === ')') quote = stream.slice(qs, ++qe);
    out.push({
      id: `${page.page}:${lines[lineIdx(qs)].n}:d${mi}`, page: page.page, line: lines[lineIdx(qs)].n, field_type: 'due_date',
      proposal: { field_type: 'due_date', value: d.text, quote_text: quote, page: page.page },
    });
  });
  return out;
}

/** Deterministic: same document gives the same candidates in the same order. */
export function extractCandidates(doc: IngestedDoc): Candidate[] {
  const out: Candidate[] = [];
  const furniture = furnitureLines(doc);
  // A schedule heading on one page keeps governing rows on the following pages until another section heading.
  let scheduleOpen = false;
  for (const page of doc.pages) {
    if (page.text_empty) continue;
    const lines = page.lines;
    const pageOut: Candidate[] = [];
    const schedulePrior = scheduleOpen;
    const covered = new Set<number>();
    const single = new Map<number, Candidate[]>();
    const headingAt: boolean[] = [];
    let heading = false;
    const headers = headerLines(lines);
    for (const l of lines) {
      if ((GRADING_HEADING.test(l.text) && !/\d\s*(?:%|percent)/.test(l.text)) || headers.has(l.n)) heading = true;
      headingAt.push(heading);
      single.set(l.n, fromText(l.text, { page: page.page, line: l.n, gradingHeadingSeen: heading, near: nearText(lines, headingAt.length - 1) }));
    }
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const own = single.get(l.n)!;
      const next = lines[i + 1];
      // Wrapped sentence: a line that does not end a sentence and has no usable candidate (none, or only an
      // unlabelled-value abstention that the next line may complete), and a next line with none either.
      const weak = own.every((c) => c.abstain?.reason === 'UNLABELLED_VALUE');
      // The next line is never joined when it is itself a grade-scale row ("A: 90%"), or a heading would swallow it.
      const nextRow = next ? (WEIGHT_TABLE.exec(next.text) ?? PCT_TRAILING.exec(next.text)) : null;
      const nextIsScale = nextRow !== null && isNotWeight(nextRow[1], next!.text, nearText(lines, i + 1));
      if (weak && next && !nextIsScale && !headers.has(l.n) && !/[.!?:]$/.test(l.text.trim()) && (single.get(next.n) ?? []).length === 0) {
        const joined = fromText(`${l.text} ${next.text}`, { page: page.page, line: l.n, gradingHeadingSeen: heading, near: nearText(lines, i) });
        if (joined.some((c) => c.proposal)) {
          pageOut.push(...joined);
          covered.add(l.n);
          covered.add(next.n);
          i++; // the next line is consumed by the joined sentence
          continue;
        }
      }
      if (own.length > 0) covered.add(l.n);
      pageOut.push(...own);
    }
    for (const l of lines) {
      if (!isShortHeading(l.text.trim())) continue;
      if (SCHEDULE_HEADING.test(l.text)) scheduleOpen = true;
      else if (OTHER_HEADING.test(l.text)) scheduleOpen = false;
    }
    const wide = [...widenLines(page, covered, headingAt, schedulePrior), ...widenDates(page, covered, new Set(pageOut.filter((c) => c.field_type === 'due_date').map((c) => c.line)), furniture.get(page.page) ?? new Set(), headers)];
    // Stable merge by starting line: sentence candidates first, widened ones after them on the same line.
    out.push(...[...pageOut, ...wide].map((c, k) => ({ c, k })).sort((x, y) => x.c.line - y.c.line || x.k - y.k).map((x) => x.c));
  }
  out.push(...absentCandidates(doc, out, (t) => isShortHeading(t.trim()) && SCHEDULE_HEADING.test(t)));
  return out;
}

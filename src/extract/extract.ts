import type { IngestedDoc } from '../ingest/ingest';
import type { ReasonCode } from '../store/receipt';
import type { Proposal } from '../verify/verify';
import { ASSESSMENT_NAME, assessmentMentions, isGradeScaleLabel, isScalePercentText } from '../contradiction/aliases';
import { findDates } from './dates';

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
 */
export interface Abstention { value: string; reason: ReasonCode; scope: string }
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
const WEIGHT_VERB =
  '(?:(?:is|are)\\s+worth|(?:is|are)\\s+weighted(?:\\s+at)?|(?:count|counts|account|accounts)\\s+for|(?:make|makes)\\s+up|(?:is|are))';
const WEIGHT_SENTENCE = new RegExp(`^(.+?)\\s+${WEIGHT_VERB}\\s+(\\d+(?:\\.\\d+)?\\s*(?:%|percent))`, 'i');
const WEIGHT_TABLE = /^(.+?)\s*[:\-]\s*\(?(\d+(?:\.\d+)?\s*(?:%|percent))/i;
const DUE = /^(.+?)\s+(?:(?:is|are|will be)\s+)?due\b/i;
const TOPIC = /^(?:Week|Wk\.?)\s+\d+\s*(?:topics?)?\s*[:\-]\s*(.+?)\s*[.]?$/i;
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
const HEADING_PREFIX = /^[A-Za-z][A-Za-z ]{0,19}:\s+/;
const MAX_LABEL_WORDS = 6;

function sentences(line: string): string[] {
  return line.split(/(?<=[.!?])\s+(?=[A-Z])/).map((s) => s.trim()).filter((s) => s !== '');
}

const words = (s: string): number => s.trim().split(/\s+/).length;

interface Ctx { page: number; line: number; k: number; gradingHeadingSeen: boolean; near: string }

function fromSentence(sent: string, ctx: Ctx): Candidate | null {
  const id = `${ctx.page}:${ctx.line}:${ctx.k}`;
  const base = { id, page: ctx.page, line: ctx.line };

  const t = TOPIC.exec(sent);
  if (t && t[1].trim() !== '') {
    return { ...base, field_type: 'topic', proposal: { field_type: 'topic', value: t[1].trim(), quote_text: sent, page: ctx.page } };
  }

  const body = sent.replace(HEADING_PREFIX, '');
  const dates = findDates(body).map((d) => d.text);
  if (dates.length > 0 && /\bdue\b/i.test(body)) {
    const m = DUE.exec(body);
    if (m && words(m[1]) <= MAX_LABEL_WORDS) {
      if (dates.length > 1) {
        return { ...base, field_type: 'due_date', abstain: { value: dates.join(' | '), reason: 'AMBIGUOUS', scope: `${dates.length} dates in one sentence` } };
      }
      return { ...base, field_type: 'due_date', proposal: { field_type: 'due_date', value: dates[0] as string, quote_text: body, page: ctx.page } };
    }
  }

  const pcts = body.match(PCT_G) ?? [];
  if (pcts.length > 0) {
    const sm = WEIGHT_SENTENCE.exec(body);
    const tableForm = !sm;
    // Table form is read from the whole sentence, because its "Label:" is not a heading prefix.
    const m = sm ?? WEIGHT_TABLE.exec(sent);
    const quote = sm ? body : sent;
    if (m && words(m[1]) <= MAX_LABEL_WORDS && !NOT_AN_ASSESSMENT.test(m[1]) && !isNotWeight(m[1], sent, ctx.near)) {
      if (pcts.length > 1) {
        return { ...base, field_type: 'assessment_weight', abstain: { value: pcts.join(' | '), reason: 'AMBIGUOUS', scope: `${pcts.length} percentages in one sentence` } };
      }
      const hasContext = tableForm ? ctx.gradingHeadingSeen : GRADE_CONTEXT.test(body);
      if (!hasContext) {
        return { ...base, field_type: 'assessment_weight', abstain: { value: m[2], reason: 'UNLABELLED_VALUE', scope: `no grade context for the value` } };
      }
      return { ...base, field_type: 'assessment_weight', proposal: { field_type: 'assessment_weight', value: m[2], quote_text: quote, page: ctx.page } };
    }
  }
  return null;
}

function fromText(text: string, ctx: Omit<Ctx, 'k'>): Candidate[] {
  const out: Candidate[] = [];
  sentences(text).forEach((s, k) => {
    const c = fromSentence(s, { ...ctx, k });
    if (c) out.push(c);
  });
  return out;
}

const PCT_ONLY = /^\(?(\d+(?:\.\d+)?\s*(?:%|percent))\)?$/i;
const PCT_TRAILING = /^(.+?)\s+\(?(\d+(?:\.\d+)?\s*(?:%|percent))\)?$/i;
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

const labelLike = (t: string): boolean =>
  /\p{L}/u.test(t) && !/%/.test(t) && words(t) <= MAX_LABEL_WORDS && !/[.;!?]$/.test(t.trim()) && !(GRADING_HEADING.test(t) && !/\d/.test(t));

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

/** Weights and topics in the forms the sentence reader does not handle. Only lines without a candidate are read. */
function widenLines(page: IngestedDoc['pages'][number], covered: Set<number>, headingAt: boolean[], schedulePrior: boolean): Candidate[] {
  const out: Candidate[] = [];
  const { lines } = page;
  let scheduleSeen = false;
  let sched = schedulePrior;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const text = l.text.trim();
    const base = { page: page.page, line: l.n };
    if (TOPIC_HEADING.test(text)) scheduleSeen = true;
    if (isShortHeading(text)) {
      if (SCHEDULE_HEADING.test(text)) sched = true;
      else if (OTHER_HEADING.test(text)) sched = false;
    }
    if (TOPIC_HEADING.test(text)) sched = true;
    if (covered.has(l.n)) continue;
    const weight = (value: string, quote: string, first: number, id: string): Candidate =>
      headingAt[i]
        ? { id, ...base, line: first, field_type: 'assessment_weight', proposal: { field_type: 'assessment_weight', value, quote_text: quote, page: page.page } }
        : { id, ...base, line: first, field_type: 'assessment_weight', abstain: { value, reason: 'UNLABELLED_VALUE', scope: `no grade context for the value` } };

    const only = PCT_ONLY.exec(text);
    if (only) {
      let run = 1;
      for (let j = i - 1; j >= 0 && PCT_ONLY.test(lines[j].text.trim()); j--) run++;
      for (let j = i + 1; j < lines.length && PCT_ONLY.test(lines[j].text.trim()); j++) run++;
      const prev = lines[i - 1];
      if (run > 1) {
        out.push({ id: `${page.page}:${l.n}:w`, ...base, field_type: 'assessment_weight', abstain: { value: only[1], reason: 'AMBIGUOUS', scope: `${run} percentages listed in a row, labels cannot be paired by position` } });
      } else if (prev && !covered.has(prev.n) && labelLike(prev.text) && !NOT_AN_ASSESSMENT.test(prev.text) && findDates(prev.text).length === 0) {
        if (isNotWeight(prev.text, `${prev.text} ${text}`, nearText(lines, i))) continue;
        out.push(weight(only[1], `${prev.text.trim()} ${text}`, prev.n, `${page.page}:${prev.n}:w`));
      } else {
        out.push({ id: `${page.page}:${l.n}:w`, ...base, field_type: 'assessment_weight', abstain: { value: only[1], reason: 'UNLABELLED_VALUE', scope: `no label line directly before the value` } });
      }
      continue;
    }
    const tr = PCT_TRAILING.exec(text);
    if (tr && (text.match(PCT_G) ?? []).length === 1 && words(tr[1]) <= MAX_LABEL_WORDS && /\p{L}/u.test(tr[1]) && !NOT_AN_ASSESSMENT.test(tr[1])) {
      if (isNotWeight(tr[1], text, nearText(lines, i))) continue;
      out.push(weight(tr[2], text, l.n, `${page.page}:${l.n}:w`));
      continue;
    }
    const row = TOPIC_ROW.exec(text);
    if (row && scheduleSeen) {
      out.push({ id: `${page.page}:${l.n}:t`, ...base, field_type: 'topic', proposal: { field_type: 'topic', value: row[2].trim(), quote_text: text, page: page.page } });
      continue;
    }
    const topic = scheduleTopic(text, sched);
    if (topic !== null) {
      out.push({ id: `${page.page}:${l.n}:t`, ...base, field_type: 'topic', proposal: { field_type: 'topic', value: topic, quote_text: text, page: page.page } });
    }
  }
  return out;
}

/**
 * Dates read over the page as one stream (lines joined by one space, exactly as the verifier joins them), so a
 * date split over lines still yields one contiguous quote. A date needs an exam-type label in its own clause:
 * to its left (same line, then up to three short lines back) or, failing that, to its right.
 */
function widenDates(page: IngestedDoc['pages'][number], covered: Set<number>, furniture: Set<number>): Candidate[] {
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
  mentions.forEach((d, mi) => {
    const sL = lineIdx(d.start);
    const eL = lineIdx(d.end - 1);
    if (covered.has(lines[sL].n) || furniture.has(lines[sL].n)) return;
    if (d.labelNumberClash) {
      out.push({
        id: `${page.page}:${lines[sL].n}:d${mi}`, page: page.page, line: lines[sL].n, field_type: 'due_date',
        abstain: { value: d.text, reason: 'AMBIGUOUS', scope: 'a number after a label word may belong to the label or to the date' },
      });
      return;
    }
    const prevEnd = mi > 0 ? mentions[mi - 1].end : 0;
    const nextStart = mi + 1 < mentions.length ? mentions[mi + 1].start : stream.length;
    const hasDate = (k: number): boolean => mentions.some((m) => m.start < lineEnd(k) && m.end > starts[k]);
    const quoteable = (k: number): boolean => !covered.has(lines[k].n) && !furniture.has(lines[k].n);

    // Left context: from the clause start on this line, else (when no specific label is there) a few short lines back.
    const sentenceEnd = [...stream.slice(0, d.start).matchAll(/[.!?](?=\s)/g)].pop();
    let leftFrom = Math.max(starts[sL], prevEnd, stream.lastIndexOf(';', d.start - 1) + 1, sentenceEnd ? (sentenceEnd.index as number) + 1 : 0);
    let left = assessmentMentions(stream.slice(leftFrom, d.start));
    if (left.every((m) => m.label === 'exam' || m.label === 'test') && leftFrom === starts[sL]) {
      for (let k = sL - 1, n = 0; k >= 0 && n < MAX_LOOKBACK_LINES; k--, n++) {
        const t = lines[k].text.trim();
        if (!quoteable(k) || starts[k] < prevEnd || hasDate(k) || /%/.test(t) || /[.;!?]$/.test(t) || words(t) > MAX_LABEL_WORDS) break;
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
    for (const l of lines) {
      if (GRADING_HEADING.test(l.text) && !/\d\s*(?:%|percent)/.test(l.text)) heading = true;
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
      if (weak && next && !nextIsScale && !/[.!?:]$/.test(l.text.trim()) && (single.get(next.n) ?? []).length === 0) {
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
    const wide = [...widenLines(page, covered, headingAt, schedulePrior), ...widenDates(page, covered, furniture.get(page.page) ?? new Set())];
    // Stable merge by starting line: sentence candidates first, widened ones after them on the same line.
    out.push(...[...pageOut, ...wide].map((c, k) => ({ c, k })).sort((x, y) => x.c.line - y.c.line || x.k - y.k).map((x) => x.c));
  }
  return out;
}

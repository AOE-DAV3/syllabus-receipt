import { assessmentMentions, isGradeScaleLabel, isScalePercentText, normaliseLabel } from './aliases';
import { findDates } from '../extract/dates';

/** Parsing is done on the verified quote only, so identity never depends on the extractor. */

export interface ParsedWeight { label: string; number: number; basis: string | null }
export interface ParsedDate { label: string; month: number; day: number; year: number | null }
export interface ParsedTopic { label: string; topic: string }

const HEADING_PREFIX = /^[A-Za-z][A-Za-z ]{0,19}:\s+/;
const WEIGHT_VERB =
  '(?:(?:is|are)\\s+worth|(?:is|are)\\s+weighted(?:\\s+at)?|(?:count|counts|account|accounts)\\s+for|(?:make|makes)\\s+up|(?:is|are))';
const WEIGHT_SENTENCE = new RegExp(`^(.+?)\\s+${WEIGHT_VERB}\\s+(\\d+(?:\\.\\d+)?)\\s*(?:%|percent)`, 'i');
const WEIGHT_TABLE = /^(.+?)\s*[:\-]\s*\(?(\d+(?:\.\d+)?)\s*(?:%|percent)/i;
const WEIGHT_PLAIN = /^(.+?)\s+\(?(\d+(?:\.\d+)?)\s*(?:%|percent)\)?$/i;
const BASIS = /\b(based on [^.;]+|best \d+ of \d+|lowest [^.;]*?(?:dropped|excluded)|drop(?:s|ped|ping)? [^.;]+|averaged? (?:of|over) [^.;]+)/i;
const DUE_LABEL = /^(.+?)\s+(?:(?:is|are|will be)\s+)?due\b/i;
const TOPIC = /^(?:Week|Wk\.?)\s+(\d+)\s*(?:topics?)?\s*[:\-]\s*(.+?)\s*[.]?$/i;

/**
 * Topic identity is conservative. "Week N" keeps its label. "Lecture|Lec N", "Class N" and "Session N" get their
 * own namespaces ("lecture 3"), never aliased to each other or to weeks, so different numbers never contradict. "Unit N",
 * "Module N", "Part N" and "Chapter N" group content and are numbered again in an outline and in a schedule, so they have
 * no identity (null) and never contradict. Date-anchored rows, numbered list rows ("3. Heat") and unnumbered
 * rows have no identity (null) and never contradict.
 */
const NUMBERED_TOPIC = /^(Lecture|Lec|Class|Session)\.?\s+(\d+)\s*[:.\u2010-\u2015-]\s*(.+?)\s*[.]?$/i;

function cleanLabel(raw: string): string {
  return normaliseLabel(raw.replace(HEADING_PREFIX, ''));
}

const PCT_AT = /\d+(?:\.\d+)?\s*(?:%|percent)/i;
/** "30% quizzes": percent first, label after it (a per-percent quote of a multi-percent sentence). */
const WEIGHT_LEADING = /^\(?(\d+(?:\.\d+)?)\s*(?:%|percent)\)?\s+(.+)$/i;
const LEADING_BASIS = /^best \d+ of \d+\s+/i;
/** A basis phrase after the percent ("quizzes 15% (lowest dropped)"). */
const TRAILING_BASIS = /^[\s,;(]*((?:best \d+ of \d+|lowest [^,;.()]*?(?:dropped|excluded)|drop(?:s|ped|ping)? [^,;.()]+|averag(?:e|ed) (?:of|over) [^,;.()]+))\s*\)?$/i;

export function parseWeight(quote: string): ParsedWeight | null {
  let q = quote.replace(/[\u2010-\u2015\u2212]/g, '-').trim();
  // A trailing basis phrase belongs to the weight: parse the part up to the percent, keep the basis.
  let tailBasis: string | null = null;
  const pm = PCT_AT.exec(q);
  if (pm) {
    const tb = TRAILING_BASIS.exec(q.slice(pm.index + pm[0].length).replace(/^\s*\)/, ''));
    if (tb && !WEIGHT_LEADING.test(q)) {
      tailBasis = tb[1];
      q = q.slice(0, pm.index + pm[0].length) + (q[pm.index + pm[0].length] === ')' ? ')' : '');
    }
  }
  const lead = WEIGHT_LEADING.exec(q);
  const m = WEIGHT_SENTENCE.exec(q) ?? WEIGHT_TABLE.exec(q) ?? WEIGHT_PLAIN.exec(q) ?? (lead ? [q, lead[2], lead[1]] : null);
  if (!m) return null;
  // Grade-scale rows ("A 90%", "Total 100%", "90-100%") have no identity, whatever quote was verified.
  if (isGradeScaleLabel(m[1].replace(HEADING_PREFIX, '')) || isGradeScaleLabel(m[1]) || isScalePercentText(q)) return null;
  // "best 4 of 5 quizzes 15%": the basis is not part of the label.
  const label = cleanLabel(m[1].replace(LEADING_BASIS, ''));
  const b = BASIS.exec(q) ?? (tailBasis ? BASIS.exec(tailBasis) : null);
  return { label, number: Number(m[2]), basis: b ? b[1].toLowerCase().replace(/\s+/g, ' ').trim() : null };
}

export function parseDate(quote: string): ParsedDate | null {
  const found = findDates(quote);
  if (found.length !== 1) return null; // none, or more than one date: never guess
  const d = found[0];
  if (d.labelNumberClash) return null; // "Quiz 1 March": the 1 may be the label's number
  if (d.month === null || d.day === null) return null; // numeric date that could be day-month or month-day
  const lm = DUE_LABEL.exec(quote);
  let label: string | null = lm ? cleanLabel(lm[1]) : null;
  if (label === null) {
    // No "due" wording: the label is the one exam-type name in the quote, or none (never guessed).
    const labels = new Set(assessmentMentions(quote).map((m) => m.label));
    if (labels.size === 1) label = [...labels][0];
  }
  if (label === null) return null;
  return { label, month: d.month, day: d.day, year: d.year };
}

export function parseTopic(quote: string): ParsedTopic | null {
  const n = NUMBERED_TOPIC.exec(quote.trim());
  if (n) {
    const kind = n[1].toLowerCase() === 'lec' ? 'lecture' : n[1].toLowerCase();
    return { label: `${kind} ${Number(n[2])}`, topic: n[3].toLowerCase().replace(/[\s.,;:]+$/g, '').replace(/\s+/g, ' ') };
  }
  const m = TOPIC.exec(quote.trim());
  if (!m) return null;
  return { label: `week ${Number(m[1])}`, topic: m[2].toLowerCase().replace(/[\s.,;:]+$/g, '').replace(/\s+/g, ' ') };
}

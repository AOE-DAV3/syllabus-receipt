import { normaliseLabel } from './aliases';

/** Parsing is done on the verified quote only, so identity never depends on the extractor. */

export interface ParsedWeight { label: string; number: number; basis: string | null }
export interface ParsedDate { label: string; month: number; day: number; year: number | null }
export interface ParsedTopic { label: string; topic: string }

const HEADING_PREFIX = /^[A-Za-z][A-Za-z ]{0,19}:\s+/;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_RE =
  '(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';
const DATE_RE = new RegExp(`\\b${MONTH_RE}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b`, 'gi');

const WEIGHT_VERB =
  '(?:(?:is|are)\\s+worth|(?:is|are)\\s+weighted(?:\\s+at)?|(?:count|counts|account|accounts)\\s+for|(?:make|makes)\\s+up|(?:is|are))';
const WEIGHT_SENTENCE = new RegExp(`^(.+?)\\s+${WEIGHT_VERB}\\s+(\\d+(?:\\.\\d+)?)\\s*(?:%|percent)`, 'i');
const WEIGHT_TABLE = /^(.+?)\s*[:\-]\s*(\d+(?:\.\d+)?)\s*(?:%|percent)/i;
const BASIS = /\b(based on [^.;]+|best \d+ of \d+|lowest [^.;]*?(?:dropped|excluded)|drop(?:s|ped|ping)? [^.;]+|averaged? (?:of|over) [^.;]+)/i;
const DUE_LABEL = /^(.+?)\s+(?:(?:is|are|will be)\s+)?due\b/i;
const TOPIC = /^(?:Week|Wk\.?)\s+(\d+)\s*(?:topics?)?\s*[:\-]\s*(.+?)\s*[.]?$/i;

function cleanLabel(raw: string): string {
  return normaliseLabel(raw.replace(HEADING_PREFIX, ''));
}

export function parseWeight(quote: string): ParsedWeight | null {
  const q = quote.replace(/[\u2010-\u2015\u2212]/g, '-').trim();
  const m = WEIGHT_SENTENCE.exec(q) ?? WEIGHT_TABLE.exec(q);
  if (!m) return null;
  const label = cleanLabel(m[1]);
  const b = BASIS.exec(q);
  return { label, number: Number(m[2]), basis: b ? b[1].toLowerCase().replace(/\s+/g, ' ').trim() : null };
}

export function parseDate(quote: string): ParsedDate | null {
  const found = [...quote.matchAll(DATE_RE)];
  if (found.length !== 1) return null; // none, or more than one date: never guess
  const d = found[0];
  const lm = DUE_LABEL.exec(quote);
  if (!lm) return null;
  return {
    label: cleanLabel(lm[1]),
    month: MONTHS.indexOf(d[1].slice(0, 3).toLowerCase()),
    day: Number(d[2]),
    year: d[3] ? Number(d[3]) : null,
  };
}

export function parseTopic(quote: string): ParsedTopic | null {
  const m = TOPIC.exec(quote.trim());
  if (!m) return null;
  return { label: `week ${Number(m[1])}`, topic: m[2].toLowerCase().replace(/[\s.,;:]+$/g, '').replace(/\s+/g, ' ') };
}

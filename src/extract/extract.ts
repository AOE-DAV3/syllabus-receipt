import type { IngestedDoc } from '../ingest/ingest';
import type { ReasonCode } from '../store/receipt';
import type { Proposal } from '../verify/verify';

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

const MONTH_RE =
  '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';
const DATE_G = new RegExp(`\\b${MONTH_RE}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?\\b`, 'g');
const PCT_G = /\d+(?:\.\d+)?\s*(?:%|percent)/g;
const WEIGHT_VERB =
  '(?:(?:is|are)\\s+worth|(?:is|are)\\s+weighted(?:\\s+at)?|(?:count|counts|account|accounts)\\s+for|(?:make|makes)\\s+up|(?:is|are))';
const WEIGHT_SENTENCE = new RegExp(`^(.+?)\\s+${WEIGHT_VERB}\\s+(\\d+(?:\\.\\d+)?\\s*(?:%|percent))`, 'i');
const WEIGHT_TABLE = /^(.+?)\s*[:\-]\s*(\d+(?:\.\d+)?\s*(?:%|percent))/i;
const DUE = /^(.+?)\s+(?:(?:is|are|will be)\s+)?due\b/i;
const TOPIC = /^(?:Week|Wk\.?)\s+\d+\s*(?:topics?)?\s*[:\-]\s*(.+?)\s*[.]?$/i;
const GRADE_CONTEXT = /grade|mark|total|weight/i;
const GRADING_HEADING = /grad(?:e|ing)|assessment|weight|evaluation/i;
const NOT_AN_ASSESSMENT = /\b(?:passing|minimum|late|penalty|scale|cutoff|curve|attendance policy)\b/i;
const HEADING_PREFIX = /^[A-Za-z][A-Za-z ]{0,19}:\s+/;
const MAX_LABEL_WORDS = 6;

function sentences(line: string): string[] {
  return line.split(/(?<=[.!?])\s+(?=[A-Z])/).map((s) => s.trim()).filter((s) => s !== '');
}

const words = (s: string): number => s.trim().split(/\s+/).length;

interface Ctx { page: number; line: number; k: number; gradingHeadingSeen: boolean }

function fromSentence(sent: string, ctx: Ctx): Candidate | null {
  const id = `${ctx.page}:${ctx.line}:${ctx.k}`;
  const base = { id, page: ctx.page, line: ctx.line };

  const t = TOPIC.exec(sent);
  if (t && t[1].trim() !== '') {
    return { ...base, field_type: 'topic', proposal: { field_type: 'topic', value: t[1].trim(), quote_text: sent, page: ctx.page } };
  }

  const body = sent.replace(HEADING_PREFIX, '');
  const dates = body.match(DATE_G) ?? [];
  if (dates.length > 0 && /\bdue\b/i.test(body)) {
    const m = DUE.exec(body);
    if (m && words(m[1]) <= MAX_LABEL_WORDS) {
      if (dates.length > 1) {
        return { ...base, field_type: 'due_date', abstain: { value: dates.join(' | '), reason: 'AMBIGUOUS', scope: `page ${ctx.page} line ${ctx.line}: ${dates.length} dates in one sentence` } };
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
    if (m && words(m[1]) <= MAX_LABEL_WORDS && !NOT_AN_ASSESSMENT.test(m[1])) {
      if (pcts.length > 1) {
        return { ...base, field_type: 'assessment_weight', abstain: { value: pcts.join(' | '), reason: 'AMBIGUOUS', scope: `page ${ctx.page} line ${ctx.line}: ${pcts.length} percentages in one sentence` } };
      }
      const hasContext = tableForm ? ctx.gradingHeadingSeen : GRADE_CONTEXT.test(body);
      if (!hasContext) {
        return { ...base, field_type: 'assessment_weight', abstain: { value: m[2], reason: 'UNLABELLED_VALUE', scope: `page ${ctx.page} line ${ctx.line}: no grade context for the value` } };
      }
      return { ...base, field_type: 'assessment_weight', proposal: { field_type: 'assessment_weight', value: m[2], quote_text: body, page: ctx.page } };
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

/** Deterministic: same document gives the same candidates in the same order. */
export function extractCandidates(doc: IngestedDoc): Candidate[] {
  const out: Candidate[] = [];
  for (const page of doc.pages) {
    if (page.text_empty) continue;
    const lines = page.lines;
    const single = new Map<number, Candidate[]>();
    let heading = false;
    for (const l of lines) {
      if (GRADING_HEADING.test(l.text) && !/\d\s*(?:%|percent)/.test(l.text)) heading = true;
      single.set(l.n, fromText(l.text, { page: page.page, line: l.n, gradingHeadingSeen: heading }));
    }
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const own = single.get(l.n)!;
      const next = lines[i + 1];
      // Wrapped sentence: a line that does not end a sentence and has no usable candidate (none, or only an
      // unlabelled-value abstention that the next line may complete), and a next line with none either.
      const weak = own.every((c) => c.abstain?.reason === 'UNLABELLED_VALUE');
      if (weak && next && !/[.!?:]$/.test(l.text.trim()) && (single.get(next.n) ?? []).length === 0) {
        const joined = fromText(`${l.text} ${next.text}`, { page: page.page, line: l.n, gradingHeadingSeen: heading });
        if (joined.some((c) => c.proposal)) {
          out.push(...joined);
          i++; // the next line is consumed by the joined sentence
          continue;
        }
      }
      out.push(...own);
    }
  }
  return out;
}

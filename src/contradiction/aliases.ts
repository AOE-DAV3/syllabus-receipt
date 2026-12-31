/**
 * Label normalisation and the pre-written alias table.
 *
 * Two receipts can only contradict when they describe the same item. The item is
 * identified by field_type plus a label (an assessment name such as "midterm exam",
 * or "week 3" for topics). Labels are compared after this documented normalisation:
 *
 *   1. NFC, lowercase, hyphen variants and every non-alphanumeric character become a space.
 *   2. Whitespace is collapsed and trimmed.
 *   3. A leading article ("the", "a", "an") is dropped.
 *   4. The whole result is looked up in ALIASES. A hit is replaced by the canonical label.
 *
 * There is no stemming and no fuzzy matching. "lab report 1" and "lab reports" are different
 * items. A label that is not in the table is compared as normalised. The table is fixed in
 * source, written before the seeded set was scored, and not learned from any document.
 *
 * "midterms" is aliased to "midterm exam" because a multi-percent sentence ("quizzes 10%, midterms 40%") gives
 * the plural as the label of a single percent and the plural names the same item as the singular. Numbered forms
 * ("midterm 1") stay separate. "finals" and "exams" are not aliased: they do not name one item.
 *
 * Numbered midterms share ONE identity, "midterm exam N" (N = 1..4 as digit, roman numeral I-IV, or word one-four),
 * whatever the surface form: "Midterm 1", "Midterm I", "Midterm One", "Midterm #1", "Midterm Exam 1", "Midterm Exam
 * #1" and the ordinal forms "first midterm", "second midterm exam", "third midterm", "fourth midterm" (likewise 2, 3,
 * 4). Each of these names the same item in ordinary usage and the form carries no other meaning, so a document that
 * writes "Midterm I" in one place and "first midterm" in another is describing one exam.
 *
 * "Exam N", "Test N" and "Quiz N" are NOT aliased to "midterm exam N". They keep their own numbered keys with the same
 * number normalisation ("exam 1" for Exam 1, Exam I, Exam One, Exam #1; "test 1"; "quiz 1"). Whether "Exam 1" is the
 * same assessment as "Midterm 1" is a common but unproven equivalence (a course can hold Exam 1 as its first of
 * several exams and also a separate midterm), and wrongly merging them would report a false contradiction, which is
 * worse than a missed one. Different keys never contradict. A bare "midterm" (no number) and a numbered "midterm 1"
 * also stay different identities: that is a difference in precision, never a contradiction.
 *
 * Grade scales are not assessments. A weight whose label is a letter grade ("A", "B+", "Grade A") or a
 * total/cumulative/scale word without an assessment name ("Total", "Cumulative", "Grading scale"), or whose
 * percent is a range or a threshold, never has an identity (see isGradeScaleLabel and isScalePercentText), so
 * it can neither be proposed by the extractor nor contradict anything in the detector.
 */
export const ALIASES: Readonly<Record<string, string>> = {
  'midterm': 'midterm exam',
  'mid term': 'midterm exam',
  'midterm exam': 'midterm exam',
  'mid term exam': 'midterm exam',
  'midterm examination': 'midterm exam',
  'midterm test': 'midterm exam',
  'midterms': 'midterm exam',
  'final': 'final exam',
  'final exam': 'final exam',
  'final examination': 'final exam',
  'final test': 'final exam',
  'quiz': 'quizzes',
  'quizzes': 'quizzes',
  'homework': 'homework',
  'home work': 'homework',
  'homeworks': 'homework',
  'participation': 'participation',
  'class participation': 'participation',
  'presentation': 'presentation',
  'presentations': 'presentation',
  'essay': 'essay',
  'essays': 'essay',
  'proposal': 'project proposal',
  'project proposal': 'project proposal',
};

/** Parentheticals that add instructions, not identity: "Homework (submit online)". Dropped before comparison. */
const INSTRUCTION_PAREN = /\s*\((?:please read|submit online|tentative)\)/gi;
const NUM_TOKEN = 'i{1,3}|iv|\\d{1,2}|one|two|three|four';
const NUMBERED_MIDTERM = new RegExp(`^mid ?term(?: exam| examination| test)? (${NUM_TOKEN})$`);
const ORDINAL_MIDTERM = /^(first|second|third|fourth) mid ?term(?: exam| examination| test)?$/;
const NUMBERED_OTHER = new RegExp(`^(exam|test|quiz) (${NUM_TOKEN})$`);
const ROMAN: Record<string, number> = { i: 1, ii: 2, iii: 3, iv: 4, one: 1, two: 2, three: 3, four: 4, first: 1, second: 2, third: 3, fourth: 4 };

export function normaliseLabel(raw: string): string {
  let s = raw.replace(INSTRUCTION_PAREN, '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim();
  s = s.replace(/^(?:the|a|an) /, '');
  const mid = NUMBERED_MIDTERM.exec(s);
  if (mid) return `midterm exam ${ROMAN[mid[1]] ?? Number(mid[1])}`;
  const ord = ORDINAL_MIDTERM.exec(s);
  if (ord) return `midterm exam ${ROMAN[ord[1]]}`;
  const other = NUMBERED_OTHER.exec(s);
  if (other) return `${other[1]} ${ROMAN[other[2]] ?? Number(other[2])}`;
  return ALIASES[s] ?? s;
}

export interface LabelMention { label: string; start: number; end: number }
// A number after a label: digits, roman I-IV or one-four, optionally after "#". A word number followed by a unit word
// ("exam one week before") is not a label number.
const NUM = '(?:#\\s?)?(?:\\d{1,2}|I{1,3}|IV|(?:one|two|three|four)(?!\\s+(?:weeks?|days?|hours?|months?|minutes?|pages?|questions?|points?|per|times?|attempts?|sessions?)\\b))';
const ASSESS_RE = new RegExp(
  `\\b(?:(?:first|second|third|fourth)\\s+mid-?\\s?term(?:\\s+(?:exam(?:ination)?|test))?\\b` +
    `|mid-?\\s?term(?:\\s+(?:exam(?:ination)?|test))?(?:[\\s-]+${NUM}\\b)?` +
    `|final\\b(?!\\s+(?:grade|grades|mark|marks|score|project|paper|report|presentation))(?:\\s+(?:exam(?:ination)?|test)\\b)?` +
    `|(?:quiz(?:zes)?|exam|test)\\b(?:\\s+${NUM}\\b)?)`,
  'gi',
);

/** Words after a label that make it a topic of discussion, not an assessment: "exam review session", "final meeting". */
const NOT_LABEL_NEXT = /^\s+(?:review|reviews|session|sessions|room|rooms|meeting|meetings|prep|preparation|policy|policies|format|location|locations|hall|schedule|accommodations?|help|study|guide|material|materials|information|info|period|week|weeks|day|lecture|class|discussion|practice|tutorial|results?|solutions?|answers?|grading)\b/i;

/**
 * Whether a regex hit really names an assessment. A bare "final" counts only when it is a clause label
 * (starts the text or a sentence, or ends the clause: "December 16th Final."). "final meeting", "exam review
 * session" and similar are not labels. When in doubt the hit is dropped, which means no candidate, never a guess.
 */
function isLabelUse(text: string, m: RegExpMatchArray): boolean {
  const at = m.index as number;
  const end = at + m[0].length;
  const after = text.slice(end);
  if (NOT_LABEL_NEXT.test(after) && !/^\s+period\s*:/i.test(after)) return false; // "Final exam period: May 7." is a label
  if (/^final$/i.test(m[0])) {
    const before = text.slice(0, at);
    const clauseStart = /^\s*$|[.;:!?]\s+$/.test(before);
    const clauseEnd = /^\s*(?:[.;,:)(]|$)/.test(after) || /^\s+(?:is|will\s+be)\b/i.test(after); // "The final is on May 7."
    return clauseStart || clauseEnd;
  }
  return true;
}

/**
 * Exam-type labels mentioned in free text, in order: midterm (optionally numbered), final, quiz, exam, test.
 * A bare "exam" or "test" is dropped when a more specific label is also present ("Final Exam ... Exam Date").
 */
export function assessmentMentions(text: string): LabelMention[] {
  const all = [...text.matchAll(ASSESS_RE)].filter((m) => isLabelUse(text, m)).map((m) => ({ label: normaliseLabel(m[0]), start: m.index as number, end: (m.index as number) + m[0].length }));
  const specific = all.filter((m) => m.label !== 'exam' && m.label !== 'test');
  return specific.length > 0 ? specific : all;
}

/** Single letter grade, optionally signed and optionally followed by a bare number or an "or above" qualifier: "A", "B+", "C 70", "Grade A". */
const LETTER_LABEL = /^(?:(?:[Ll]etter\s+)?[Gg]rade(?:\s+of)?\s+)?[A-F][+\-\u2212]?(?:\s*[\d\s%.\-\u2013:()=]*|\s+(?:or|and)\s+(?:above|higher|better|below|lower))?$/;
/** Words that make a label a total or a scale row rather than an assessment. */
const SCALE_LABEL_WORDS = /\b(?:total|subtotal|cumulative|overall|sum|scale|cut-?offs?|thresholds?|letter)\b/i;
/** An assessment name inside a label. A prefix match, so plurals are covered. */
export const ASSESSMENT_NAME = /\b(?:quiz|exam|midterm|mid-term|final|homework|home work|assignment|lab|project|presentation|participation|essay|report|test|paper)/i;

/**
 * True when a weight label is a letter grade, or a total/cumulative/scale word with no assessment name next to it.
 * "Lab A" and "Section A" keep their weight: a single letter inside a longer label is a section name, not a grade.
 * "Total quiz" keeps it too, because the label still names an assessment.
 */
export function isGradeScaleLabel(raw: string): boolean {
  const t = raw.replace(/[\s:]+$/, '').trim();
  if (LETTER_LABEL.test(t)) return true;
  return SCALE_LABEL_WORDS.test(t) && !ASSESSMENT_NAME.test(t);
}

const NUMBER_PCT = '\\d+(?:\\.\\d+)?\\s*(?:%|percent)';
/** A percent that is a range ("90-100%", "90% - 100%", "90 to 100%") or a threshold (">= 90%", "90% and above", "at least 90%"). */
const SCALE_PERCENT = new RegExp(
  [
    `\\d+(?:\\.\\d+)?\\s*(?:%|percent)\\s*(?:-|\\u2013|\\u2014|to)\\s*${NUMBER_PCT}`,
    `\\d+(?:\\.\\d+)?(?:-|\\u2013|\\u2014)\\d+(?:\\.\\d+)?\\s*(?:%|percent)`,
    `\\d+(?:\\.\\d+)?\\s+to\\s+${NUMBER_PCT}`,
    `(?:>=|=>|>|<=|=<|<|\\u2265|\\u2264)\\s*${NUMBER_PCT}`,
    `${NUMBER_PCT}\\s*(?:and\\s+(?:above|up|over|higher|more|below|under|lower|less)|or\\s+(?:above|up|over|higher|more|better|below|under|lower|less))`,
    `\\b(?:at\\s+least|at\\s+most|above|below|minimum|min\\.)\\s+${NUMBER_PCT}`,
  ].join('|'),
  'i',
);
export const isScalePercentText = (text: string): boolean => SCALE_PERCENT.test(text.replace(/[\u2010-\u2012\u2212]/g, '-'));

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
 */
export const ALIASES: Readonly<Record<string, string>> = {
  'midterm': 'midterm exam',
  'mid term': 'midterm exam',
  'midterm exam': 'midterm exam',
  'mid term exam': 'midterm exam',
  'midterm examination': 'midterm exam',
  'midterm test': 'midterm exam',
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
const NUMBERED_MIDTERM = /^mid ?term(?: exam| examination| test)? (i{1,3}|iv|\d{1,2})$/;
const ROMAN: Record<string, number> = { i: 1, ii: 2, iii: 3, iv: 4 };

export function normaliseLabel(raw: string): string {
  let s = raw.replace(INSTRUCTION_PAREN, '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim();
  s = s.replace(/^(?:the|a|an) /, '');
  const mid = NUMBERED_MIDTERM.exec(s);
  if (mid) return `midterm exam ${ROMAN[mid[1]] ?? Number(mid[1])}`;
  return ALIASES[s] ?? s;
}

export interface LabelMention { label: string; start: number; end: number }
const NUM = '(?:\\d{1,2}|I{1,3}|IV)';
const ASSESS_RE = new RegExp(
  `\\b(?:mid-?\\s?term(?:\\s+(?:exam(?:ination)?|test))?(?:[\\s-]+${NUM}\\b)?` +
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

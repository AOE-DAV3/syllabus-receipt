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

export function normaliseLabel(raw: string): string {
  let s = raw.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim();
  s = s.replace(/^(?:the|a|an) /, '');
  return ALIASES[s] ?? s;
}

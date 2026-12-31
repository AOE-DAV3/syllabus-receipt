import type { IngestedDoc } from '../ingest/ingest';
import { assessmentMentions, normaliseLabel } from '../contradiction/aliases';
import { parseDate, parseWeight } from '../contradiction/parse';
import type { Candidate } from './extract';

/**
 * Attempted-set rule: which fields count as attempted even when nothing quotable was found.
 *
 * Normal extraction only attempts fields that match a pattern, so a field the document names but never states
 * would vanish from the counts. This module adds one FIELD_ABSENT refusal for each such field, by two rules only,
 * each needing a basis in the document's own structure:
 *
 *  (a) Assessment labels. Every exam-type label the document mentions (midterm, final, quiz; the same vocabulary
 *      the date extractor reads, via assessmentMentions) is checked for a weight and for a due or exam date. If no
 *      candidate of that field type (proposed, verified, refused or contradicted) is about that label, one
 *      FIELD_ABSENT refusal is recorded for the missing field type, with a scope naming the pages searched.
 *      Labels compare by family, so "Midterm 1" and "Midterm 2" are one family "midterm exam", and "Quiz 1" and
 *      "Quizzes" are one family. A weight candidate that carries a label of its own (a grading-table row) already
 *      exists by construction. Such labels outside the exam vocabulary ("Homework") are not date-checked: the date
 *      extractor can never propose a date for them, so claiming a search would be empty.
 *      The bare labels "exam" and "test" name no specific item and get no refusal.
 *  (b) Topics. If a schedule, calendar, outline or course content heading exists and the document produced no topic
 *      candidate at all, one FIELD_ABSENT topic refusal is recorded.
 *
 * A document that never mentions a midterm gets no midterm refusal. Standard fields with no basis in the document
 * (late policy, office hours) are not attempted. A candidate "is about" a label when its proposal quote names that
 * family, or, for an abstention, a line within two lines of it does. Both choices lean towards fewer refusals.
 * FIELD_ABSENT receipts carry value null and null quote, page and line range. Their nearest_line_diagnostic is the
 * first line that mentioned the label (or the schedule heading), a hint and never a source.
 */

const LABEL_NUMBER = /\s+(?:\d{1,2}|i{1,3}|iv)$/;

/** Family key of a normalised label: trailing number dropped, alias applied again. */
function family(label: string): string {
  return normaliseLabel(label.replace(LABEL_NUMBER, ''));
}

interface First { page: number; line: number }

export function absentCandidates(doc: IngestedDoc, found: Candidate[], isScheduleHeading: (text: string) => boolean): Candidate[] {
  const pagesSearched = doc.pages.length;
  const firstSeen = new Map<string, First>();
  const mentionsAt = new Map<string, Set<string>>(); // "page:line" -> family keys mentioned on that line
  const heading: First[] = [];
  for (const p of doc.pages) {
    if (p.text_empty) continue;
    for (const l of p.lines) {
      const keys = new Set<string>();
      for (const m of assessmentMentions(l.text)) {
        const k = family(m.label);
        if (k === 'exam' || k === 'test') continue;
        keys.add(k);
        if (!firstSeen.has(k)) firstSeen.set(k, { page: p.page, line: l.n });
      }
      if (keys.size > 0) mentionsAt.set(`${p.page}:${l.n}`, keys);
      if (isScheduleHeading(l.text)) heading.push({ page: p.page, line: l.n });
    }
  }

  const covered = { assessment_weight: new Set<string>(), due_date: new Set<string>() };
  const near = (c: Candidate): Set<string> => {
    const keys = new Set<string>();
    for (let d = -2; d <= 2; d++) for (const k of mentionsAt.get(`${c.page}:${c.line + d}`) ?? []) keys.add(k);
    return keys;
  };
  for (const c of found) {
    if (c.field_type === 'topic') continue;
    const set = covered[c.field_type];
    if (c.proposal) {
      const q = c.proposal.quote_text ?? '';
      const parsed = c.field_type === 'assessment_weight' ? parseWeight(q) : parseDate(q);
      if (parsed) set.add(family(parsed.label));
      for (const m of assessmentMentions(q)) set.add(family(m.label));
    } else {
      for (const k of near(c)) set.add(k);
    }
  }

  const out: Candidate[] = [];
  const add = (field_type: 'assessment_weight' | 'due_date', key: string, at: First): void => {
    if (covered[field_type].has(key)) return;
    const what = field_type === 'assessment_weight' ? 'a weight' : 'a due or exam date';
    out.push({
      id: `${at.page}:${at.line}:absent:${field_type}:${key}`, field_type, page: at.page, line: at.line,
      abstain: { value: null, reason: 'FIELD_ABSENT', scope: `all ${pagesSearched} pages searched for ${what} near label ${key}; no candidate accepted by the extractor` },
    });
  };
  for (const [key, at] of firstSeen) {
    add('assessment_weight', key, at);
    add('due_date', key, at);
  }
  if (heading.length > 0 && !found.some((c) => c.field_type === 'topic')) {
    const h = heading[0];
    out.push({
      id: `${h.page}:${h.line}:absent:topic`, field_type: 'topic', page: h.page, line: h.line,
      abstain: { value: null, reason: 'FIELD_ABSENT', scope: `all ${pagesSearched} pages searched for week, lecture, class, unit or module topic rows after a schedule heading; none found` },
    });
  }
  return out;
}

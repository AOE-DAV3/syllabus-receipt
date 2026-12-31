/**
 * Date mentions shared by the extractor (to find candidates) and the contradiction parser (to read a
 * verified quote). Three written forms are recognised:
 *   month first   "March 3", "March 3rd", "March 3, 2027", "December 16th , 2025"
 *   day first     "3 March", "3rd March", "3 March 2027"
 *   numeric       "03/03/2026" (only read as a date when day and month cannot be confused, see below)
 * A mention is only text matching. It is never evidence by itself: the verifier still needs the exact span.
 */
const MONTH =
  '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const YEAR_TAIL = '(?:\\s*,\\s*\\d{4}|\\s+\\d{4})?';
/**
 * "Quiz 1 March 3": after a label word, a day-first match followed by another number is skipped so the month-first
 * date wins. The skip applies only there. Elsewhere "due 1 March 5 pm" and "10 March 2 sections" stay day-first.
 * A number followed by am/pm, ":" or "/" is a time or numeric date, never a day.
 */
const ci = (w: string): string => w.replace(/[a-z]/gi, (c) => `[${c.toLowerCase()}${c.toUpperCase()}]`);
const LABEL_WORDS = ['quiz', 'quizzes', 'exam', 'test', 'midterm', 'mid-term', 'final', 'homework', 'hw', 'assignment', 'assign', 'lab', 'project', 'week', 'part', 'chapter', 'session', 'ps'].map(ci).join('|');
const NOT_AFTER_LABEL = `(?<!\\b(?:${LABEL_WORDS}|${ci('problem')}\\s+${ci('set')})\\s+\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH})`;
const NUMBER_NEXT = '\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\b(?!\\s*[:/]|\\s*[AaPp]\\.?[Mm]\\b)';
const SOURCE =
  `\\b(${MONTH})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?${YEAR_TAIL}\\b` +
  `|\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH})\\b(?:${NOT_AFTER_LABEL}|(?!${NUMBER_NEXT}))${YEAR_TAIL}` +
  '|\\b(\\d{1,2})/(\\d{1,2})/(\\d{4})\\b';

export interface DateMention {
  text: string;
  start: number;
  end: number;
  /** 0-based month, or null when a numeric date is ambiguous between day-month and month-day. */
  month: number | null;
  day: number | null;
  year: number | null;
  /**
   * True for a day-first match such as "1 March" directly after a label word ("Quiz 1 March 3", "Exam 1 April").
   * The number may belong to the label, so the date is unreadable and callers must refuse it, never use it.
   */
  labelNumberClash: boolean;
}

const LABEL_WORD_BEFORE = /\b(?:quiz(?:zes)?|exam|test|midterm|mid-term|final|homework|hw|assignment|assign|lab|project|week|part|chapter|session|problem\s+set|ps)\s+$/i;

const monthIndex = (name: string): number => MONTHS.indexOf(name.slice(0, 3).toLowerCase());

export function findDates(text: string): DateMention[] {
  const out: DateMention[] = [];
  for (const m of text.matchAll(new RegExp(SOURCE, 'g'))) {
    const raw = m[0];
    const yearM = /[\s,](\d{4})$/.exec(raw);
    const start = m.index as number;
    let month: number | null = null;
    let day: number | null = null;
    let year: number | null = null;
    if (m[1] !== undefined) {
      month = monthIndex(m[1]);
      day = Number(m[2]);
      year = yearM ? Number(yearM[1]) : null;
    } else if (m[4] !== undefined) {
      month = monthIndex(m[4]);
      day = Number(m[3]);
      year = yearM ? Number(yearM[1]) : null;
    } else {
      const a = Number(m[5]), b = Number(m[6]);
      year = Number(m[7]);
      if (a === b || (b > 12 && a <= 12)) { month = a - 1; day = b; }
      else if (a > 12 && b <= 12) { month = b - 1; day = a; }
      else if (a <= 12 && b <= 12) { month = null; day = null; } // 04/05/2026: day-month or month-day, never guessed
      else continue;
    }
    if (month !== null && (day === null || day < 1 || day > 31)) continue;
    const clash = m[4] !== undefined && LABEL_WORD_BEFORE.test(text.slice(0, start));
    out.push({ text: raw, start, end: start + raw.length, month, day, year, labelNumberClash: clash });
  }
  return out;
}

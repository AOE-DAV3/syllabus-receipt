// Generates SYNTHETIC real-layout fixtures: invented content ("ECE 0000 Fixture Course") that reproduces
// layout traits seen in real syllabus PDFs (repeated header/footer, table cells at separate x positions,
// superscript ordinals drawn as separate smaller raised items, labels and values on separate lines).
// Run: npm run gen:real-layout
import { PDFDocument, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib';
import { mkdirSync, writeFileSync } from 'node:fs';

const BANNER = 'SYNTHETIC FIXTURE - invented content, not a real syllabus';
const HEADER = 'Rev A - Fall 2024 Syllabus: 08/09/2024';
const SIZE = 11;
const SUP_SIZE = 7;
const SUP_RAISE = 4.5;

/** A segment is drawn at an absolute x when given, otherwise right after the previous segment. */
interface Seg { t: string; x?: number; sup?: boolean }
type Row = Seg[];
const s = (t: string, x?: number): Seg => ({ t, x });
const sup = (t: string): Seg => ({ t, sup: true });
const plain = (t: string): Row => [s(t, 50)];

function drawRow(page: PDFPage, font: PDFFont, y: number, row: Row): void {
  let cursor = 50;
  for (const seg of row) {
    const x = seg.x ?? cursor;
    const size = seg.sup ? SUP_SIZE : SIZE;
    if (seg.t !== '') page.drawText(seg.t, { x, y: seg.sup ? y + SUP_RAISE : y, size, font });
    cursor = x + font.widthOfTextAtSize(seg.t, size);
  }
}

async function render(pages: Row[][]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const rows of pages) {
    const page = doc.addPage([612, 792]);
    drawRow(page, font, 760, plain(HEADER));
    rows.forEach((r, i) => drawRow(page, font, 730 - i * 20, r));
    drawRow(page, font, 30, plain(HEADER));
  }
  doc.setTitle(BANNER);
  return doc.save();
}

const multiLayout: Row[][] = [
  [
    plain(BANNER),
    plain('ECE 0000 Fixture Course'),
    plain('Course Information'),
    [s('Instructor', 50), s('Dr. Placeholder', 300)],
    [s('Final Exam', 50)],
    [s('date and time', 50)],
    [s('Exam Date: December 16', 300), sup('th')],
    [s(',', 300)],
    [s('2025', 300)],
    [s('Midterm-I during', 50)],
    [s('class hour October 2', 300), sup('nd')],
    [s('Midterm-II during', 50)],
    [s('class hour November 6', 300), sup('th')],
    [s('Final (classroom)', 50), s('December 16', 300), sup('th'), s(', 2024')],
  ],
  [
    plain('Course Policies'),
    plain('Students are expected to attend class and to submit their own work.'),
    plain('Office hours are by appointment and posted on the course site.'),
    plain('Please consult the schedule on the next page before planning your term'),
  ],
  [
    plain('Examination Dates'),
    [s('Midterm Exam 1 (September 27', 50), sup('th'), s(')')],
    [s('Midterm Exam 2 (November 1', 50), sup('st'), s(')')],
    [s('Final Exam (December 8', 50), sup('th'), s(') (Non-Cumulative)')],
    plain('Section 1'),
    [s('Topic', 50), s('Number of Lectures (Tentative)', 300)],
    [s('1. Crystalline Structures', 50), s('2', 500)],
    [s('2. Defects and Diffusion', 50), s('3', 500)],
    [s('3. Phase Diagrams', 50), s('4', 500)],
    plain('VI. GRADING POLICY'),
    [s('Homework (submit online)', 50), s('10%', 400)],
    [s('Midterm-I', 50), s('30%', 400)],
    [s('Midterm-II', 50), s('30%', 400)],
    [s('Final', 50), s('30%', 400)],
    [s('Total', 50), s('100%', 400)],
  ],
  [
    plain('Grading Notes'),
    plain('Home Work (Please Read): (10%)'),
    plain('Attendance: (0%)'),
    plain('Exams (Please read): (90% = Midterm-I 30%+ Midterm-II 30%+Final 30%)'),
    [s('(October 2', 50), sup('nd'), s(' for Midterm-I; November 6'), sup('th')],
    [s('for Midterm-II; December 16', 50), sup('th'), s(' Final.')],
  ],
];

const formatsLayout: Row[][] = [
  [
    plain(BANNER),
    plain('ECE 0000 Fixture Course, date and weight formats'),
    plain('Grading Breakdown'),
    plain('Homework'),
    plain('10%'),
    plain('Quizzes'),
    plain('20%'),
    plain('Project'),
    plain('30%'),
    plain('Exams'),
    plain('40%'),
  ],
  [
    plain('Dates'),
    plain('Quiz 1 is due March 3.'),
    plain('Project report is due 3rd March.'),
    plain('Lab 2 is due 03/03/2026.'),
    plain('Midterm Exam on March 3'),
    plain('Midterm Exam rescheduled to 4 March'),
    plain('Final Exam 03/03/2026'),
    plain('Final Exam: March 3'),
  ],
];

// Column layout: all labels, then all percents. The extractor must not pair them by position.
const columnLayout: Row[][] = [
  [
    plain(BANNER),
    plain('Grading Breakdown'),
    plain('Homework'),
    plain('Quizzes'),
    plain('10%'),
    plain('20%'),
  ],
];

// Grade scale and total rows next to genuine weights. Mimics a layout where a grading table (weights, a Total row
// and a cumulative row) is followed by a letter-grade scale written in several styles: one line with a range,
// signed letters with one threshold, a letter line then a percent line, and "or above" wording.
const gradeScaleLayout: Row[][] = [
  [
    plain(BANNER),
    plain('ECE 0000 Fixture Course, grade scale'),
    plain('Assessment Weights'),
    [s('Quizzes', 50), s('10%', 400)],
    [s('Midterm', 50), s('40%', 400)],
    [s('Cumulative', 50), s('60%', 400)],
    [s('Final', 50), s('30%', 400)],
    [s('Homework', 50), s('20%', 400)],
    [s('Total', 50), s('100%', 400)],
  ],
  [
    plain('Grading scale'),
    [s('A', 50), s('93-100%', 400)],
    [s('A-', 50), s('90%', 400)],
    [s('B+', 50), s('87%', 400)],
    plain('B'),
    plain('83%'),
    plain('A: 90% and above'),
    plain('C 70% or above'),
    plain('Overall 100%'),
  ],
];

// Multi-percent sentences. Mimics a syllabus that lists every weight in one sentence, writes an exam label in capitals
// with the weight spelled "30 percent" and no colon, states a basis inside a clause, and has a percent with no clear
// label. A sentence of letter-grade cutoffs sits beside them and must produce no weights.
const multiPercentLayout: Row[][] = [
  [
    plain(BANNER),
    plain('ECE 0000 Fixture Course, several percents'),
    plain('FINAL EXAM 30 percent'),
    plain('The course mark is quizzes 10%, midterms 25%, labs 15% and homework 20%.'),
  ],
  [
    plain('Best-of rules: best 4 of 5 quizzes 15%, project 20%, 10% for other work.'),
    plain('The report is worth 5% and the presentation is worth 10%.'),
    plain('Questions are answered during office hours.'),
    plain('Office hours are held twice a week.'),
    plain('Letter grades: A 90%, B 80%, C 70%.'),
  ],
];

// Schedule forms. Mimics a schedule table whose date cell and topic cell sit at separate x positions on one line,
// a numbered lecture list, unit and module headings with text, and exam, holiday and deadline rows that are not topics.
const scheduleLayout: Row[][] = [
  [
    plain(BANNER),
    plain('ECE 0000 Fixture Course, schedule forms'),
    plain('Tentative Schedule'),
    [s('Sep 9', 50), s('Introduction to Signals', 150)],
    [s('Mon Sep 16', 50), s('Linear Systems and Convolution', 150)],
    [s('9/23', 50), s('Fourier Series', 150)],
    [s('Sep 30', 50), s('Midterm Exam 1', 150)],
    [s('Oct 14', 50), s('Thanksgiving holiday, no class', 150)],
    [s('Oct 21', 50), s('Sampling and Aliasing', 150), s('Quiz 2 due', 400)],
    [s('Oct 28 - Nov 1', 50), s('Filter Design', 200)],
    [s('Nov 4', 50), s('Reading Break', 150)],
    [s('Nov 11', 50), s('Z Transforms', 150)],
  ],
  [
    plain('Course Content'),
    plain('1. Heat Transfer Basics'),
    plain('2. Conduction in Solids'),
    plain('3. Final exam review'),
    plain('Lecture 1: Course Overview'),
    plain('Lec 2 - Signals and Systems'),
    plain('Lecture 3'),
    plain('Unit 2: Frequency Analysis'),
    plain('Module 4 - Digital Filters'),
    plain('Chapter 5'),
    plain('Chapter 6: Stability and Feedback.'),
    plain('Grading Policy'),
    plain('1. Students must keep their own notes'),
    [s('Nov 18', 50), s('Policy row after the schedule ended', 150)],
  ],
];

// Assessment tables in column layouts. Mimics course-outline tables whose cells (label, weight, date) sit at separate
// x positions: a same-line table with a header, the same table written as a label block, then a weight block, then a
// date block (and with the weight block first), label/weight/date rows on separate lines, and a two-column weekly
// schedule. Each page uses its own invented labels so pages never contradict each other.
const columnsAssessmentLayout: Row[][] = [
  [
    plain(BANNER),
    plain('ECE 0000 Fixture Course, assessment table with cells on one line'),
    [s('Assessment', 50), s('Weight', 250), s('Due', 400)],
    [s('Quiz 1', 50), s('10%', 250), s('March 3', 400)],
    [s('Midterm Exam', 50), s('30%', 250), s('April 7', 400)],
    [s('Final Exam', 50), s('60%', 250), s('May 5', 400)],
  ],
  [
    plain(BANNER),
    plain('ECE 0000 Fixture Course, label block then weight block then date block'),
    plain('Component'),
    plain('Worth'),
    plain('When'),
    plain('Quiz 3'),
    plain('Test 1'),
    plain('Test 2'),
    plain('10%'),
    plain('20%'),
    plain('70%'),
    plain('June 2'),
    plain('June 9'),
    plain('June 16'),
  ],
  [
    plain(BANNER),
    plain('ECE 0000 Fixture Course, weight block first'),
    plain('15%'),
    plain('25%'),
    plain('60%'),
    plain('Quiz 4'),
    plain('Test 3'),
    plain('Test 4'),
    plain('July 7'),
    plain('July 14'),
    plain('July 21'),
  ],
  [
    plain(BANNER),
    plain('ECE 0000 Fixture Course, one row per three lines'),
    plain('Item'),
    plain('Percent'),
    plain('Date'),
    plain('Quiz 5'),
    plain('5%'),
    plain('August 4'),
    plain('Test 5'),
    plain('35%'),
    plain('August 11'),
    plain('Test 6'),
    plain('60%'),
    plain('August 18'),
  ],
  [
    plain(BANNER),
    plain('ECE 0000 Fixture Course, rows then a date column'),
    [s('Quiz 6', 50), s('10%', 250)],
    [s('Test 7', 50), s('30%', 250)],
    [s('Test 8', 50), s('60%', 250)],
    plain('September 8'),
    plain('September 15'),
    plain('September 22'),
  ],
  [
    plain(BANNER),
    plain('ECE 0000 Fixture Course, two-column weekly schedule'),
    plain('Weekly Schedule'),
    [s('Week 1: Signals and Systems', 50), s('Week 4: Frequency Analysis', 300)],
    [s('Week 2: Linear Systems', 50), s('Week 5: Digital Filters', 300)],
    [s('Week 3: Convolution', 50), s('Week 6: Stability', 300)],
  ],
  [
    plain(BANNER),
    plain('ECE 0000 Fixture Course, two-column weekly schedule, one column after the other'),
    plain('Weekly Schedule'),
    plain('Week 7: Sampling'),
    plain('Week 8: Aliasing'),
    plain('Week 9: Transforms'),
    plain('Week 10: Feedback'),
    plain('Week 11: Control'),
    plain('Week 12: Review of Methods'),
  ],
];

// Date attribution: dates in a middle table cell, dates before the label in prose, number-word, roman, ordinal and
// "#" label forms, a label / percent / date stack, and one row whose quote would reach another label's percent.
const datesLayout: Row[][] = [
  [
    plain(BANNER),
    plain('ECE 0000 Fixture Course'),
    plain('Assessment Dates'),
    [s('Midterm 1', 50), s('Oct 2', 200), s('15%', 300)],
    [s('Midterm Two', 50), s('Nov 6', 200), s('20%', 300)],
    plain('On November 20 the third midterm will be held.'),
    plain('Midterm Exam #4: December 4'),
    plain('Test 1: September 25'),
    plain('Exam 1: October 16'),
    plain('Quiz 2'),
    plain('5%'),
    plain('Oct 30'),
    plain('Quiz 3 5% Homework 20% Nov 13'),
    plain('Final Exam 30% Dec 12'),
  ],
];

// Label and percent on separate lines (mimics a heading-style grading list): a label line then a percent line,
// "LABEL:" then the percent, "Label: 30 percent" on one line, and an all-caps heading section.
const labelWindowLayout: Row[][] = [
  [
    plain(BANNER),
    plain('ECE 0000 Fixture Course'),
    plain('GRADING'),
    plain('FINAL EXAM'),
    plain('30 percent'),
    plain('LABORATORY REPORTS:'),
    plain('20 percent'),
    plain('Project Demo: 15 percent'),
    plain('Participation'),
    plain('10%'),
    plain('QUIZ GRADE'),
    plain('5 percent'),
    plain('Homework'),
    plain(':'),
    plain('20 percent'),
  ],
];

// A label line, another label line, then a percent: the percent belongs to the line directly above it, so the first label gets no weight.
const labelWindowGapLayout: Row[][] = [
  [
    plain(BANNER),
    plain('ECE 0000 Fixture Course'),
    plain('GRADING'),
    plain('FINAL EXAM'),
    plain('MIDTERM EXAM'),
    plain('30 percent'),
  ],
];

// The same label and value stated on several pages (a summary table, then a detail section; mimics a syllabus
// that restates its grading), once twice on one page, and a repeated label with a different value.
const corroborationLayout: Row[][] = [
  [
    plain(BANNER),
    plain('ECE 0000 Fixture Course'),
    plain('GRADING SUMMARY'),
    plain('Final exam: 30 percent'),
    plain('Quiz: 10 percent'),
  ],
  [
    plain('Detail of assessments'),
    plain('Final exam: 30 percent'),
    plain('Quiz: 10 percent'),
    plain('Quiz: 10 percent'),
    plain('Project: 25 percent'),
  ],
  [
    plain('Grading reminder'),
    plain('Final exam: 30 percent'),
    plain('Project: 20 percent'),
  ],
];

// The same percent under two different labels, and a sentence with two different percents.
const corroborationLabelsLayout: Row[][] = [
  [
    plain(BANNER),
    plain('ECE 0000 Fixture Course'),
    plain('GRADING'),
    plain('Quiz: 10 percent'),
    plain('Homework: 10 percent'),
  ],
];

// A component line and a total line under one label (e.g. "Quizzes: 17 percent" and "Quizzes: 37 percent in total"),
// and a plain same-label pair with no marker that is a genuine contradiction. Mimics a syllabus whose grading
// table gives a subtotal that differs from the per-part figure elsewhere.
const componentTotalLayout: Row[][] = [
  [
    plain(BANNER),
    plain('ECE 0000 Fixture Course'),
    plain('GRADING'),
    plain('Quizzes: 17 percent'),
    plain('Homework: 10 percent'),
  ],
  [
    plain('GRADING SUMMARY of components'),
    plain('Quizzes: 37 percent in total'),
    plain('Homework: 15 percent'),
  ],
];

// Schedule tables extracted as separate columns. Mimics course-outline tables where the week cells and the topic cells
// come out as separate blocks of lines (equal counts, same order), as alternating marker and topic lines, or as
// "Week N Topic" on one line without a colon. Page 5 is an assessment table with equal label and percent counts.
const columnScheduleLayout: Row[][] = [
  [
    plain(BANNER),
    plain('ECE 0000 Fixture Course, week block then topic block'),
    plain('Weekly Schedule'),
    plain('Week 1'),
    plain('Week 2'),
    plain('Week 3'),
    plain('Vectors and Spaces'),
    plain('Projection Methods'),
    plain('Orthogonal Bases'),
  ],
  [
    plain(BANNER),
    plain('ECE 0000 Fixture Course, week block with fewer topics'),
    plain('Weekly Schedule'),
    plain('Week 4'),
    plain('Week 5'),
    plain('Week 6'),
    plain('Eigenvalue Problems'),
    plain('Matrix Factoring'),
  ],
  [
    plain(BANNER),
    plain('ECE 0000 Fixture Course, marker and topic on alternating lines'),
    plain('Weekly Schedule'),
    plain('Week 7'),
    plain('Least Squares Fitting'),
    plain('Week 8'),
    plain('Iterative Solvers'),
  ],
  [
    plain(BANNER),
    plain('ECE 0000 Fixture Course, marker and topic on one line'),
    plain('Weekly Schedule'),
    [s('Week 9', 50), s('Sparse Systems', 150)],
    [s('Week 10', 50), s('Error Bounds', 150)],
  ],
  [
    plain(BANNER),
    plain('ECE 0000 Fixture Course, label block and weight block with equal counts'),
    plain('Grading'),
    plain('Lab Test A'),
    plain('Lab Test B'),
    plain('40%'),
    plain('60%'),
  ],
];

// Date rows: a label and its date in adjacent table cells (same line, cells at separate x) or on adjacent lines
// (label line directly followed by a date-only line), plus a block of two labels then two dates.
const dateRowsLayout: Row[][] = [
  [
    plain(BANNER),
    plain('ECE 0000 Fixture Course, date rows'),
    plain('Important Dates'),
    [s('Quiz 3', 50), s('Oct 2', 250)],
    [s('Final Exam', 50), s('Dec 12', 250)],
    plain('Midterm 1'),
    plain('Oct 9'),
    plain('Quiz 4'),
    plain('Nov 6'),
  ],
  [
    plain(BANNER),
    plain('ECE 0000 Fixture Course, date blocks'),
    plain('Make-up Dates'),
    plain('Quiz 7'),
    plain('Quiz 8'),
    plain('Mar 3'),
    plain('Mar 10'),
  ],
];

async function main() {
  mkdirSync('tests/fixtures', { recursive: true });
  const files: [string, Row[][]][] = [
    ['REAL-LAYOUT-SYNTHETIC-syllabus', multiLayout],
    ['REAL-LAYOUT-SYNTHETIC-formats', formatsLayout],
    ['REAL-LAYOUT-SYNTHETIC-columns', columnLayout],
    ['REAL-LAYOUT-SYNTHETIC-gradescale', gradeScaleLayout],
    ['REAL-LAYOUT-SYNTHETIC-multipercent', multiPercentLayout],
    ['REAL-LAYOUT-SYNTHETIC-schedule', scheduleLayout],
    ['REAL-LAYOUT-SYNTHETIC-columns-assessment', columnsAssessmentLayout],
    ['REAL-LAYOUT-SYNTHETIC-column-schedule', columnScheduleLayout],
    ['REAL-LAYOUT-SYNTHETIC-dates', datesLayout],
    ['REAL-LAYOUT-SYNTHETIC-label-window', labelWindowLayout],
    ['REAL-LAYOUT-SYNTHETIC-label-window-gap', labelWindowGapLayout],
    ['REAL-LAYOUT-SYNTHETIC-corroboration', corroborationLayout],
    ['REAL-LAYOUT-SYNTHETIC-corroboration-labels', corroborationLabelsLayout],
    ['REAL-LAYOUT-SYNTHETIC-component-total', componentTotalLayout],
    ['REAL-LAYOUT-SYNTHETIC-date-rows', dateRowsLayout],
  ];
  for (const [name, pages] of files) writeFileSync(`tests/fixtures/${name}.pdf`, await render(pages));
  console.log(`wrote ${files.length} fixtures`);
}
main();

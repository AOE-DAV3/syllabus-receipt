// Generates SEEDED / SYNTHETIC sample PDFs and answer keys. Run: npm run gen:samples
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { mkdirSync, writeFileSync } from 'node:fs';

const LABEL = 'SEEDED / SYNTHETIC - not a real syllabus';
type Page = string[];

interface Contradiction {
  id: string; kind: 'weight' | 'date' | 'topic'; key: string;
  a: Loc; b: Loc;
}
interface Loc { quote: string; page: number; line_range: [number, number] }
interface Decoy { id: string; kind: string; note: string; a: Loc; b: Loc }
interface Refusal { field_type: string; reason: string; note: string }

function find(pages: Page[], quote: string): Loc {
  for (let p = 0; p < pages.length; p++) {
    const i = pages[p].findIndex((l) => l.includes(quote));
    if (i >= 0) return { quote, page: p + 1, line_range: [i + 1, i + 1] };
  }
  throw new Error('quote not found: ' + quote);
}

async function render(pages: Page[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const lines of pages) {
    const page = doc.addPage([612, 792]);
    // Line 1 of every page is the label; body lines follow (numbering counts it).
    lines.forEach((l, i) => page.drawText(l, { x: 50, y: 740 - i * 18, size: 11, font }));
  }
  doc.setTitle(LABEL);
  return doc.save();
}

const withLabel = (body: Page[]): Page[] => body.map((p) => [LABEL, ...p]);

const seededPages = withLabel([
  [
    'Course: SYN 101 Introduction to Synthetic Data',
    'Instructor: Dr. A. Placeholder',
    'Grading overview',
    'Midterm exam is worth 30% of the final grade.',
    'Final exam is worth 40% of the final grade.',
    'Quizzes are worth 10% of the final grade.',
    'Project is worth 20% of the final grade.',
    'Lab reports are worth 15% of the final grade.',
    'Participation is worth 5% of the final grade.',
    'Essay is worth 25% of the final grade.',
    'Homework is worth 10% of the final grade.',
    'Presentation is worth 15% of the final grade.',
  ],
  [
    'Schedule of assessments',
    'Midterm exam is due on March 10, 2027.',
    'Final exam is due on May 5, 2027.',
    'Project proposal is due on February 14, 2027.',
    'Essay is due on April 2, 2027.',
    'Lab report 1 is due on February 21, 2027.',
    'Homework 1 is due on January 31, 2027.',
    'Presentation is due on April 20, 2027.',
    'Quiz 1 is due on February 7, 2027.',
    'Decoy: Poster session is due on April 9.',
    'Decoy: Reading response counts for 5 percent.',
    'Decoy: Journal is worth 10% of the final grade, based on best 8 of 10.',
  ],
  [
    'Weekly topics',
    'Week 3 topic: Sampling methods.',
    'Week 5 topic: Bias and variance.',
    'Week 7 topic: Neural generators.',
    'Week 9 topic: Evaluation metrics.',
    'Week 11 topic: Privacy and leakage.',
    'Week 13 topic: Course review.',
  ],
  [
    'Corrections and addenda (SEEDED conflicts)',
    'Midterm exam is worth 25% of the final grade.',
    'Final exam is worth 35% of the final grade.',
    'Quizzes are worth 15% of the final grade.',
    'Project is worth 25% of the final grade.',
    'Lab reports are worth 20% of the final grade.',
    'Midterm exam is due on March 17, 2027.',
    'Final exam is due on May 12, 2027.',
    'Project proposal is due on February 28, 2027.',
    'Essay is due on April 9, 2027.',
    'Week 3 topic: Bootstrapping.',
    'Week 7 topic: Diffusion models.',
    'Week 11 topic: Fairness audits.',
    'Decoy: Poster session is due on April 9, 2027.',
    'Decoy: Reading response counts for 5 percent of the grade.',
    'Decoy: Journal is worth 10% of the final grade.',
  ],
]);

const pairs: [Contradiction['kind'], string, string, string][] = [
  ['weight', 'midterm_weight', 'Midterm exam is worth 30% of the final grade.', 'Midterm exam is worth 25% of the final grade.'],
  ['weight', 'final_weight', 'Final exam is worth 40% of the final grade.', 'Final exam is worth 35% of the final grade.'],
  ['weight', 'quiz_weight', 'Quizzes are worth 10% of the final grade.', 'Quizzes are worth 15% of the final grade.'],
  ['weight', 'project_weight', 'Project is worth 20% of the final grade.', 'Project is worth 25% of the final grade.'],
  ['weight', 'lab_weight', 'Lab reports are worth 15% of the final grade.', 'Lab reports are worth 20% of the final grade.'],
  ['date', 'midterm_due', 'Midterm exam is due on March 10, 2027.', 'Midterm exam is due on March 17, 2027.'],
  ['date', 'final_due', 'Final exam is due on May 5, 2027.', 'Final exam is due on May 12, 2027.'],
  ['date', 'proposal_due', 'Project proposal is due on February 14, 2027.', 'Project proposal is due on February 28, 2027.'],
  ['date', 'essay_due', 'Essay is due on April 2, 2027.', 'Essay is due on April 9, 2027.'],
  ['topic', 'week3_topic', 'Week 3 topic: Sampling methods.', 'Week 3 topic: Bootstrapping.'],
  ['topic', 'week7_topic', 'Week 7 topic: Neural generators.', 'Week 7 topic: Diffusion models.'],
  ['topic', 'week11_topic', 'Week 11 topic: Privacy and leakage.', 'Week 11 topic: Fairness audits.'],
];

function locate(pages: Page[], q: string, after: number): Loc {
  const l = find(pages.slice(after), q);
  return { ...l, page: l.page + after };
}

const contradictions: Contradiction[] = pairs.map(([kind, key, qa, qb], i) => ({
  id: `C${String(i + 1).padStart(2, '0')}`, kind, key,
  a: locate(seededPages, qa, 0),
  b: locate(seededPages, qb, 3), // conflicting statement lives on page 4
}));

const decoys: Decoy[] = [
  {
    id: 'D01', kind: 'year-less vs year-ful',
    note: 'Same date, one mention omits the year. Must NOT be a contradiction.',
    a: locate(seededPages, 'Poster session is due on April 9.', 0),
    b: locate(seededPages, 'Poster session is due on April 9, 2027.', 3),
  },
  {
    id: 'D02', kind: 'unlabelled vs labelled',
    note: 'Bare percent without grade label vs labelled; must NOT be a contradiction.',
    a: locate(seededPages, 'Reading response counts for 5 percent.', 0),
    b: locate(seededPages, 'Reading response counts for 5 percent of the grade.', 3),
  },
  {
    id: 'D03', kind: 'stated vs unstated basis',
    note: 'One mention states a basis (best 8 of 10), other does not; must NOT be a contradiction.',
    a: locate(seededPages, 'Journal is worth 10% of the final grade, based on best 8 of 10.', 0),
    b: locate(seededPages, 'Journal is worth 10% of the final grade.', 3),
  },
];

const refusals: Refusal[] = [
  { field_type: 'late_policy', reason: 'NOT_FOUND', note: 'No late policy anywhere in the document.' },
  { field_type: 'attendance_policy', reason: 'NOT_FOUND', note: 'No attendance policy in the document.' },
  { field_type: 'office_hours', reason: 'NOT_FOUND', note: 'Office hours never stated.' },
];

const cleanPages = withLabel([
  [
    'Course: SYN 200 Clean Sample Syllabus',
    'Instructor: Dr. B. Example',
    'Midterm exam is worth 40% of the final grade.',
    'Final exam is worth 60% of the final grade.',
    'Midterm exam is due on March 3, 2027.',
    'Final exam is due on May 4, 2027.',
    'Late work loses 10% per day.',
    'Week 1 topic: Introduction.',
    'Week 2 topic: Foundations.',
  ],
]);
const cleanKey = {
  label: LABEL, date_of_rubric: '2026-12-31', file: 'SEEDED-SYNTHETIC-clean-syllabus.pdf',
  fields: [
    ['course_title', 'SYN 200 Clean Sample Syllabus', 'Course: SYN 200 Clean Sample Syllabus'],
    ['instructor', 'Dr. B. Example', 'Instructor: Dr. B. Example'],
    ['midterm_weight', '40%', 'Midterm exam is worth 40% of the final grade.'],
    ['final_weight', '60%', 'Final exam is worth 60% of the final grade.'],
    ['midterm_due', 'March 3, 2027', 'Midterm exam is due on March 3, 2027.'],
    ['final_due', 'May 4, 2027', 'Final exam is due on May 4, 2027.'],
    ['late_policy', '10% per day', 'Late work loses 10% per day.'],
  ].map(([field_type, value, q]) => ({ field_type, value, ...find(cleanPages, q) })),
  refused: [{ field_type: 'attendance_policy', reason: 'NOT_FOUND', note: 'Not stated.' }],
  contradictions: [],
  decoys: [],
};

const seededKey = {
  label: LABEL, date_of_rubric: '2026-12-31', file: 'SEEDED-SYNTHETIC-contradictions.pdf',
  line_numbering: 'Lines are 1-based per page in drawing order; line 1 is the SEEDED / SYNTHETIC label.',
  contradictions, decoys, refused: refusals,
};

async function main() {
  const outs = ['benchmark/seeded', 'public/samples'];
  for (const d of outs) mkdirSync(d, { recursive: true });
  const files: [string, Page[], unknown][] = [
    ['SEEDED-SYNTHETIC-contradictions', seededPages, seededKey],
    ['SEEDED-SYNTHETIC-clean-syllabus', cleanPages, cleanKey],
  ];
  for (const [name, pages, key] of files) {
    const bytes = await render(pages);
    for (const d of outs) {
      writeFileSync(`${d}/${name}.pdf`, bytes);
      writeFileSync(`${d}/${name}.key.json`, JSON.stringify(key, null, 2) + '\n');
    }
  }
  console.log(`contradictions=${contradictions.length} decoys=${decoys.length}`);
}
main();

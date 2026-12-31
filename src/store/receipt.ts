export type Status = 'VERIFIED' | 'REFUSED' | 'CONTRADICTED';

export const REASON_CODES = [
  'NOT_FOUND',
  'AMBIGUOUS',
  'AMBIGUOUS_MATCH',
  'QUOTE_NOT_IN_SOURCE',
  'VALUE_NOT_IN_QUOTE',
  'UNSTATED_BASIS',
  'MISSING_YEAR',
  'UNLABELLED_VALUE',
  'FIELD_ABSENT',
] as const;
export type ReasonCode = (typeof REASON_CODES)[number];

export type LineRange = [number, number];

export interface Evidence {
  value: string;
  quote_text: string;
  page: number;
  line_range: LineRange;
}

export interface VerifiedReceipt extends Evidence {
  field_type: string;
  status: 'VERIFIED';
  /** Set when the proposed page was wrong and the verifier moved it to the true page. */
  reanchored_from?: number;
  /**
   * Other places that state the same label and the same value, each one verified by the verifier on its own.
   * Supporting information only: it never changes the status and the contradiction detector does not read it.
   */
  corroborating_locations?: Array<{ page: number; line_range: LineRange }>;
}

export interface RefusedReceipt {
  field_type: string;
  value: string | null;
  quote_text: null;
  page: null;
  line_range: null;
  status: 'REFUSED';
  reason: ReasonCode;
  search_scope: string;
  /**
   * Where the extractor was looking. A hint for a human, never a source: the verifier did not
   * accept it, so quote_text, page and line_range stay null.
   */
  nearest_line_diagnostic?: NearestLine | null;
}

export interface NearestLine { page: number; line: number; text: string }

export interface ContradictedReceipt extends Evidence {
  field_type: string;
  status: 'CONTRADICTED';
  /** The other side of the contradiction. Both sides are kept, neither is ranked. */
  counterpart: Evidence;
}

export type Receipt = VerifiedReceipt | RefusedReceipt | ContradictedReceipt;

export interface LogEntry {
  seq: number;
  doc_sha256: string;
  receipt: Receipt;
}

/**
 * Comparison-only normalisation. Applied to both quote and source span.
 * Allowed: NFC, whitespace collapse, curly->straight quotes, hyphen variants.
 * Never touched: case, digits, %, month names, spelling.
 */
const SINGLE_QUOTES = /[\u2018\u2019\u201A\u201B\u2032]/g;
const DOUBLE_QUOTES = /[\u201C\u201D\u201E\u201F\u2033]/g;
const HYPHENS = /[\u2010\u2011\u2012\u2013\u2014\u2015\u2212\u00AD]/g;

export function normaliseChar(ch: string): string {
  return ch.replace(SINGLE_QUOTES, "'").replace(DOUBLE_QUOTES, '"').replace(HYPHENS, '-');
}

export function normalise(s: string): string {
  return collapse(normaliseChar(s.normalize('NFC'))).text;
}

/** Collapse whitespace runs to one space and trim, returning for each output char its input index. */
export function collapse(s: string): { text: string; map: number[] } {
  let text = '';
  const map: number[] = [];
  let pendingSpace = -1;
  for (let i = 0; i < s.length; i++) {
    if (/\s/.test(s[i])) {
      if (text !== '' && pendingSpace < 0) pendingSpace = i;
    } else {
      if (pendingSpace >= 0) {
        text += ' ';
        map.push(pendingSpace);
        pendingSpace = -1;
      }
      text += s[i];
      map.push(i);
    }
  }
  return { text, map };
}

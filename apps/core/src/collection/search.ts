/** Text past this is not read. */
export const SEARCH_MAX_CHARS = 200;

/** A text folded to words, in the two readings punctuation allows: `R-Type` is `r type` and `rtype`. */
export interface SearchReadings {
  readonly split: readonly string[];
  readonly joined: readonly string[];
}

/** One word or phrase of what was typed. */
export interface SearchTerm {
  /** A tune has the term when it has any one of these: words side by side, in order. One or two. */
  readonly readings: readonly (readonly string[])[];
  /** The last word matches the start of a word. */
  readonly prefix: boolean;
}

/** What the search box asks for. */
export interface SearchTerms {
  readonly plain: readonly SearchTerm[];
  readonly required: readonly SearchTerm[];
  readonly excluded: readonly SearchTerm[];
  /** The `searchKey` a title must have to be exactly what was typed; '' when only `-` terms were. */
  readonly exact: string;
}

// The letters NFKD leaves whole.
const UNDECOMPOSED: Readonly<Record<string, string>> = {
  ø: 'o',
  æ: 'ae',
  œ: 'oe',
  ß: 'ss',
  ð: 'd',
  þ: 'th',
  ł: 'l',
  đ: 'd',
  ħ: 'h',
};

const SMALL_WORDS: readonly string[] = ['the', 'a', 'of', 'and'];

// A sign, then either a phrase with its closing quote if it has one, or a bare word.
const TYPED = /([+-])?(?:"([^"]*)("?)|(\S+))/g;

function fold(text: string): string {
  return (
    text
      // NFKD makes this accent a space and a mark; typed for an apostrophe, it has to be one.
      .replace(/\u00B4/g, "'")
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/[øæœßðþłđħ]/g, (letter) => UNDECOMPOSED[letter])
  );
}

/** Folds a text to its words, both with punctuation separating them and with it dropped. */
export function searchReadings(text: string): SearchReadings {
  const folded = fold(text);
  return {
    split: folded.split(/[^\p{L}\p{N}]+/u).filter((word) => word !== ''),
    joined: folded
      .split(/[\s_/\\]+/)
      .map((word) => word.replace(/[^\p{L}\p{N}]+/gu, ''))
      .filter((word) => word !== ''),
  };
}

/** Letters and digits alone, folded, run together: two titles are the same title when these are equal. */
export function searchKey(text: string): string {
  return searchReadings(text).split.join('');
}

function unique(terms: readonly SearchTerm[]): SearchTerm[] {
  return [...new Map(terms.map((term) => [JSON.stringify(term), term])).values()];
}

/** Null when the text holds no word: nothing is being searched for. */
export function parseSearch(text: string): SearchTerms | null {
  const box = text.slice(0, SEARCH_MAX_CHARS).replace(/[“”]/g, '"');
  const plain: SearchTerm[] = [];
  const small: SearchTerm[] = [];
  const required: SearchTerm[] = [];
  const excluded: SearchTerm[] = [];
  let exact = '';

  for (const [, sign, phrase, close, word] of box.matchAll(TYPED)) {
    const { split, joined } = searchReadings(phrase ?? word);
    if (split.length === 0) continue;
    const term: SearchTerm = {
      readings: split.join(' ') === joined.join(' ') ? [split] : [split, joined],
      prefix: close !== '"',
    };
    if (sign === '-') {
      excluded.push(term);
      continue;
    }
    exact += split.join('');
    if (sign === '+') required.push(term);
    else if (
      phrase === undefined &&
      term.readings.length === 1 &&
      SMALL_WORDS.includes(split.join(' '))
    )
      small.push(term);
    else plain.push(term);
  }

  // Small words are searched for only when there is nothing else to find a tune by.
  const sought = plain.length > 0 || required.length > 0 ? plain : small;
  if (sought.length === 0 && required.length === 0 && excluded.length === 0) return null;
  return {
    plain: unique(sought),
    required: unique(required),
    excluded: unique(excluded),
    exact,
  };
}

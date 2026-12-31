import { describe, expect, it } from 'vitest';
import { parseSearch, SEARCH_MAX_CHARS, searchKey, searchReadings } from './search.js';
import type { SearchTerm } from './search.js';

/** A term as `r type* | rtype*`: its readings, each starred when the last word is a prefix. */
const show = (term: SearchTerm): string =>
  term.readings.map((words) => words.join(' ') + (term.prefix ? '*' : '')).join(' | ');

function read(text: string) {
  const terms = parseSearch(text);
  return (
    terms && {
      plain: terms.plain.map(show),
      required: terms.required.map(show),
      excluded: terms.excluded.map(show),
      exact: terms.exact,
    }
  );
}

interface Expected {
  plain?: string[];
  required?: string[];
  excluded?: string[];
  exact: string;
}

const CASES: [string, Expected][] = [
  ['comm', { plain: ['comm*'], exact: 'comm' }],
  ['the last ninja', { plain: ['last*', 'ninja*'], exact: 'thelastninja' }],
  ['the the', { plain: ['the*'], exact: 'thethe' }],
  ['+"aces high" -hubbard', { required: ['aces high'], excluded: ['hubbard*'], exact: 'aceshigh' }],
  ['r-type', { plain: ['r type* | rtype*'], exact: 'rtype' }],
  ['"last nin', { plain: ['last nin*'], exact: 'lastnin' }],
  ['-remix', { excluded: ['remix*'], exact: '' }],

  ['the', { plain: ['the*'], exact: 'the' }],
  ['the a', { plain: ['the*', 'a*'], exact: 'thea' }],
  ['the -remix', { plain: ['the*'], excluded: ['remix*'], exact: 'the' }],
  ['the +ninja', { required: ['ninja*'], exact: 'theninja' }],
  ['+the last', { plain: ['last*'], required: ['the*'], exact: 'thelast' }],
  ['-the last', { plain: ['last*'], excluded: ['the*'], exact: 'last' }],
  ['"the" last', { plain: ['the', 'last*'], exact: 'thelast' }],

  ['delta Delta -x -x', { plain: ['delta*'], excluded: ['x*'], exact: 'deltadelta' }],
  ['delta "delta"', { plain: ['delta*', 'delta'], exact: 'deltadelta' }],

  ['“aces high”', { plain: ['aces high'], exact: 'aceshigh' }],
  ['"r-type"', { plain: ['r type | rtype'], exact: 'rtype' }],
  ['-"aces hi', { excluded: ['aces hi*'], exact: '' }],
  ['12" remix', { plain: ['12*', 'remix*'], exact: '12remix' }],
  ['"aces"high', { plain: ['aces', 'high*'], exact: 'aceshigh' }],
  ['++x a+b', { plain: ['a b* | ab*'], required: ['x*'], exact: 'xab' }],
  ['+ - delta', { plain: ['delta*'], exact: 'delta' }],
];

describe('parseSearch', () => {
  it.each(CASES)('reads %j', (typed, expected) => {
    expect(read(typed)).toEqual({ plain: [], required: [], excluded: [], ...expected });
  });

  it.each(['', '+', '-', '""', '+""', '-"', '- -', '?!', '   ', '"?!"'])(
    'searches for nothing with %j',
    (typed) => {
      expect(parseSearch(typed)).toBeNull();
    },
  );

  it('does not read past the limit', () => {
    const full = 'x'.repeat(SEARCH_MAX_CHARS);
    expect(read(`${full}y z`)).toEqual(read(full));
    expect(parseSearch(`${' '.repeat(SEARCH_MAX_CHARS)}delta`)).toBeNull();
  });

  it.each([
    '"""""',
    '+-+-"-',
    '“ ” “',
    '\\\\//__',
    '\u0000\ud800',
    '\u0301\u0301',
    '½ … ﬁ İ 🎵',
    '__proto__ constructor',
    '"'.repeat(1000),
  ])('does not throw on %j', (typed) => {
    expect(() => parseSearch(typed)).not.toThrow();
  });
});

describe('folding', () => {
  it('drops accents and spells out the letters that do not decompose', () => {
    expect(searchReadings('Öörni').split).toEqual(['oorni']);
    expect(searchReadings('Ø Æ Œ ß Ð Þ').split).toEqual(['o', 'ae', 'oe', 'ss', 'd', 'th']);
    expect(searchReadings('Łódź Đ Ħ').split).toEqual(['lodz', 'd', 'h']);
  });

  it('takes an acute accent typed for an apostrophe as one', () => {
    expect(searchReadings('Ninja´s')).toEqual(searchReadings("Ninja's"));
  });

  it('separates or drops punctuation, by the reading', () => {
    expect(searchReadings("The Last Ninja's")).toEqual({
      split: ['the', 'last', 'ninja', 's'],
      joined: ['the', 'last', 'ninjas'],
    });
    expect(searchReadings('Rob_Hubbard / A\\B')).toEqual({
      split: ['rob', 'hubbard', 'a', 'b'],
      joined: ['rob', 'hubbard', 'a', 'b'],
    });
  });

  it('gives one key to titles that differ only in case, accents, spacing and punctuation', () => {
    expect(searchKey("Ninja's")).toBe(searchKey('NINJAS'));
    expect(searchKey('R-Type')).toBe(searchKey('r type'));
  });
});

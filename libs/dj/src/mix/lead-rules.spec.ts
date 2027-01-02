import { describe, expect, it } from 'vitest';
import { askLead, movedLeader, nextLeader, settleLeader, type LeadDeck } from './lead-rules.js';

/** A deck that plays a tune with a beat and follows nothing. */
const deck = (id: string, change: Partial<LeadDeck> = {}): LeadDeck => ({
  deck: id,
  playing: true,
  beat: true,
  follows: false,
  apart: false,
  since: 1,
  ...change,
});

/** What keeps a deck from leading. */
const CANNOT: readonly (readonly [string, Partial<LeadDeck>, string])[] = [
  ['does not play', { playing: false }, 'is not playing'],
  ['has no beat', { beat: false }, 'holds no tune with a beat'],
  ['stands apart', { apart: true }, 'stands apart'],
];

describe.each([true, false])('with auto-lead %s', (autoLead) => {
  it('a lead on a playing deck that can is given', () => {
    const decks = [deck('a'), deck('b')];

    expect(askLead('b', autoLead, decks)).toEqual({ leader: 'b', refused: null });
    expect(settleLeader('b', autoLead, decks)).toBe('b');
  });

  it.each(CANNOT)('a lead on a deck that %s is refused', (_, change, why) => {
    expect(askLead('a', autoLead, [deck('a', change)]).refused).toBe(`deck a ${why}`);
  });

  it('a lead on a deck there is not is refused', () => {
    expect(askLead('z', autoLead, [deck('a')]).refused).toBe('unknown deck z');
  });

  it('the mixer leads while no deck that can plays', () => {
    const decks = CANNOT.map(([id, change]) => deck(id, change));

    expect(askLead(null, autoLead, decks)).toEqual({ leader: null, refused: null });
    expect(settleLeader(null, autoLead, decks)).toBeNull();
    expect(settleLeader('has no beat', autoLead, decks)).toBeNull();
  });
});

describe('with auto-lead on', () => {
  it('a lead for the mixer is refused while a deck that can lead plays', () => {
    expect(askLead(null, true, [deck('a')]).refused).toBe('auto-lead is on and a deck can lead');
  });

  it.each(CANNOT)('a leader that %s gives the lead to the next deck', (_, change) => {
    expect(settleLeader('a', true, [deck('a', change), deck('b')])).toBe('b');
  });

  it('a leader that has gone gives the lead to the next deck', () => {
    expect(settleLeader('gone', true, [deck('a')])).toBe('a');
  });

  it('a deck that can takes the lead from the mixer', () => {
    expect(settleLeader(null, true, [deck('a', { playing: false }), deck('b')])).toBe('b');
  });
});

describe('with auto-lead off', () => {
  it('a lead for the mixer is given while decks play', () => {
    expect(askLead(null, false, [deck('a')])).toEqual({ leader: null, refused: null });
  });

  it.each(CANNOT)('a leader that %s gives the lead to the mixer', (_, change) => {
    expect(settleLeader('a', false, [deck('a', change), deck('b')])).toBeNull();
  });

  it('no deck takes the lead from the mixer', () => {
    expect(settleLeader(null, false, [deck('a')])).toBeNull();
  });
});

describe('the next deck', () => {
  it.each<readonly [string, readonly LeadDeck[], string | null]>([
    ['one that follows first', [deck('a'), deck('b', { follows: true, since: 2 })], 'b'],
    ['then the one playing longest', [deck('a', { since: 5 }), deck('b', { since: 2 })], 'b'],
    [
      'among followers, the one playing longest',
      [deck('a', { follows: true, since: 3 }), deck('b', { follows: true, since: 2 })],
      'b',
    ],
    ['never one that stands apart', [deck('a', { apart: true, follows: true }), deck('b')], 'b'],
    ['never one without a beat', [deck('a', { beat: false, follows: true }), deck('b')], 'b'],
    ['none when no deck can', [deck('a', { playing: false })], null],
  ])('is %s', (_, decks, expected) => {
    expect(nextLeader(decks)).toBe(expected);
  });
});

describe('a hand-over', () => {
  it('takes the lead with the tune', () => {
    const swap = [
      { from: 'a', to: 'b' },
      { from: 'b', to: 'a' },
    ];

    expect(movedLeader('a', swap)).toBe('b');
    expect(movedLeader('c', swap)).toBe('c');
    expect(movedLeader(null, swap)).toBeNull();
  });
});

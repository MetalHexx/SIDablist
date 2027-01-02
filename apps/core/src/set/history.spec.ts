import { describe, expect, it } from 'vitest';
import { addDeck, addTrack, removeDeck, renameTrack } from './edits.js';
import { HISTORY_LIMIT, noteEdit, redoStep, undoStep, type History } from './history.js';
import { newSet } from './start.js';
import type { Arrangement } from './types.js';

let ids = 0;
const newId = (): string => `id${(ids += 1)}`;

const NONE: History = { past: [], future: [] };

const EDITS: readonly ((a: Arrangement) => Arrangement)[] = [
  (a) => addDeck(a, null, newId),
  (a) => addTrack(a, a.decks[0].id, newId),
  (a) => renameTrack(a, a.decks[0].tracks[0].id, 'Bass'),
  (a) => removeDeck(a, a.decks[1].id),
];

function edited(): { states: Arrangement[]; history: History } {
  const states = [newSet([], newId).arranged];
  let history = NONE;
  for (const edit of EDITS) {
    history = noteEdit(history, states[states.length - 1]);
    states.push(edit(states[states.length - 1]));
  }
  return { states, history };
}

describe('history', () => {
  it('steps back to the first and forward to the last', () => {
    const { states, history } = edited();
    let step = { arranged: states[states.length - 1], history };
    for (let i = states.length - 2; i >= 0; i -= 1) {
      step = undoStep(step.history, step.arranged)!;
      expect(step.arranged).toBe(states[i]);
    }
    expect(undoStep(step.history, step.arranged)).toBeNull();
    for (let i = 1; i < states.length; i += 1) {
      step = redoStep(step.history, step.arranged)!;
      expect(step.arranged).toBe(states[i]);
    }
    expect(redoStep(step.history, step.arranged)).toBeNull();
  });

  it('drops what was undone at a new edit', () => {
    const { states, history } = edited();
    const back = undoStep(history, states[states.length - 1])!;
    const noted = noteEdit(back.history, back.arranged);
    expect(redoStep(noted, addDeck(back.arranged, null, newId))).toBeNull();
    expect(noted.past.at(-1)).toBe(back.arranged);
  });

  it('keeps only so many steps back', () => {
    const states = Array.from({ length: HISTORY_LIMIT + 2 }, () => newSet([], newId).arranged);
    const history = states.reduce(noteEdit, NONE);
    expect(history.past).toHaveLength(HISTORY_LIMIT);
    expect(history.past[0]).toBe(states[2]);
  });
});

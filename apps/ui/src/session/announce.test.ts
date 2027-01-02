import type { SessionSnapshot } from '@live-sid/core/session';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { announce } from './announce.js';
import { mix } from './fixtures/blueprint.js';
import { scriptedApp } from './fixtures/scripted-app.js';

/** Lets every message in flight arrive, and what it sets off. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

let app: ReturnType<typeof scriptedApp>;

/** Deck 1 plays Commando and leads, deck 2 plays Cybernoid with R-Type waiting. */
beforeEach(async () => {
  app = scriptedApp(mix());
  await settle();
});

afterEach(() => app.core.dispose());

/** What is said of what `act` changes. */
async function saidOf(act: () => void): Promise<string> {
  const before: SessionSnapshot = app.core.session.getSnapshot();
  act();
  await settle();
  return announce(before, app.core.session.getSnapshot());
}

describe('announce', () => {
  it('says which clip started and which it stopped', async () => {
    expect(await saidOf(() => app.playback.reachLine())).toBe('R-Type started. Cybernoid stopped.');
  });

  it('says who takes the lead, a deck by its number', async () => {
    const [, second] = app.core.session.getSnapshot().set.arranged.decks;
    expect(await saidOf(() => app.playback.say({ lead: second!.id }))).toBe('Deck 2 leads.');
  });

  it('says every clip that stopped, and that the mixer leads', async () => {
    expect(await saidOf(() => app.core.session.use('app/stop'))).toBe(
      'Commando stopped. Cybernoid stopped. The mixer leads.',
    );
  });

  it('names a clip that was deleted while it played', async () => {
    const { session } = app.core;
    const [first] = session.getSnapshot().set.arranged.decks[0]!.tracks;
    session.select({ track: first!.id, row: 0 });
    expect(await saidOf(() => session.act('edit.delete'))).toContain('Commando stopped.');
  });

  it('is silent when nothing started, stopped or took the lead', async () => {
    expect(await saidOf(() => app.core.session.act('grid.down'))).toBe('');
  });

  it('says nothing of the set that has just arrived', () => {
    const now = app.core.session.getSnapshot();
    expect(announce({ ...now, ready: false }, now)).toBe('');
  });
});

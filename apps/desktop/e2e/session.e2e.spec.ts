import type { Page } from 'playwright';
import { afterEach, describe, expect, it } from 'vitest';
import { beatSid } from './fixtures/beat-sid.js';
import { PATIENT, tuneTable } from './library.js';
import {
  awaitFocus,
  awaitTunes,
  cell,
  chooseWait,
  clipNames,
  control,
  deckFoot,
  drag,
  fill,
  grid,
  MOD,
  openSession,
  paused,
  playing,
  readSet,
  recordWaiting,
  slotPlay,
  trackHeader,
  tuneRow,
  waitedFor,
  waiting,
  type OpenSession,
} from './session.js';
import { killAndAwaitRefork } from './utility-processes.js';

const OUTPUTS = ['Left SID', 'Right SID'];
/** What a repeating `beatSid` of 12 frames has left at its start: 768 play calls of PAL. */
const WHOLE_TURN = '−0:15';

const alpha = beatSid('Alpha', { frames: 12 });
const bravo = beatSid('Bravo', { frames: 11 });
const charlie = beatSid('Charlie', { frames: 10 });

/** The tune with a second subtune, which plays what the first does. */
function withTwoSubtunes(tune: Uint8Array): Uint8Array {
  const bytes = tune.slice();
  new DataView(bytes.buffer).setUint16(14, 2);
  return bytes;
}

const tenths = (bpm: number): number => Math.round(bpm * 10) / 10;

const mixBpm = async (page: Page): Promise<number> => tenths((await readSet(page)).bpm);

/** The tempo each deck's foot shows. */
const deckTempos = (page: Page, session: OpenSession): Promise<string[]> =>
  Promise.all(
    session.decks.map(({ id }) =>
      deckFoot(page, id).getByRole('status', { name: 'Tempo' }).innerText(),
    ),
  );

const buttonName = (page: Page, track: string, row: number): Promise<string | null> =>
  slotPlay(page, track, row).getAttribute('aria-label');

describe('a session', () => {
  let session: OpenSession | undefined;
  afterEach(async () => {
    await session?.close();
    session = undefined;
  });

  it('launches in time, keeps the set’s BPM, and cancels a launch that waits', async () => {
    session = await openSession(OUTPUTS, {
      Alpha: alpha,
      Bravo: bravo,
      Charlie: withTwoSubtunes(charlie),
    });
    const { page } = session;
    const [left, right] = session.decks;

    await fill(page, left!.track, 0, 'Alpha');
    await drag(page, tuneRow(page, 'Bravo'), cell(page, right!.track, 0));
    await tuneRow(page, 'Charlie').click();
    await page.keyboard.press('+');
    const secondSubtune = tuneTable(page).locator('[role="row"][aria-level="2"]').nth(1);
    await secondSubtune.waitFor();
    await drag(page, secondSubtune, cell(page, left!.track, 1));
    await expect
      .poll(() => clipNames(page))
      .toEqual([[{ 0: 'Alpha', 1: 'Charlie · 2' }], [{ 0: 'Bravo' }]]);
    await awaitTunes(page, 3);

    // With nothing playing there is no line to wait for, however long the wait: a poll gives up
    // well inside four bars. The first launch brings its tempo; the second waits for a line.
    await chooseWait(page, 4, 16);
    await slotPlay(page, left!.track, 0).click();
    await expect.poll(() => playing(page)).toEqual([['Alpha'], []]);
    await expect.poll(() => mixBpm(page)).toBe(125.3);
    await expect.poll(async () => tenths((await readSet(page)).setBpm)).toBe(125.3);
    await chooseWait(page, 1, 1);
    await recordWaiting(page);
    await slotPlay(page, right!.track, 0).click();
    await expect.poll(() => playing(page), PATIENT).toEqual([['Alpha'], ['Bravo']]);
    await expect.poll(() => waitedFor(page)).toContain('Bravo');

    await control(page, { of: 'mixer', control: 'bpm' }).click();
    await page.keyboard.type('130');
    await page.keyboard.press('Enter');
    await expect.poll(() => mixBpm(page)).toBe(130);
    await expect.poll(async () => (await readSet(page)).setBpm).toBe(130);
    await expect.poll(() => deckTempos(page, session!)).toEqual(['130.0BPM', '130.0BPM']);

    await expect.poll(async () => (await readSet(page)).lead).toBe(0);
    const master = control(page, { of: 'deck', deck: right!.id, control: 'master' });
    await master.click();
    await expect.poll(async () => (await readSet(page)).lead).toBe(1);
    await expect.poll(() => master.getAttribute('aria-pressed')).toBe('true');

    await control(page, { of: 'deck', deck: left!.id, control: 'half' }).click();
    await expect.poll(() => deckTempos(page, session!)).toEqual(['65.0BPM', '130.0BPM']);
    await expect.poll(() => mixBpm(page)).toBe(130);

    const stopAll = page.getByRole('button', { name: 'Stop all' });
    await stopAll.click();
    await expect.poll(() => playing(page)).toEqual([[], []]);
    await control(page, { of: 'row', row: 0, control: 'launch' }).click();
    await expect.poll(() => playing(page), PATIENT).toEqual([['Alpha'], ['Bravo']]);

    // Silence again starts at once, and four bars from a beat that has only just started leave time
    // to think better of the second launch.
    await stopAll.click();
    await expect.poll(() => playing(page)).toEqual([[], []]);
    await chooseWait(page, 4, 16);
    await slotPlay(page, left!.track, 0).click();
    await expect.poll(() => playing(page)).toEqual([['Alpha'], []]);
    await slotPlay(page, right!.track, 0).click();
    await expect.poll(() => waiting(page)).toEqual([[], ['Bravo']]);
    await expect.poll(() => buttonName(page, right!.track, 0)).toBe('Cancel launch');
    await slotPlay(page, right!.track, 0).click();
    await expect.poll(() => waiting(page)).toEqual([[], []]);
    await expect.poll(() => buttonName(page, right!.track, 0)).toBe('Launch');
    await expect.poll(() => playing(page)).toEqual([['Alpha'], []]);
  });

  it('rearranges the set while it plays, and undoes it', async () => {
    session = await openSession(OUTPUTS, { Alpha: alpha, Bravo: bravo, Charlie: charlie });
    const { page } = session;
    const [left, right] = session.decks;
    const a = left!.track;
    const b = right!.track;
    const selected = async (): Promise<readonly string[]> => (await readSet(page)).selected;

    await fill(page, a, 0, 'Alpha');
    await fill(page, a, 1, 'Bravo');
    await fill(page, b, 0, 'Charlie');

    await cell(page, a, 0).click();
    await cell(page, a, 1).click({ modifiers: ['Shift'] });
    await expect.poll(selected).toEqual([`${a}/0`, `${a}/1`]);
    await cell(page, b, 0).click({ modifiers: [MOD] });
    await expect.poll(selected).toEqual([`${a}/0`, `${a}/1`, `${b}/0`]);
    await cell(page, b, 0).click({ modifiers: [MOD] });
    await expect.poll(selected).toEqual([`${a}/0`, `${a}/1`]);

    await drag(page, cell(page, a, 0), cell(page, a, 3));
    await expect
      .poll(() => clipNames(page))
      .toEqual([[{ 3: 'Alpha', 4: 'Bravo' }], [{ 0: 'Charlie' }]]);
    await drag(page, cell(page, a, 3), cell(page, a, 0), { copy: true });
    await expect
      .poll(() => clipNames(page))
      .toEqual([[{ 0: 'Alpha', 1: 'Bravo', 3: 'Alpha', 4: 'Bravo' }], [{ 0: 'Charlie' }]]);
    const ids = (await readSet(page)).decks.flatMap((deck) =>
      deck.tracks.flatMap((track) => Object.values(track.clips).map((clip) => clip.id)),
    );
    expect(new Set(ids).size).toBe(5);

    await chooseWait(page, 0, 0);
    await slotPlay(page, b, 0).click();
    await expect.poll(() => playing(page)).toEqual([[], ['Charlie']]);
    await slotPlay(page, a, 0).click();
    await expect.poll(() => playing(page)).toEqual([['Alpha'], ['Charlie']]);
    const playingIds = async (): Promise<readonly (readonly string[])[]> =>
      (await readSet(page)).decks.map((deck) => deck.playingIds);
    const [[alphaClip]] = (await playingIds()) as [[string], [string]];

    // The clip that plays goes on playing on the other deck, and takes it over.
    await drag(page, cell(page, a, 0), cell(page, b, 2));
    await expect.poll(playingIds).toEqual([[], [alphaClip]]);
    await expect
      .poll(() => clipNames(page))
      .toEqual([[{ 1: 'Bravo', 3: 'Alpha', 4: 'Bravo' }], [{ 0: 'Charlie', 2: 'Alpha' }]]);

    await page.keyboard.press(`${MOD}+KeyZ`);
    await expect.poll(playingIds).toEqual([[alphaClip], []]);
    await expect
      .poll(() => clipNames(page))
      .toEqual([[{ 0: 'Alpha', 1: 'Bravo', 3: 'Alpha', 4: 'Bravo' }], [{ 0: 'Charlie' }]]);

    await cell(page, a, 0).click();
    await page.keyboard.press(`${MOD}+KeyX`);
    await expect.poll(() => playing(page)).toEqual([[], []]);
    await expect
      .poll(() => clipNames(page))
      .toEqual([[{ 1: 'Bravo', 3: 'Alpha', 4: 'Bravo' }], [{ 0: 'Charlie' }]]);
    await page.keyboard.press(`${MOD}+KeyZ`);
    await expect
      .poll(() => clipNames(page))
      .toEqual([[{ 0: 'Alpha', 1: 'Bravo', 3: 'Alpha', 4: 'Bravo' }], [{ 0: 'Charlie' }]]);
    // Playback takes what it is sent in order: once this is heard, so has the undo been.
    await slotPlay(page, b, 0).click();
    await expect.poll(() => playing(page)).toEqual([[], ['Charlie']]);

    await cell(page, a, 1).click({ button: 'right' });
    await page.getByRole('menu', { name: 'Clip' }).locator('[data-swatch="40"]').click();
    await expect
      .poll(async () => (await readSet(page)).decks[0]?.tracks[0]?.clips['1']?.color)
      .toBe(40);

    await trackHeader(page, b).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    const name = page.getByRole('textbox', { name: 'Track name' });
    await name.fill('Drums');
    await name.press('Enter');
    await expect.poll(async () => (await readSet(page)).decks[1]?.tracks[0]?.name).toBe('Drums');
    await expect.poll(() => trackHeader(page, b).innerText()).toContain('Drums');
  });

  it('is played from the keyboard alone', async () => {
    session = await openSession([...OUTPUTS, 'Spare SID'], { Alpha: alpha, Bravo: bravo });
    const { page } = session;
    const [left, middle] = session.decks;
    const cursor = async (): Promise<unknown> => (await readSet(page)).cursor;
    const onSlot = (track: string): object => ({ at: 'slot', track, row: 0 });

    await page.keyboard.press('Alt+Digit5');
    await awaitFocus(tuneRow(page, 'Alpha'));
    await page.keyboard.press('Enter');
    await expect.poll(() => clipNames(page)).toEqual([[{ 0: 'Alpha' }], [{}], [{}]]);
    await page.keyboard.press('Alt+Digit1');
    await awaitFocus(grid(page));
    await page.keyboard.press('ArrowRight');
    await expect.poll(cursor).toEqual(onSlot(middle!.track));
    await page.keyboard.press('Alt+Digit5');
    await awaitFocus(tuneRow(page, 'Alpha'));
    await page.keyboard.press('ArrowDown');
    await awaitFocus(tuneRow(page, 'Bravo'));
    await page.keyboard.press('Enter');
    await expect.poll(() => clipNames(page)).toEqual([[{ 0: 'Alpha' }], [{ 0: 'Bravo' }], [{}]]);
    await page.keyboard.press('Alt+Digit1');
    await awaitFocus(grid(page));
    await awaitTunes(page, 2);

    const both = [['Alpha'], ['Bravo'], []];
    const silent = [[], [], []];
    await page.keyboard.press(`${MOD}+Digit8`);
    await expect.poll(async () => (await readSet(page)).launchWait).toBe(1);
    await page.keyboard.press('ArrowLeft');
    await expect.poll(cursor).toEqual(onSlot(left!.track));
    await page.keyboard.press('Enter');
    await expect.poll(() => playing(page)).toEqual([['Alpha'], [], []]);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Shift+Enter');
    await expect.poll(() => playing(page)).toEqual(both);

    const time = deckFoot(page, middle!.id).getByRole('status', { name: 'Time' });
    await expect.poll(() => time.innerText(), PATIENT).not.toBe(WHOLE_TURN);
    await page.keyboard.press('KeyP');
    await expect.poll(() => paused(page)).toEqual([[], ['Bravo'], []]);
    await page.keyboard.press('Shift+KeyP');
    await expect.poll(() => time.innerText()).toBe(WHOLE_TURN);
    await expect.poll(() => paused(page)).toEqual([[], ['Bravo'], []]);
    await page.keyboard.press('KeyP');
    await expect.poll(() => playing(page)).toEqual(both);

    const muted = async (): Promise<boolean[]> =>
      (await readSet(page)).decks.map((deck) => deck.muted);
    await page.keyboard.press('F1');
    await expect.poll(muted).toEqual([true, false, false]);
    await page.keyboard.press('Digit0');
    await expect.poll(muted).toEqual([true, true, false]);

    await page.keyboard.press('Space');
    await expect.poll(() => playing(page)).toEqual(silent);
    await page.keyboard.press('Space');
    await expect.poll(() => playing(page), PATIENT).toEqual(both);
    await page.keyboard.press('Shift+Space');
    await expect.poll(() => playing(page)).toEqual(silent);
    await page.keyboard.press('Shift+Space');
    await expect.poll(() => playing(page), PATIENT).toEqual(both);

    const middleTracks = async (): Promise<boolean[]> =>
      (await readSet(page)).decks[1]!.tracks.map((track) => track.folded);
    await page.keyboard.press('KeyU');
    await expect.poll(middleTracks).toEqual([true]);
    await page.keyboard.press('KeyU');
    await expect.poll(middleTracks).toEqual([false]);
    await page.keyboard.press(`${MOD}+KeyT`);
    await expect.poll(middleTracks).toEqual([false, false]);
    await page.keyboard.press('Shift+F10');
    const menu = page.getByRole('menu', { name: 'Track' });
    await awaitFocus(menu);
    await page.keyboard.press('End');
    await awaitFocus(menu.getByRole('menuitem', { name: 'Delete' }));
    await page.keyboard.press('Enter');
    await expect.poll(middleTracks).toEqual([false]);

    // The third deck goes, which frees its device for the first.
    await awaitFocus(grid(page));
    await expect.poll(cursor).toEqual({ at: 'deck', deck: middle!.id });
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Delete');
    await expect.poll(async () => (await readSet(page)).decks.length).toBe(2);
    await expect.poll(() => playing(page)).toEqual([['Alpha'], ['Bravo']]);
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowUp');
    await expect.poll(cursor).toEqual({ at: 'deck-control', deck: left!.id, control: 'device' });
    const list = control(page, { of: 'deck', deck: left!.id, control: 'device' });
    await awaitFocus(list);
    await page.keyboard.press('Enter');
    await expect.poll(() => list.evaluate((select) => select.matches(':open'))).toBe(true);
    await awaitFocus(list.getByRole('option', { name: 'Left SID' }));
    // The middle deck's device is taken, and passed over.
    await page.keyboard.press('ArrowDown');
    await awaitFocus(list.getByRole('option', { name: 'Spare SID' }));
    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    await expect.poll(() => playing(page)).toEqual([[], []]);
    await expect
      .poll(async () => (await readSet(page)).decks.map((deck) => deck.device))
      .toEqual(['Spare SID', 'Right SID']);
  });

  it('survives an output going and playback dying', async () => {
    session = await openSession(OUTPUTS, { Alpha: alpha, Bravo: bravo });
    const { app, page } = session;
    const [left, right] = session.decks;

    await fill(page, left!.track, 0, 'Alpha');
    await fill(page, right!.track, 0, 'Bravo');
    await awaitTunes(page, 2);
    await control(page, { of: 'row', row: 0, control: 'launch' }).click();
    await expect.poll(() => playing(page), PATIENT).toEqual([['Alpha'], ['Bravo']]);
    const { arranged } = await readSet(page);

    // The fake outputs cannot be unplugged: switching the device off lets its output go.
    await page.keyboard.press(`${MOD}+Comma`);
    await page.getByRole('navigation', { name: 'Settings sections' }).getByText('Devices').click();
    await page.getByRole('switch', { name: 'Right SID' }).click();
    await page.keyboard.press('Escape');
    await expect
      .poll(async () => (await readSet(page)).decks.map((deck) => deck.output))
      .toEqual(['ready', 'missing']);
    await expect.poll(() => playing(page)).toEqual([['Alpha'], []]);
    const rightList = control(page, { of: 'deck', deck: right!.id, control: 'device' });
    await expect
      .poll(() =>
        rightList.evaluate((select) => select.closest('[data-tone]')?.getAttribute('data-tone')),
      )
      .toBe('missing');
    await expect.poll(async () => (await readSet(page)).arranged).toBe(arranged);

    await killAndAwaitRefork(app, ['live-sid-playback']);
    // Until the new playback is linked, the page still shows what the old one reported.
    await expect.poll(() => playing(page), PATIENT).toEqual([[], []]);
    await expect.poll(() => paused(page)).toEqual([[], []]);
    await expect.poll(() => waiting(page)).toEqual([[], []]);
    await expect.poll(() => buttonName(page, left!.track, 0)).toBe('Launch');
    await expect.poll(async () => (await readSet(page)).arranged).toBe(arranged);

    await expect.poll(async () => (await readSet(page)).decks[0]?.output, PATIENT).toBe('ready');
    await slotPlay(page, left!.track, 0).click();
    await expect.poll(() => playing(page), PATIENT).toEqual([['Alpha'], []]);
  });
});

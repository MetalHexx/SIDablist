/**
 * What the Session View specs share: a launch with a deck for each output, the set as the page
 * has it, the places on the grid, and what a DJ does to them.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { controlName, type ControlRef, type Session } from '@live-sid/core/session';
import type { ElectronApplication, Locator, Page } from 'playwright';
import { expect } from 'vitest';
import { launchApp } from './launch.js';
import { addFolder, PATIENT, tableRows, tuneTable } from './library.js';

export const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
/** Held while dragging, it copies. */
const COPY_KEY = process.platform === 'darwin' ? 'Alt' : 'Control';

export interface ClipView {
  readonly id: string;
  readonly name: string;
  readonly color: number;
}

export interface DeckView {
  readonly id: string;
  /** The name of its device, or null with none. */
  readonly device: string | null;
  readonly output: 'none' | 'missing' | 'ready';
  /** As heard: the names of what plays, is paused and waits, and the ids of what plays. */
  readonly playing: readonly string[];
  readonly playingIds: readonly string[];
  readonly paused: readonly string[];
  readonly waiting: readonly string[];
  readonly muted: boolean;
  readonly tracks: readonly {
    readonly id: string;
    readonly name: string;
    readonly folded: boolean;
    /** By row. */
    readonly clips: Readonly<Record<string, ClipView>>;
  }[];
}

/** The session's snapshot, cut down to what the specs ask about. */
export interface SetView {
  readonly ready: boolean;
  /** What playback says the mix runs at, and what the set keeps. */
  readonly bpm: number;
  readonly setBpm: number;
  /** The place of the deck that leads, from 0; null for the mixer. */
  readonly lead: number | null;
  readonly launchWait: number;
  readonly cursor: Readonly<Record<string, unknown>>;
  /** Each selected slot as `<track id>/<row>`. */
  readonly selected: readonly string[];
  readonly decks: readonly DeckView[];
  readonly tunes: readonly string[];
  /** The arrangement whole, as text. */
  readonly arranged: string;
}

interface DevSession {
  readonly __liveSidDev: { readonly session: Session };
  /** The names `recordWaiting` has seen waiting. */
  waitedFor?: Set<string>;
}

export const readSet = (page: Page): Promise<SetView> =>
  page.evaluate(() => {
    const { session } = (globalThis as unknown as DevSession).__liveSidDev;
    const { ready, set, selection, engine, tunes } = session.getSnapshot();
    const { decks } = set.arranged;
    const names = new Map(
      decks.flatMap((deck) =>
        deck.tracks.flatMap((track) =>
          Object.values(track.clips).map((clip) => [clip.id, clip.name] as const),
        ),
      ),
    );
    const nameOf = ({ id }: { id: string }): string => names.get(id) ?? id;
    const lead = decks.findIndex((deck) => deck.id === engine.lead);
    return {
      ready,
      bpm: engine.bpm,
      setBpm: set.played.bpm,
      lead: lead === -1 ? null : lead,
      launchWait: set.played.launchWait,
      cursor: { ...selection.cursor },
      selected: selection.slots.map((slot) => `${slot.track}/${slot.row}`),
      decks: decks.map((deck) => {
        const heard = engine.decks.find((d) => d.id === deck.id);
        const playing = heard?.clips.filter((clip) => clip.status === 'playing') ?? [];
        return {
          id: deck.id,
          device: deck.device?.name ?? null,
          output: heard?.output ?? 'none',
          playing: playing.map(nameOf),
          playingIds: playing.map((clip) => clip.id),
          paused: heard?.clips.filter((clip) => clip.status === 'paused').map(nameOf) ?? [],
          waiting: heard?.waiting.map(nameOf) ?? [],
          muted: set.played.decks[deck.id]?.muted ?? false,
          tracks: deck.tracks.map((track) => ({
            id: track.id,
            name: track.name,
            folded: track.folded,
            clips: Object.fromEntries(
              Object.entries(track.clips).map(([row, { id, name, color }]) => [
                row,
                { id, name, color },
              ]),
            ),
          })),
        };
      }),
      tunes: Object.values(tunes).map((tune) => tune.status),
      arranged: JSON.stringify(set.arranged),
    };
  });

/** What each deck is heard to play, left to right. */
export const playing = async (page: Page): Promise<readonly (readonly string[])[]> =>
  (await readSet(page)).decks.map((deck) => deck.playing);

export const paused = async (page: Page): Promise<readonly (readonly string[])[]> =>
  (await readSet(page)).decks.map((deck) => deck.paused);

export const waiting = async (page: Page): Promise<readonly (readonly string[])[]> =>
  (await readSet(page)).decks.map((deck) => deck.waiting);

/** Every deck's tracks, each as the names of its clips by row. */
export const clipNames = async (page: Page): Promise<Record<string, string>[][]> =>
  (await readSet(page)).decks.map((deck) =>
    deck.tracks.map((track) =>
      Object.fromEntries(Object.entries(track.clips).map(([row, clip]) => [row, clip.name])),
    ),
  );

/** Notes every clip reported waiting for a line from now on: a near line is over in a moment. */
export const recordWaiting = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const dev = globalThis as unknown as DevSession;
    const { session } = dev.__liveSidDev;
    const seen = new Set<string>();
    dev.waitedFor = seen;
    session.subscribe(() => {
      const { engine, set } = session.getSnapshot();
      const waits = new Set(
        engine.decks.flatMap((deck) =>
          deck.waiting.filter((clip) => clip.until === 'line').map((clip) => clip.id),
        ),
      );
      for (const deck of set.arranged.decks) {
        for (const track of deck.tracks) {
          for (const clip of Object.values(track.clips)) {
            if (waits.has(clip.id)) seen.add(clip.name);
          }
        }
      }
    });
  });

export const waitedFor = (page: Page): Promise<string[]> =>
  page.evaluate(() => [...((globalThis as unknown as DevSession).waitedFor ?? [])]);

export const grid = (page: Page): Locator => page.getByRole('grid', { name: 'Session' });

export const control = (page: Page, ref: ControlRef): Locator =>
  page.locator(`[data-control="${controlName(ref)}"]`);

export const slotPlay = (page: Page, track: string, row: number): Locator =>
  control(page, { of: 'slot', track, row, control: 'play' });

export const cell = (page: Page, track: string, row: number): Locator =>
  grid(page).locator(`[data-grid-row="${row}"] [data-grid-column="${track}"]`);

export const trackHeader = (page: Page, track: string): Locator =>
  grid(page).locator(`[data-grid-place="column"][data-grid-column="${track}"]`);

export const deckFoot = (page: Page, deck: string): Locator =>
  grid(page).locator(`[data-grid-place="foot"][data-grid-group="${deck}"]`);

/** A tune's own row in the table, which comes before its subtunes'. */
export const tuneRow = (page: Page, title: string): Locator =>
  tuneTable(page).getByRole('row').filter({ hasText: title }).first();

const hasFocus = (place: Locator): Promise<boolean> =>
  place.evaluate((element) => element.contains(document.activeElement));

/** Waits for a key's ask to have moved the focus there. */
export async function awaitFocus(place: Locator): Promise<void> {
  await expect.poll(() => hasFocus(place)).toBe(true);
}

async function centerOf(place: Locator): Promise<{ x: number; y: number }> {
  const box = await place.boundingBox();
  if (box === null) throw new Error('nothing to press: the place is not drawn');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/**
 * Drags from one place to a slot, and lets go once the grid marks the slot as what the drop would
 * fill. With `copy`, the copy key is held.
 */
export async function drag(
  page: Page,
  from: Locator,
  onto: Locator,
  { copy = false }: { copy?: boolean } = {},
): Promise<void> {
  const start = await centerOf(from);
  const end = await centerOf(onto);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  if (copy) await page.keyboard.down(COPY_KEY);
  await page.mouse.move(end.x, end.y, { steps: 8 });
  await expect.poll(() => onto.getAttribute('data-target')).not.toBeNull();
  await page.mouse.up();
  if (copy) await page.keyboard.up(COPY_KEY);
}

/** Places a tune of the table in an empty slot: the slot pressed, then Enter on the tune. */
export async function fill(page: Page, track: string, row: number, title: string): Promise<void> {
  await cell(page, track, row).click();
  await tuneRow(page, title).click();
  await page.keyboard.press('Enter');
  await expect.poll(() => slotPlay(page, track, row).count()).toBe(1);
}

/** Waits until each of `count` tunes in the set has been scanned. */
export async function awaitTunes(page: Page, count: number): Promise<void> {
  await expect
    .poll(async () => (await readSet(page)).tunes, PATIENT)
    .toEqual(new Array<string>(count).fill('ready'));
}

/** Chooses the launch wait in the top bar, by its place in the list: Off, 1 beat, 1, 2, 4 bars. */
export async function chooseWait(page: Page, place: 0 | 1 | 4, beats: number): Promise<void> {
  await control(page, { of: 'app', control: 'launch-wait' }).selectOption(String(place));
  await expect.poll(async () => (await readSet(page)).launchWait).toBe(beats);
}

export interface OpenSession {
  readonly app: ElectronApplication;
  readonly page: Page;
  /** Each deck's id and its first track's, left to right. */
  readonly decks: readonly { readonly id: string; readonly track: string }[];
  close(): Promise<void>;
}

/**
 * Launches the app with a switched-on device on each output, adds a folder holding `tunes` (by
 * title) and waits for the set to have a ready deck for each device.
 */
export async function openSession(
  outputs: readonly string[],
  tunes: Readonly<Record<string, Uint8Array>>,
): Promise<OpenSession> {
  const music = mkdtempSync(join(tmpdir(), 'live-sid-e2e-music-'));
  const removeMusic = (): void =>
    rmSync(music, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  for (const [title, bytes] of Object.entries(tunes)) {
    writeFileSync(join(music, `${title}.sid`), bytes);
  }
  const launched = await launchApp({
    fakeMidi: { outputs: outputs.map((name) => ({ name })) },
    seed: {
      devices: outputs.map((output, place) => ({
        id: `device-${place}`,
        output,
        name: output,
        type: null,
        clock: 'pal',
        chips: ['6581'],
        on: true,
      })),
    },
  });
  const close = async (): Promise<void> => {
    await launched.close();
    removeMusic();
  };
  try {
    const { app, page } = launched;
    await addFolder(page, music);
    await expect
      .poll(async () => (await tableRows(page)).length, PATIENT)
      .toBe(Object.keys(tunes).length);
    await expect
      .poll(async () => {
        const { ready, decks } = await readSet(page);
        return ready ? decks.map((deck) => deck.output) : [];
      }, PATIENT)
      .toEqual(outputs.map(() => 'ready'));
    const decks = (await readSet(page)).decks.map(({ id, tracks }) => {
      const [first] = tracks;
      if (first === undefined) throw new Error(`deck ${id} started with no track`);
      return { id, track: first.id };
    });
    return { app, page, decks, close };
  } catch (error) {
    await close();
    throw error;
  }
}

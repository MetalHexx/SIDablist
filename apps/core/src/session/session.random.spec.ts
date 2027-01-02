import { describe, expect, it } from 'vitest';
import { controlsOf } from '../controls/index.js';
import { IDLE_ENGINE, type EngineCommand, type EngineState } from '../engine/index.js';
import type { SessionAction } from '../keys/index.js';
import type { Link } from '../messages/link.js';
import type { PlaybackInbound, PlaybackOutbound } from '../messages/messages.js';
import type { DeviceId } from '../model/index.js';
import {
  allTracks,
  DECK_CONTROL_ROWS,
  openTracks,
  placedClips,
  type Cursor,
  type SlotRef,
} from '../set/index.js';
import { createHarness, device, drain, tuneSelection } from '../testing/session-harness.js';
import type { Drag } from './types.js';

const SEEDS = 40;
const STEPS = 200;

const ACTIONS: readonly SessionAction[] = [
  'transport.toggle',
  'transport.toggle-on',
  'launch.selected',
  'launch.selected-now',
  'deck.play',
  'deck.restart',
  'deck.stop',
  'deck.mute',
  'deck.mute.1',
  'deck.mute.2',
  'wait.beat',
  'wait.bar',
  'wait.off',
  'grid.up',
  'grid.down',
  'grid.left',
  'grid.right',
  'grid.extend-up',
  'grid.extend-down',
  'grid.extend-left',
  'grid.extend-right',
  'grid.first',
  'grid.last',
  'grid.leave',
  'grid.select-all',
  'grid.menu',
  'grid.move-left',
  'grid.move-right',
  'edit.undo',
  'edit.redo',
  'edit.cut',
  'edit.copy',
  'edit.paste',
  'edit.duplicate',
  'edit.delete',
  'track.rename',
  'track.add',
  'track.fold',
];

const EDITING_CONTROLS = ['half', 'double', 'device', 'add-deck', 'add-track', 'fold'];
const STARTING: readonly EngineCommand['kind'][] = ['launch', 'play', 'resume', 'restart'];

const TUNES = [
  tuneSelection('h1'),
  tuneSelection('h2', { subtune: 2 }),
  tuneSelection('h3'),
  tuneSelection('two-chips', { sids: 2 }),
  tuneSelection('needs-fm', { fm: true }),
  tuneSelection('unreadable', { readable: false }),
  tuneSelection('nowhere'),
  tuneSelection('damaged'),
];

function fetch(sidHash: string): Promise<Uint8Array | null> {
  if (sidHash === 'damaged') return Promise.reject(new Error('damaged'));
  return Promise.resolve(sidHash === 'nowhere' ? null : new Uint8Array([1]));
}

/** Mulberry32: the same seed makes the same run. */
function randomFrom(seed: number) {
  let state = seed;
  const next = (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    chance: (p: number): boolean => next() < p,
    below: (n: number): number => Math.floor(next() * n),
    pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)],
  };
}

/** Holds playback's reports until they are let through, while commands still reach it. */
function reportsHeld() {
  let holding = true;
  let queue: (() => void)[] = [];
  let latest: EngineState = IDLE_ENGINE;
  const release = (): void => {
    for (const send of queue) send();
    queue = [];
  };
  return {
    farEnd(link: Link<PlaybackInbound, PlaybackOutbound>): Link<PlaybackInbound, PlaybackOutbound> {
      return {
        ...link,
        send(message) {
          if (message.kind === 'engine-state') latest = message.state;
          if (holding) queue.push(() => link.send(message));
          else link.send(message);
        },
      };
    },
    release,
    hold(on: boolean): void {
      holding = on;
      if (!on) release();
    },
    /** As playback has it now, whether or not the session has heard. */
    latest: () => latest,
  };
}

interface Step {
  readonly name: string;
  /** An edit, an undo or a redo: it may start nothing. */
  readonly edit?: boolean;
  readonly run: () => void;
  /** A drop, which can be checked against what `planDrop` said. */
  readonly drag?: Drag;
}

function run(seed: number) {
  const r = randomFrom(seed);
  const reports = reportsHeld();
  const missing: DeviceId[] = [];
  let devices = [device('a', { chips: ['6581', '6581'] }), device('b'), device('c')];
  const h = createHarness({ devices, missing, fetch, farEnd: reports.farEnd });
  const { session } = h;

  const row = (): number => r.below(4);
  const anySlot = (): SlotRef => {
    const track = r.pick(allTracks(h.arranged()));
    return { track: track?.id ?? 'none', row: row() };
  };
  const filledSlot = (): SlotRef => {
    const clips = [...placedClips(h.arranged()).values()];
    if (clips.length === 0) return anySlot();
    const { track, row: at } = r.pick(clips);
    return { track, row: at };
  };
  const anyDeck = (): string => r.pick(h.arranged().decks)?.id ?? 'none';
  const anyTrack = (): string => anySlot().track;
  const anyCursor = (): Cursor => {
    const cursors: (() => Cursor)[] = [
      () => ({ at: 'slot', ...anySlot() }),
      () => ({ at: 'track', track: anyTrack() }),
      () => ({ at: 'deck', deck: anyDeck() }),
      () => ({
        at: 'deck-control',
        deck: anyDeck(),
        control: r.pick(DECK_CONTROL_ROWS.flat()),
      }),
      () => ({ at: 'row', row: row() }),
      () => ({ at: 'add-deck' }),
    ];
    return r.pick(cursors)();
  };

  const act = (): Step => {
    const action = r.pick(ACTIONS);
    const edit = /^(edit\.|track\.|grid\.move)/.test(action);
    return { name: action, edit, run: () => session.act(action) };
  };

  const launch = (): Step => {
    const { track, row: at } = filledSlot();
    // Mostly instant, so that there is usually something playing for an edit to disturb.
    const control = r.pick([
      `slot/${track}/${at}/play`,
      `slot/${track}/${at}/launch-now`,
      `slot/${track}/${at}/launch-now`,
      `row/${row()}/launch`,
      `row/${row()}/launch-now`,
      `row/${row()}/launch-now`,
    ]);
    return { name: control, run: () => session.use(control) };
  };

  const select = (): Step => {
    const how = r.pick(['only', 'range', 'toggle'] as const);
    return r.pick<Step>([
      { name: `select ${how}`, run: () => session.select(filledSlot(), how) },
      { name: `select ${how}`, run: () => session.select(anySlot(), how) },
      { name: 'goTo', run: () => session.goTo(anyCursor()) },
      { name: 'aim', run: () => session.aim(anyCursor()) },
    ]);
  };

  const drop = (drag: Drag): Step => ({
    name: `drop ${drag.of}`,
    edit: true,
    drag,
    run: () => session.drop(drag),
  });

  const placing = (): Step => {
    const tune = r.pick(TUNES);
    if (r.chance(0.4)) return { name: 'place', edit: true, run: () => session.place(tune) };
    return drop({ of: 'tune', tune, onto: anySlot() });
  };

  const dragClips = (): Step => {
    const onto = r.chance(0.5) ? filledSlot() : anySlot();
    return drop({ of: 'clips', from: filledSlot(), onto, copy: r.chance(0.25) });
  };

  const dragColumn = (): Step => {
    if (r.chance(0.7)) {
      const deck = anyDeck();
      const tracks = h.arranged().decks.find((d) => d.id === deck)?.tracks ?? [];
      const before = r.chance(0.5) ? (r.pick(tracks)?.id ?? null) : null;
      return drop({ of: 'track', track: anyTrack(), to: { deck, before } });
    }
    return drop({ of: 'deck', deck: anyDeck(), before: r.chance(0.5) ? anyDeck() : null });
  };

  const control = (): Step => {
    const { name, ref } = r.pick(controlsOf(h.arranged()));
    const value = r.chance(0.6) ? undefined : r.below(5) - 1;
    const edit = EDITING_CONTROLS.includes(ref.control);
    return { name: `${name} ${value}`, edit, run: () => session.use(name, value) };
  };

  const tidy = (): Step => {
    const device = r.chance(0.2) ? null : r.pick(devices).id;
    return r.pick<Step>([
      { name: 'resize', edit: true, run: () => session.resizeTrack(anyTrack(), r.below(400)) },
      { name: 'resize all', edit: true, run: () => session.resizeEveryTrack(r.below(400)) },
      { name: 'rename', edit: true, run: () => session.renameTrack(anyTrack(), `N${row()}`) },
      { name: 'color', edit: true, run: () => session.color(r.below(70)) },
      { name: 'device', edit: true, run: () => session.chooseDevice(anyDeck(), device) },
    ]);
  };

  const changeDevices = (): Step => ({
    name: 'devices change',
    run() {
      const { id } = r.pick(devices);
      // Mostly everything comes back, or a run soon has no device left to sound on.
      if (r.chance(0.6)) {
        missing.length = 0;
        devices = devices.map((d) => ({ ...d, on: true }));
      } else if (r.chance(0.6)) {
        missing.push(id);
      } else {
        devices = devices.map((d) => (d.id === id ? { ...d, on: false } : d));
      }
      const on = devices.filter((d) => d.on);
      h.setApp({
        devices,
        states: Object.fromEntries(
          on.map((d) => [d.id, missing.includes(d.id) ? 'missing' : 'available'] as const),
        ),
      });
      h.coreEnd.send({ kind: 'devices', devices: on });
    },
  });

  /** Each kind of step, as often as it is listed. */
  const steps: readonly (readonly [number, () => Step])[] = [
    [26, act],
    [24, launch],
    [10, select],
    [14, placing],
    [10, dragClips],
    [5, dragColumn],
    [8, control],
    [4, tidy],
    [2, changeDevices],
    [4, () => ({ name: 'line reached', run: () => h.playback.reachLine() })],
    [9, () => ({ name: 'reports arrive', run: reports.release })],
  ];
  const deal = steps.flatMap(([times, make]) => Array<() => Step>(times).fill(make));

  return { h, r, reports, next: (): Step => r.pick(deal)() };
}

type Run = ReturnType<typeof run>;

const playing = ({ h }: Run): ReadonlySet<string> =>
  new Set(h.playback.playing().map(({ clip }) => clip));

/** What is wrong with the selection and the decks; empty when nothing is. */
function faults({ h }: Run): string[] {
  const { set, selection } = h.session.getSnapshot();
  const open = new Set(openTracks(set.arranged).map((track) => track.id));
  const found = selection.slots
    .filter((slot) => !open.has(slot.track) || slot.row < 0)
    .map((slot) => `selected ${slot.track}/${slot.row} is on no open track`);
  const devices = set.arranged.decks.flatMap((deck) => (deck.device ? [deck.device.id] : []));
  const numbers = set.arranged.decks.map((deck) => deck.number);
  if (new Set(devices).size !== devices.length) found.push('two decks hold one device');
  if (new Set(numbers).size !== numbers.length) found.push('two decks hold one number');
  return found;
}

/** What playback says plays or waits that the set does not have on that deck. */
function strays({ h }: Run): string[] {
  const placed = placedClips(h.arranged());
  return h.session
    .getSnapshot()
    .engine.decks.flatMap((deck) =>
      [...deck.clips, ...deck.waiting]
        .filter(({ id }) => placed.get(id)?.deck !== deck.id)
        .map(({ id }) => `${id} on ${deck.id}`),
    );
}

/** With reports delivered at once, what `planDrop` names is what the drop stops. */
async function checkedDrop(running: Run, drag: Drag, where: string): Promise<void> {
  const { h, reports } = running;
  reports.hold(false);
  await drain();
  const plan = h.session.planDrop(drag);
  const before = playing(running);
  const dropped = h.session.drop(drag);
  await drain();
  const after = playing(running);
  const stopped = [...before].filter((clip) => !after.has(clip));
  expect(stopped.sort(), where).toEqual([...(plan?.stops ?? [])].sort());
  if (plan === null) expect(dropped, where).toBe(false);
  reports.hold(true);
}

describe('a session under random use', () => {
  const seeds = Array.from({ length: SEEDS }, (_, i) => i + 1);

  it.each(seeds)('keeps its promises with seed %i', async (seed) => {
    const running = run(seed);
    const { h, r, reports } = running;
    await drain();
    const first = h.arranged();

    for (let n = 0; n < STEPS; n += 1) {
      const step = running.next();
      const where = `seed ${seed}, step ${n}: ${step.name}`;
      const before = playing(running);
      const waiting = reports.latest().decks.flatMap((deck) => deck.waiting.map(({ id }) => id));
      const from = h.playback.received.length;

      if (step.drag && r.chance(0.4)) await checkedDrop(running, step.drag, where);
      else {
        step.run();
        await drain();
      }

      expect(faults(running), where).toEqual([]);
      if (step.edit) {
        const started = [...playing(running)].filter(
          (clip) => !before.has(clip) && !waiting.includes(clip),
        );
        const starting = h.commands(from).filter(({ kind }) => STARTING.includes(kind));
        expect([...started, ...starting], where).toEqual([]);
      }
    }

    const where = `seed ${seed}, at the end`;
    reports.hold(false);
    await drain();
    expect(strays(running), where).toEqual([]);

    const travel = (action: 'edit.undo' | 'edit.redo') => {
      const can = action === 'edit.undo' ? 'canUndo' : 'canRedo';
      while (h.session.getSnapshot()[can]) h.session.act(action);
    };
    travel('edit.redo');
    const last = h.arranged();
    travel('edit.undo');
    expect(h.arranged(), where).toBe(first);
    travel('edit.redo');
    expect(h.arranged(), where).toBe(last);
    await drain();
    expect(strays(running), where).toEqual([]);
  });
});

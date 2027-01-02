import { describe, expect, it } from 'vitest';
import {
  NO_PLAYER_DEVICE,
  STOPPED_PLAYER,
  type Device,
  type PlayerState,
  type TuneSelection,
} from '@live-sid/core';
import { playerCard } from './player-card.js';

const DEVICE: Device = {
  id: 'd1',
  output: 'Out 1',
  name: 'TeensyROM',
  type: null,
  clock: 'pal',
  chips: ['6581'],
  on: true,
};

const TUNE: TuneSelection = {
  sidHash: 'b',
  subtune: null,
  startSubtune: 1,
  title: 'Delta',
  fileTitle: 'Delta',
  fileName: 'Delta.sid',
  subtunes: 3,
  sids: 1,
  fm: false,
  readable: true,
};

function card(
  player: Partial<PlayerState> = {},
  selection: TuneSelection | null = TUNE,
  available = true,
  busyDevices: readonly string[] = [],
) {
  return playerCard(
    {
      selection,
      player: { ...STOPPED_PLAYER, ...player },
      devices: [DEVICE],
      states: { d1: available ? 'available' : 'missing' },
      busyDevices,
    },
    5000,
  );
}

describe('playerCard', () => {
  it('names nothing when nothing is selected, and cannot play', () => {
    expect(card({}, null)).toMatchObject({
      title: 'Nothing selected',
      subtitle: '',
      canPlay: false,
    });
  });

  it('names the file for a file, and the place among the subtunes for a subtune', () => {
    expect(card().subtitle).toBe('Delta.sid');
    expect(card({}, { ...TUNE, subtune: 2 }).subtitle).toBe('Delta · 2 of 3');
  });

  it('when stopped, may play and shows no position', () => {
    expect(card()).toMatchObject({
      status: 'stopped',
      statusText: 'Stopped',
      elapsedMs: null,
      canPlay: true,
    });
  });

  it('when stopped, says why the selection cannot play', () => {
    expect(card({}, { ...TUNE, sids: 2 })).toMatchObject({
      statusText: 'Needs 2 SIDs. TeensyROM has 1.',
      canPlay: false,
    });
    expect(card({}, TUNE, false)).toMatchObject({ statusText: NO_PLAYER_DEVICE, canPlay: false });
  });

  it('cannot play when a deck is using every device', () => {
    expect(card({}, TUNE, true, ['d1'])).toMatchObject({
      statusText: NO_PLAYER_DEVICE,
      canPlay: false,
    });
  });

  it('says an unreadable file cannot play, with a device or without one', () => {
    for (const available of [true, false]) {
      expect(card({}, { ...TUNE, readable: false }, available)).toMatchObject({
        statusText: 'Unreadable file.',
        canPlay: false,
      });
    }
  });

  it('while starting, names the device it starts on', () => {
    expect(card({ status: 'starting', sidHash: 'a', device: 'd1' })).toMatchObject({
      status: 'starting',
      statusText: 'Starting on TeensyROM',
      elapsedMs: null,
      canPlay: false,
    });
  });

  it('while playing, names the device and shows the position', () => {
    expect(card({ status: 'playing', sidHash: 'a', device: 'd1' })).toMatchObject({
      status: 'playing',
      statusText: 'Playing on TeensyROM',
      elapsedMs: 5000,
      canPlay: false,
    });
  });

  it('shows a failure against the tune that failed', () => {
    expect(card({ status: 'failed', sidHash: 'b', reason: 'Bad tune.' })).toMatchObject({
      status: 'failed',
      statusText: 'Bad tune.',
      elapsedMs: null,
      canPlay: true,
    });
  });

  it('reads as stopped for a selection other than the tune that failed', () => {
    const failed = { status: 'failed', sidHash: 'a', reason: 'Bad tune.' } as const;
    expect(card(failed)).toMatchObject({ status: 'stopped', statusText: 'Stopped', canPlay: true });
    expect(card(failed, null)).toMatchObject({ status: 'stopped', statusText: 'Stopped' });
    expect(card(failed, { ...TUNE, fm: true }).statusText).toBe(
      'Needs an FM chip. TeensyROM has none.',
    );
    expect(card(failed, TUNE, false).statusText).toBe(NO_PLAYER_DEVICE);
  });
});

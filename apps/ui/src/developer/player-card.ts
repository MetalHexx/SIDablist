import { NO_PLAYER_DEVICE, playRefusal, playerDevice, type AppSnapshot } from '@live-sid/core';

/** What `PlayerCard` shows; its callbacks are the caller's. */
export interface PlayerCardView {
  readonly title: string;
  readonly subtitle: string;
  readonly status: AppSnapshot['player']['status'];
  readonly statusText: string;
  readonly elapsedMs: number | null;
  readonly canPlay: boolean;
}

/** The Developer panel's player: the Browser's selection, its text and what may play. */
export function playerCard(
  snapshot: Pick<AppSnapshot, 'selection' | 'player' | 'devices' | 'states' | 'busyDevices'>,
  elapsedMs: number | null,
): PlayerCardView {
  const { selection, player } = snapshot;
  // A failure belongs to the tune that failed: against any other selection the player is stopped.
  const status =
    player.status === 'failed' && player.sidHash !== selection?.sidHash ? 'stopped' : player.status;
  const device = playerDevice(snapshot.devices, snapshot.states, snapshot.busyDevices);
  const active = status === 'playing' || status === 'starting';
  // Not `playerDevice`: the first available device may no longer be the one the player started on.
  const playingOn = snapshot.devices.find((d) => d.id === player.device)?.name ?? '';
  const reason = selection === null ? null : playRefusal(selection, device);
  let statusText: string;
  if (status === 'playing') statusText = `Playing on ${playingOn}`;
  else if (status === 'starting') statusText = `Starting on ${playingOn}`;
  else if (status === 'failed') statusText = player.reason ?? 'Failed';
  else statusText = reason ?? (device === null ? NO_PLAYER_DEVICE : 'Stopped');
  return {
    title: selection === null ? 'Nothing selected' : selection.title,
    subtitle:
      selection === null
        ? ''
        : selection.subtune === null
          ? selection.fileName
          : `${selection.fileTitle} · ${selection.subtune} of ${selection.subtunes}`,
    status,
    statusText,
    elapsedMs: status === 'playing' ? elapsedMs : null,
    canPlay: selection !== null && device !== null && reason === null && !active,
  };
}

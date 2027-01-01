import type { DeviceId, TimingSnapshot } from '@live-sid/core';
import type { TimeSource } from '@sidablist/core';
import type { OpenDevice } from '../devices/device-manager.js';
import type { HeardStart } from '../engine/index.js';
import { createTimingMeter, type TimingMeter } from './timing-meter.js';

/** With no release on any device for this long, the next one starts the figures again. */
const RESTART_AFTER_MS = 2000;
/** How many of a device's latest releases a launch reported late can look back through. */
const REMEMBERED_RELEASES = 64;
/** A launch whose frame has not come this long after its line counts as this far off it. */
export const NEVER_LANDED_MS = 1000;

/** The process's releases, measured for every device. The one reader of the ports' releases. */
export interface DeviceMeters {
  /** Drains every open port into its own meter. */
  drain(): { readonly frames: number; readonly lates: readonly number[] };
  /** A start was heard: its landing is looked for among the releases, past and to come. */
  launched(start: HeardStart): void;
  /** The worst of every device: greatest jitter, gap and drift, the sum of late frames and releases. */
  snapshot(): TimingSnapshot;
  reset(): void;
}

interface Release {
  readonly timestampMs: number;
  readonly releasedAtMs: number;
}

/** A launch with a line, whose landing frame is still looked for. */
interface Launch {
  readonly lineAtMs: number;
  readonly landsAtMs: number;
  readonly frameMs: number;
  /** The release nearest `landsAtMs` so far, of those within half a frame of it. */
  nearest: Release | null;
}

interface Metered {
  readonly meter: TimingMeter;
  readonly recent: Release[];
  readonly awaited: Set<Launch>;
}

/** Takes one release as a candidate. True once no later one can be nearer the landing. */
function landed(launch: Launch, release: Release): boolean {
  const off = (entry: Release): number => Math.abs(entry.timestampMs - launch.landsAtMs);
  if (
    off(release) <= launch.frameMs / 2 &&
    (launch.nearest === null || off(release) < off(launch.nearest))
  ) {
    launch.nearest = release;
  }
  return launch.nearest !== null && release.timestampMs >= launch.landsAtMs;
}

export function createDeviceMeters(deps: {
  readonly open: () => readonly OpenDevice[];
  readonly cpuUsage: () => { readonly user: number; readonly system: number };
  readonly time: TimeSource;
}): DeviceMeters {
  const devices = new Map<DeviceId, Metered>();
  /** The latest timestamp released on any device. */
  let latestMs: number | null = null;
  let launches = 0;
  let worstLaunchMs = 0;
  let worstLaunchFrames = 0;
  let cores = 0;
  let cpuAtMs = 0;
  /** Microseconds of processor time at `cpuAtMs`. */
  let cpuUsed = 0;

  function metered(id: DeviceId): Metered {
    let device = devices.get(id);
    if (device === undefined) {
      device = { meter: createTimingMeter(), recent: [], awaited: new Set() };
      devices.set(id, device);
    }
    return device;
  }

  function restartFigures(): void {
    for (const { meter } of devices.values()) meter.reset();
    launches = 0;
    worstLaunchMs = 0;
    worstLaunchFrames = 0;
    cores = 0;
    cpuAtMs = deps.time.now();
    const { user, system } = deps.cpuUsage();
    cpuUsed = user + system;
  }

  function count(launch: Launch): void {
    const offMs =
      launch.nearest === null
        ? NEVER_LANDED_MS
        : Math.abs(launch.nearest.releasedAtMs - launch.lineAtMs);
    launches++;
    if (offMs >= worstLaunchMs) {
      worstLaunchMs = offMs;
      worstLaunchFrames = offMs / launch.frameMs;
    }
  }

  /** Counts the launches whose frame is overdue. */
  function expire(nowMs: number): void {
    for (const { awaited } of devices.values()) {
      for (const launch of awaited) {
        if (nowMs - launch.lineAtMs < NEVER_LANDED_MS) continue;
        awaited.delete(launch);
        count(launch);
      }
    }
  }

  restartFigures();

  return {
    drain() {
      let frames = 0;
      const lates: number[] = [];
      for (const { device, port } of deps.open()) {
        const { meter, recent, awaited } = metered(device.id);
        frames += port.drainReleases((timestampMs, releasedAtMs) => {
          if (latestMs !== null && timestampMs - latestMs > RESTART_AFTER_MS) restartFigures();
          latestMs = Math.max(latestMs ?? timestampMs, timestampMs);
          if (meter.record(timestampMs, releasedAtMs)) lates.push(releasedAtMs - timestampMs);
          const release: Release = { timestampMs, releasedAtMs };
          recent.push(release);
          if (recent.length > REMEMBERED_RELEASES) recent.shift();
          for (const launch of awaited) {
            if (!landed(launch, release)) continue;
            awaited.delete(launch);
            count(launch);
          }
        });
      }
      expire(deps.time.now());
      return { frames, lates };
    },

    launched({ device, lineAtMs, landsAtMs, frameMs }) {
      if (lineAtMs === null) return;
      const { recent, awaited } = metered(device);
      const launch: Launch = { lineAtMs, landsAtMs, frameMs, nearest: null };
      if (recent.some((release) => landed(launch, release))) count(launch);
      else awaited.add(launch);
    },

    snapshot() {
      const nowMs = deps.time.now();
      if (nowMs > cpuAtMs) {
        const { user, system } = deps.cpuUsage();
        cores = (user + system - cpuUsed) / 1000 / (nowMs - cpuAtMs);
        cpuAtMs = nowMs;
        cpuUsed = user + system;
      }
      const all = [...devices.values()].map(({ meter }) => meter.snapshot());
      return {
        jitterMs: Math.max(0, ...all.map((timing) => timing.jitterMs)),
        worstGapMs: Math.max(0, ...all.map((timing) => timing.worstGapMs)),
        driftMs: Math.max(0, ...all.map((timing) => timing.driftMs)),
        lateFrames: all.reduce((sum, timing) => sum + timing.lateFrames, 0),
        released: all.reduce((sum, timing) => sum + timing.released, 0),
        launches,
        worstLaunchMs,
        worstLaunchFrames,
        cores,
      };
    },

    reset() {
      for (const { awaited } of devices.values()) awaited.clear();
      restartFigures();
    },
  };
}

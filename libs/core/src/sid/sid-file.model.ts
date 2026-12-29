export type SidClock = 'unknown' | 'pal' | 'ntsc' | 'any';
export type SidModel = 'unknown' | 'mos6581' | 'mos8580' | 'any';

/** One SID chip the tune writes to. */
export interface SidChip {
  readonly address: number; // absolute, e.g. 0xD420
  readonly model: SidModel;
}

/** A v5 header's panning arrangement (flag bits 6-7). */
export type SidPanningLayout = 'standard' | 'lcr' | 'center-first' | 'fully-centered';

/** How a v5 header's panning layout is applied (flag bits 8-9). */
export type SidPanningMode = 'direct' | 'reverse' | 'group' | 'spread';

/**
 * A parsed PSID/RSID file: header facts plus the C64 payload, excluding the header itself. Plain data
 * throughout, so it structured-clones into the replay and scan workers.
 */
export interface SidFile {
  readonly format: 'PSID' | 'RSID';
  readonly version: number; // 1..5
  readonly loadAddress: number; // resolved, never 0 — see parseSidFile
  readonly initAddress: number; // resolved: 0 in the header means loadAddress
  readonly playAddress: number; // 0 means "the tune installs its own IRQ vector"
  readonly songs: number;
  readonly startSong: number; // 1-based, as stored
  readonly speedFlags: number; // u32, bit per song: 1 = CIA-timed, 0 = vertical blank
  /**
   * A PSID's flags bit 1, "PlaySID specific": the speed word then repeats every 32 songs. Clear — and
   * absent means clear — a song past the 32nd takes the last speed bit instead. Only a PSID of version 2
   * or later has one; an RSID's bit 1 means something else and is not read.
   */
  readonly psidSpecific?: boolean;
  /**
   * The header's free range for a driver, in pages: `relocStartPage` is the first page and `relocPages`
   * how many. Absent means 0 — "clean", the tune keeps no claim on where the driver goes. `$FF` for the
   * start page means no room. Read only when the header reaches `+$78`/`+$79`, else both are 0.
   */
  readonly relocStartPage?: number;
  readonly relocPages?: number;
  /** Header text, decoded as Windows-1252 up to the first NUL; trailing spaces are kept. */
  readonly name: string;
  readonly author: string;
  readonly released: string;
  readonly clock: SidClock;
  /** Every SID the tune writes to, header order; the first is always $D400. 1 to 15 entries. */
  readonly chips: readonly SidChip[];
  /** v5 flag bit 11: needs an FM OPL chip ($DF00-$DFFF). False before v5. */
  readonly fm: boolean;
  /** v5 flag bits 6-9; `{ 'standard', 'direct' }` before v5. */
  readonly panning: { readonly layout: SidPanningLayout; readonly mode: SidPanningMode };
  /** v5 flag bit 10: per-song lengths appended after the payload, in ms, song order; null when absent. */
  readonly songLengthsMs: readonly number[] | null;
  /** Flag bit 0 (v2+): Compute!'s Sidplayer MUS data. False for v1. */
  readonly musPlayer: boolean;
  /** The C64 payload: excludes the header and any embedded song-length table. */
  readonly data: Uint8Array;
}

/** Thrown by `parseSidFile` when the bytes are not a well-formed PSID/RSID file. */
export class SidParseError extends Error {}

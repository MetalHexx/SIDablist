import type {
  SidChip,
  SidClock,
  SidFile,
  SidModel,
  SidPanningLayout,
  SidPanningMode,
} from './sid-file.model.js';
import { SidParseError } from './sid-file.model.js';
import { decodeWindows1252 } from './windows-1252.js';

const MIN_HEADER_BYTES = 0x08; // magic(4) + version(2) + dataOffset(2) — enough to locate the rest
// The fixed numeric fields (load/init/play address, songs, startSong, speed) are read unconditionally
// for every version and end at 0x16 — a file shorter than this throws a native RangeError out of
// DataView, not the documented SidParseError, if only the 8-byte check above gates it.
const MIN_HEADER_BYTES_V1 = 0x16;
// Version 2 additionally reads the flags field, ending at 0x78.
const MIN_HEADER_BYTES_V2 = 0x78;
// Version 3 additionally reads the second-SID byte at 0x7a, ending at 0x7b. Below this, the plain
// (non-DataView) byte index reads undefined rather than throwing, which would otherwise be turned
// into a fabricated address instead of the truncation it actually is.
const MIN_HEADER_BYTES_V3 = 0x7b;
// Versions 4 and 5 additionally read the byte at 0x7b, ending at 0x7c.
const MIN_HEADER_BYTES_V4 = 0x7c;
const MIN_HEADER_BYTES_V5 = 0x7c;
const MIN_HEADER_BYTES_BY_VERSION = [
  MIN_HEADER_BYTES_V1,
  MIN_HEADER_BYTES_V2,
  MIN_HEADER_BYTES_V3,
  MIN_HEADER_BYTES_V4,
  MIN_HEADER_BYTES_V5,
];
const MAX_VERSION = MIN_HEADER_BYTES_BY_VERSION.length;

const OFFSET_VERSION = 0x04;
const OFFSET_DATA_OFFSET = 0x06;
const OFFSET_LOAD_ADDRESS = 0x08;
const OFFSET_INIT_ADDRESS = 0x0a;
const OFFSET_PLAY_ADDRESS = 0x0c;
const OFFSET_SONGS = 0x0e;
const OFFSET_START_SONG = 0x10;
const OFFSET_SPEED = 0x12;
const OFFSET_NAME = 0x16;
const OFFSET_AUTHOR = 0x36;
const OFFSET_RELEASED = 0x56;
const OFFSET_FLAGS = 0x76;
const OFFSET_RELOC_START_PAGE = 0x78;
const OFFSET_RELOC_PAGES = 0x79;
// The data offset of a full v2+ header. A v2 header may end earlier, at `MIN_HEADER_BYTES_V2`, and the
// relocation bytes are then the payload's first bytes.
const FULL_HEADER_DATA_OFFSET = 0x7c;
const OFFSET_SECOND_SID = 0x7a; // v3-v4
const OFFSET_THIRD_SID = 0x7b; // v4
const OFFSET_MULTI_SID_CONFIG = 0x7a; // v5
const OFFSET_SID_ADDRESS_CONFIG_START = 0x7b; // v5
const TEXT_FIELD_LENGTH = 32;
// v5 packs name, author and released into the three fixed fields' 96 bytes.
const PACKED_TEXT_LENGTH = 3 * TEXT_FIELD_LENGTH;

const FLAG_MUS_PLAYER = 1 << 0;
const FLAG_PLAYSID_SPECIFIC = 1 << 1;
const FLAG_EMBEDDED_SONG_LENGTHS = 1 << 10;
const FLAG_FM = 1 << 11;

const FIRST_SID_ADDRESS = 0xd400;
const SID_REGION_LAST_ADDRESS = 0xd7e0;
const SID_REGION_AFTER_WRAP = 0xde00;
const SID_REGION_GAP_START = 0xd800;
const LAST_SID_ADDRESS = 0xdfe0;
const FM_REGION_START = 0xdf00;
const FM_REGION_END = 0xdfff;

// A v5 header's address configurations: the step each next chip is placed at, applied in turn.
const V5_ADDRESS_STEPS: readonly (readonly number[])[] = [
  [0x20],
  [0x40],
  [0x80],
  [0x100],
  [0x20, 0x60],
  [0x20, 0xe0],
  [0x100, 0x300],
];

const BYTES_PER_SONG_LENGTH = 4;

/** Parses the raw bytes of a PSID/RSID file into a typed record, throwing `SidParseError` on malformed input. */
export function parseSidFile(bytes: Uint8Array): SidFile {
  if (bytes.length < MIN_HEADER_BYTES) {
    throw new SidParseError(`SID file is too short (${bytes.length} bytes) to contain a header`);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (!isSidFormat(magic)) {
    throw new SidParseError(`unrecognized magic "${magic}" — expected PSID or RSID`);
  }

  const version = view.getUint16(OFFSET_VERSION, false);
  if (version < 1 || version > MAX_VERSION) {
    throw new SidParseError(`unsupported SID version ${version} — expected 1-${MAX_VERSION}`);
  }

  const minHeaderBytes = MIN_HEADER_BYTES_BY_VERSION[version - 1];
  if (bytes.length < minHeaderBytes) {
    throw new SidParseError(
      `truncated SID file: a version ${version} header needs at least ${minHeaderBytes} bytes but the file is only ${bytes.length} bytes`,
    );
  }

  const dataOffset = view.getUint16(OFFSET_DATA_OFFSET, false);
  if (bytes.length < dataOffset) {
    throw new SidParseError(
      `truncated SID file: header declares dataOffset ${dataOffset} but the file is only ${bytes.length} bytes`,
    );
  }

  const headerLoadAddress = view.getUint16(OFFSET_LOAD_ADDRESS, false);
  const headerInitAddress = view.getUint16(OFFSET_INIT_ADDRESS, false);
  const playAddress = view.getUint16(OFFSET_PLAY_ADDRESS, false);
  const songs = view.getUint16(OFFSET_SONGS, false);
  const startSong = view.getUint16(OFFSET_START_SONG, false);
  const speedFlags = view.getUint32(OFFSET_SPEED, false);

  const { name, author, released } =
    version >= 5 ? (readPackedText(bytes) ?? readFixedText(bytes)) : readFixedText(bytes);

  let clock: SidClock = 'unknown';
  let model: SidModel = 'unknown';
  let flags = 0;
  let psidSpecific = false;
  let relocStartPage = 0;
  let relocPages = 0;

  if (version >= 2) {
    flags = view.getUint16(OFFSET_FLAGS, false);
    psidSpecific = magic === 'PSID' && (flags & FLAG_PLAYSID_SPECIFIC) !== 0;
    clock = decodeClock((flags >> 2) & 0b11);
    model = decodeModel((flags >> 4) & 0b11);
    if (dataOffset >= FULL_HEADER_DATA_OFFSET) {
      relocStartPage = bytes[OFFSET_RELOC_START_PAGE];
      relocPages = bytes[OFFSET_RELOC_PAGES];
    }
  }

  const fm = version >= 5 && (flags & FLAG_FM) !== 0;
  const chips =
    version >= 5 ? readV5Chips(bytes, model, fm) : readChips(bytes, version, flags, model);
  const panning =
    version >= 5
      ? {
          layout: decodePanningLayout((flags >> 6) & 0b11),
          mode: decodePanningMode((flags >> 8) & 0b11),
        }
      : { layout: 'standard' as const, mode: 'direct' as const };

  let payloadEnd = bytes.length;
  let songLengthsMs: number[] | null = null;
  if (version >= 5 && (flags & FLAG_EMBEDDED_SONG_LENGTHS) !== 0) {
    payloadEnd = bytes.length - songs * BYTES_PER_SONG_LENGTH;
    if (payloadEnd < dataOffset) {
      throw new SidParseError(
        `truncated SID file: ${songs} embedded song lengths need ${songs * BYTES_PER_SONG_LENGTH} bytes after the header but the file has only ${bytes.length - dataOffset}`,
      );
    }
    songLengthsMs = readSongLengths(view, payloadEnd, songs);
  }

  let loadAddress = headerLoadAddress;
  let data: Uint8Array;
  if (headerLoadAddress === 0) {
    if (payloadEnd < dataOffset + 2) {
      throw new SidParseError(
        'load address is embedded in the payload (header load address is 0) but the payload is too short to contain it',
      );
    }
    loadAddress = view.getUint16(dataOffset, true); // embedded load address is little-endian
    data = bytes.slice(dataOffset + 2, payloadEnd);
  } else {
    data = bytes.slice(dataOffset, payloadEnd);
  }

  const initAddress = headerInitAddress === 0 ? loadAddress : headerInitAddress;

  return {
    format: magic,
    version,
    loadAddress,
    initAddress,
    playAddress,
    songs,
    startSong,
    speedFlags,
    psidSpecific,
    relocStartPage,
    relocPages,
    name,
    author,
    released,
    clock,
    chips,
    fm,
    panning,
    songLengthsMs,
    musPlayer: (flags & FLAG_MUS_PLAYER) !== 0,
    data,
  };
}

function isSidFormat(value: string): value is 'PSID' | 'RSID' {
  return value === 'PSID' || value === 'RSID';
}

interface HeaderText {
  readonly name: string;
  readonly author: string;
  readonly released: string;
}

function readFixedText(bytes: Uint8Array): HeaderText {
  return {
    name: readPaddedString(bytes, OFFSET_NAME, TEXT_FIELD_LENGTH),
    author: readPaddedString(bytes, OFFSET_AUTHOR, TEXT_FIELD_LENGTH),
    released: readPaddedString(bytes, OFFSET_RELEASED, TEXT_FIELD_LENGTH),
  };
}

/** Reads a string up to its first NUL, or the whole field when it has none. */
function readPaddedString(bytes: Uint8Array, offset: number, length: number): string {
  const field = bytes.subarray(offset, offset + length);
  const terminatorIndex = field.indexOf(0);
  return decodeWindows1252(terminatorIndex === -1 ? field : field.subarray(0, terminatorIndex));
}

/**
 * Reads a v5 header's packed text — name, author and released, each starting at the first non-NUL
 * byte after the previous one's terminator — or null when the 96 bytes do not hold three non-empty
 * fields, which sends the caller back to the fixed 32-byte layout.
 */
function readPackedText(bytes: Uint8Array): HeaderText | null {
  const area = bytes.subarray(OFFSET_NAME, OFFSET_NAME + PACKED_TEXT_LENGTH);

  const nameEnd = area.indexOf(0);
  if (nameEnd <= 0) return null;
  const authorStart = firstNonNul(area, nameEnd);
  if (authorStart === -1) return null;
  const authorEnd = area.indexOf(0, authorStart);
  if (authorEnd === -1) return null;
  const releasedStart = firstNonNul(area, authorEnd);
  if (releasedStart === -1) return null;
  const releasedTerminator = area.indexOf(0, releasedStart);
  const releasedEnd = releasedTerminator === -1 ? area.length : releasedTerminator;

  return {
    name: decodeWindows1252(area.subarray(0, nameEnd)),
    author: decodeWindows1252(area.subarray(authorStart, authorEnd)),
    released: decodeWindows1252(area.subarray(releasedStart, releasedEnd)),
  };
}

function firstNonNul(area: Uint8Array, from: number): number {
  for (let i = from; i < area.length; i++) {
    if (area[i] !== 0) return i;
  }
  return -1;
}

/** The chips of a v1-v4 header: the first at `$D400`, then a second (v3+) and a third (v4) when named. */
function readChips(bytes: Uint8Array, version: number, flags: number, model: SidModel): SidChip[] {
  const chips: SidChip[] = [{ address: FIRST_SID_ADDRESS, model }];
  if (version >= 3) {
    addExtraChip(chips, bytes[OFFSET_SECOND_SID], decodeModel((flags >> 6) & 0b11), model);
  }
  if (version >= 4) {
    addExtraChip(chips, bytes[OFFSET_THIRD_SID], decodeModel((flags >> 8) & 0b11), model);
  }
  return chips;
}

/** An extra chip's model bits say "unknown" when it is the same model as the first chip. */
function addExtraChip(
  chips: SidChip[],
  addressByte: number,
  ownModel: SidModel,
  firstModel: SidModel,
): void {
  if (addressByte === 0) return;
  chips.push({
    address: 0xd000 | (addressByte << 4),
    model: ownModel === 'unknown' ? firstModel : ownModel,
  });
}

/**
 * The chips of a v5 header. `+7A` holds the count (low nibble, 0 meaning one chip) and the address
 * configuration (high nibble); `+7B` may name where chip #2 sits. Every chip takes the flags' model.
 */
function readV5Chips(bytes: Uint8Array, model: SidModel, fm: boolean): SidChip[] {
  const multiSidConfig = bytes[OFFSET_MULTI_SID_CONFIG];
  const count = multiSidConfig & 0x0f;
  const addressConfig = multiSidConfig >> 4;

  const steps = V5_ADDRESS_STEPS[addressConfig];
  if (steps === undefined) {
    throw new SidParseError(`reserved multi-SID address configuration ${addressConfig}`);
  }
  if (count === 0) {
    return [{ address: FIRST_SID_ADDRESS, model }];
  }
  if (count === 1) {
    throw new SidParseError('invalid multi-SID chip count 1 — expected 0 or 2-15');
  }

  const addresses = generateV5Addresses(steps, count, bytes[OFFSET_SID_ADDRESS_CONFIG_START]);
  if (addresses.length < count) {
    throw new SidParseError(
      `multi-SID configuration ${addressConfig} places only ${addresses.length} of ${count} chips`,
    );
  }
  if (fm && addresses.some((address) => address >= FM_REGION_START && address <= FM_REGION_END)) {
    throw new SidParseError('a SID chip overlaps the FM OPL range $DF00-$DFFF');
  }
  return addresses.map((address) => ({ address, model }));
}

/**
 * Walks `steps` from `$D400`, or from chip #2's explicit start, until `count` addresses exist or the
 * map runs out. A step past `$D7E0` resumes at `$DE00` with its remaining offset; one past `$DFE0` ends.
 */
function generateV5Addresses(steps: readonly number[], count: number, startByte: number): number[] {
  const addresses = [FIRST_SID_ADDRESS];
  let current = FIRST_SID_ADDRESS;
  if (isValidExplicitStart(startByte)) {
    current = 0xd000 | (startByte << 4);
    addresses.push(current);
  }
  for (let step = 0; addresses.length < count; step++) {
    let next = current + steps[step % steps.length];
    if (next > SID_REGION_LAST_ADDRESS && next < SID_REGION_AFTER_WRAP) {
      next = SID_REGION_AFTER_WRAP + (next - SID_REGION_GAP_START);
    }
    if (next > LAST_SID_ADDRESS) break;
    addresses.push(next);
    current = next;
  }
  return addresses;
}

function isValidExplicitStart(byte: number): boolean {
  return (byte & 1) === 0 && ((byte >= 0x42 && byte <= 0x7e) || (byte >= 0xe0 && byte <= 0xfe));
}

/** Reads the embedded song-length table that starts at `offset`: per song, BCD `MM:SS` then BCD milliseconds. */
function readSongLengths(view: DataView, offset: number, songs: number): number[] {
  const lengthsMs: number[] = [];
  for (let song = 0; song < songs; song++) {
    const entry = offset + song * BYTES_PER_SONG_LENGTH;
    const minutes = decodeBcdByte(view.getUint8(entry));
    const seconds = decodeBcdByte(view.getUint8(entry + 1));
    const millisWord = view.getUint16(entry + 2, false);
    const millisHundreds = (millisWord >> 8) & 0x0f;
    const millisTens = decodeBcdByte(millisWord & 0xff);
    if (
      minutes === -1 ||
      seconds === -1 ||
      seconds > 59 ||
      millisTens === -1 ||
      millisHundreds > 9 ||
      millisWord >> 12 !== 0
    ) {
      throw new SidParseError(`malformed embedded song length for song ${song + 1}`);
    }
    lengthsMs.push((minutes * 60 + seconds) * 1000 + millisHundreds * 100 + millisTens);
  }
  return lengthsMs;
}

/** A BCD byte's value, or -1 when either digit is not 0-9. */
function decodeBcdByte(byte: number): number {
  const tens = byte >> 4;
  const ones = byte & 0x0f;
  return tens > 9 || ones > 9 ? -1 : tens * 10 + ones;
}

function decodeClock(bits: number): SidClock {
  switch (bits) {
    case 1:
      return 'pal';
    case 2:
      return 'ntsc';
    case 3:
      return 'any';
    default:
      return 'unknown';
  }
}

function decodeModel(bits: number): SidModel {
  switch (bits) {
    case 1:
      return 'mos6581';
    case 2:
      return 'mos8580';
    case 3:
      return 'any';
    default:
      return 'unknown';
  }
}

function decodePanningLayout(bits: number): SidPanningLayout {
  switch (bits) {
    case 1:
      return 'lcr';
    case 2:
      return 'center-first';
    case 3:
      return 'fully-centered';
    default:
      return 'standard';
  }
}

function decodePanningMode(bits: number): SidPanningMode {
  switch (bits) {
    case 1:
      return 'reverse';
    case 2:
      return 'group';
    case 3:
      return 'spread';
    default:
      return 'direct';
  }
}

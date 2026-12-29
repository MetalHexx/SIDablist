import { describe, it, expect } from 'vitest';
import { parseSidFile } from './sid-file.parser.js';
import { SidParseError } from './sid-file.model.js';
import type { SidFile, SidModel, SidPanningLayout, SidPanningMode } from './sid-file.model.js';
import { BUNDLED_TUNES, decodeBundledTune } from './__fixtures__/index.js';
import { HVSC_HEADER_CASES } from './__fixtures__/hvsc-header-cases.js';

const HEADER_SIZE_V1 = 0x76; // 118 — no flags/model/extra-SID fields
const HEADER_SIZE_V2_PLUS = 0x7c; // 124 — full extended header

const FLAGS_SONG_LENGTHS = 1 << 10;
const FLAGS_FM = 1 << 11;

interface HeaderOptions {
  magic?: string;
  version?: number;
  dataOffset?: number;
  loadAddress?: number;
  initAddress?: number;
  playAddress?: number;
  songs?: number;
  startSong?: number;
  speedFlags?: number;
  name?: string;
  author?: string;
  released?: string;
  /** Raw bytes for the 96-byte text area at +16, replacing name, author and released. */
  textBytes?: readonly number[];
  flags?: number;
  relocStartPage?: number;
  relocPages?: number;
  /** +7A: the second SID (v3-v4) or multiSidConfig (v5). */
  byte7a?: number;
  /** +7B: the third SID (v4) or sidAddressConfigStart (v5). */
  byte7b?: number;
  payload?: number[];
  /** Bytes after the payload: a v5 song-length table. */
  trailer?: number[];
}

/** Builds a well-formed PSID/RSID byte array from field overrides, defaulting to a minimal v2 header. */
function buildSidFileBytes(options: HeaderOptions = {}): Uint8Array {
  const version = options.version ?? 2;
  const headerSize = options.dataOffset ?? (version === 1 ? HEADER_SIZE_V1 : HEADER_SIZE_V2_PLUS);
  const payload = options.payload ?? [0xa9, 0x00, 0x60];
  const trailer = options.trailer ?? [];
  const buffer = new Uint8Array(headerSize + payload.length + trailer.length);
  const view = new DataView(buffer.buffer);

  writeAscii(buffer, 0x00, options.magic ?? 'PSID');
  view.setUint16(0x04, version, false);
  view.setUint16(0x06, headerSize, false);
  view.setUint16(0x08, options.loadAddress ?? 0x1000, false);
  view.setUint16(0x0a, options.initAddress ?? 0x1000, false);
  view.setUint16(0x0c, options.playAddress ?? 0x1003, false);
  view.setUint16(0x0e, options.songs ?? 1, false);
  view.setUint16(0x10, options.startSong ?? 1, false);
  view.setUint32(0x12, options.speedFlags ?? 0, false);
  if (options.textBytes) {
    buffer.set(options.textBytes, 0x16);
  } else {
    writeAscii(buffer, 0x16, options.name ?? 'Test Tune');
    writeAscii(buffer, 0x36, options.author ?? 'Test Author');
    writeAscii(buffer, 0x56, options.released ?? '2024 Test');
  }

  if (headerSize >= 0x78 && options.flags !== undefined) {
    view.setUint16(0x76, options.flags, false);
  }
  if (headerSize >= 0x7c) {
    buffer[0x78] = options.relocStartPage ?? 0;
    buffer[0x79] = options.relocPages ?? 0;
  }
  if (headerSize >= 0x7b && options.byte7a !== undefined) {
    buffer[0x7a] = options.byte7a;
  }
  if (headerSize >= 0x7c && options.byte7b !== undefined) {
    buffer[0x7b] = options.byte7b;
  }

  buffer.set(payload, headerSize);
  buffer.set(trailer, headerSize + payload.length);
  return buffer;
}

function writeAscii(buffer: Uint8Array, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) {
    buffer[offset + i] = text.charCodeAt(i);
  }
}

function ascii(text: string): number[] {
  return Array.from(text, (char) => char.charCodeAt(0));
}

/** Header bytes holding only the fixed fields up to `length`, enough to reach the version's reads. */
function truncatedHeader(version: number, length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  writeAscii(bytes, 0x00, 'PSID');
  const view = new DataView(bytes.buffer);
  view.setUint16(0x04, version, false);
  view.setUint16(0x06, length, false); // dataOffset == bytes.length
  if (length >= 0x0a) view.setUint16(0x08, 0x1000, false); // nonzero loadAddress
  return bytes;
}

const addressesOf = (file: SidFile): number[] => file.chips.map((chip) => chip.address);

/** A v5 header's +7A: the address configuration in the high nibble, the chip count in the low. */
const multiSidConfig = (config: number, count: number): number => (config << 4) | count;

describe('parseSidFile', () => {
  it('extracts big-endian header fields from a v2 PSID header', () => {
    const bytes = buildSidFileBytes({
      loadAddress: 0x1000,
      initAddress: 0x1006,
      playAddress: 0x1009,
      songs: 3,
      startSong: 2,
      speedFlags: 0b101,
      name: 'Some Tune',
      author: 'Some Author',
      released: '2024 Some Label',
    });

    const file = parseSidFile(bytes);

    expect(file.format).toBe('PSID');
    expect(file.version).toBe(2);
    expect(file.loadAddress).toBe(0x1000);
    expect(file.initAddress).toBe(0x1006);
    expect(file.playAddress).toBe(0x1009);
    expect(file.songs).toBe(3);
    expect(file.startSong).toBe(2);
    expect(file.speedFlags).toBe(0b101);
    expect(file.name).toBe('Some Tune');
    expect(file.author).toBe('Some Author');
    expect(file.released).toBe('2024 Some Label');
    expect(file.data).toEqual(new Uint8Array([0xa9, 0x00, 0x60]));
  });

  it('parses RSID magic', () => {
    const file = parseSidFile(buildSidFileBytes({ magic: 'RSID' }));
    expect(file.format).toBe('RSID');
  });

  it('resolves a header playAddress of 0 as "installs its own IRQ vector" (passes through unresolved)', () => {
    const file = parseSidFile(buildSidFileBytes({ playAddress: 0 }));
    expect(file.playAddress).toBe(0);
  });

  it('resolves initAddress of 0 to loadAddress', () => {
    const file = parseSidFile(buildSidFileBytes({ loadAddress: 0x2000, initAddress: 0 }));
    expect(file.initAddress).toBe(0x2000);
  });

  it('resolves an embedded load address (header loadAddress 0) and excludes it from data', () => {
    // Embedded address bytes are little-endian: 0x34, 0x12 -> 0x1234.
    const bytes = buildSidFileBytes({
      loadAddress: 0,
      payload: [0x34, 0x12, 0xa9, 0x00, 0x60],
    });

    const file = parseSidFile(bytes);

    expect(file.loadAddress).toBe(0x1234);
    expect(file.data).toEqual(new Uint8Array([0xa9, 0x00, 0x60]));
  });

  it('uses the v1 dataOffset (0x76) and has one unknown-model chip and no v2+ flags', () => {
    const bytes = buildSidFileBytes({ version: 1 });

    const file = parseSidFile(bytes);

    expect(file.version).toBe(1);
    expect(file.clock).toBe('unknown');
    expect(file.chips).toEqual([{ address: 0xd400, model: 'unknown' }]);
    expect(file.fm).toBe(false);
    expect(file.panning).toEqual({ layout: 'standard', mode: 'direct' });
    expect(file.songLengthsMs).toBeNull();
    expect(file.musPlayer).toBe(false);
    expect(file.data).toEqual(new Uint8Array([0xa9, 0x00, 0x60]));
  });

  it.each([
    [0b0001, 0b0000, 'pal', 'unknown'],
    [0b0010, 0b0000, 'ntsc', 'unknown'],
    [0b0011, 0b0000, 'any', 'unknown'],
    [0b0000, 0b0001, 'unknown', 'mos6581'],
    [0b0000, 0b0010, 'unknown', 'mos8580'],
    [0b0000, 0b0011, 'unknown', 'any'],
    [0b0001, 0b0010, 'pal', 'mos8580'],
  ] as const)('decodes clock/model bits %s/%s as %s/%s', (clockBits, modelBits, clock, model) => {
    const flags = (modelBits << 4) | (clockBits << 2);
    const file = parseSidFile(buildSidFileBytes({ flags }));

    expect(file.clock).toBe(clock);
    expect(file.chips).toEqual([{ address: 0xd400, model }]);
  });

  it.each([
    ['a v2 PSID with flags bit 1 set', { version: 2, flags: 0b10 }, true],
    ['a v4 PSID with flags bit 1 set', { version: 4, flags: 0b10 }, true],
    ['a v2 PSID with it clear', { version: 2, flags: 0b01 }, false],
    ['a v1 PSID, which has no flags', { version: 1 }, false],
    ['an RSID, whose bit 1 is the BASIC flag', { magic: 'RSID', flags: 0b10 }, false],
  ] as const)('reads the PlaySID-specific flag of %s', (_name, options, expected) => {
    expect(parseSidFile(buildSidFileBytes(options)).psidSpecific).toBe(expected);
  });

  it.each([
    ['a v2 header with bit 0 set', { version: 2, flags: 0b1 }, true],
    ['a v5 header with bit 0 set', { version: 5, flags: 0b1 }, true],
    ['a v2 header with it clear', { version: 2, flags: 0b10 }, false],
    ['a v1 header, which has no flags', { version: 1 }, false],
  ] as const)('reads the MUS player flag of %s', (_name, options, expected) => {
    expect(parseSidFile(buildSidFileBytes(options)).musPlayer).toBe(expected);
  });

  it('reads the relocation range from +$78 and +$79 of a v2 header', () => {
    const file = parseSidFile(buildSidFileBytes({ relocStartPage: 0x50, relocPages: 0x10 }));

    expect(file.relocStartPage).toBe(0x50);
    expect(file.relocPages).toBe(0x10);
  });

  it.each([
    ['a v2 header that ends at +$78, where those bytes are payload', { dataOffset: 0x78 }],
    ['a v1 header', { version: 1 }],
  ] as const)('leaves the relocation range at 0 for %s', (_name, options) => {
    const file = parseSidFile(buildSidFileBytes({ ...options, payload: [0xa9, 0x42, 0x60] }));

    expect(file.relocStartPage).toBe(0);
    expect(file.relocPages).toBe(0);
    expect(file.data).toEqual(new Uint8Array([0xa9, 0x42, 0x60]));
  });

  it('rejects bytes whose magic is neither PSID nor RSID', () => {
    expect(() => parseSidFile(buildSidFileBytes({ magic: 'XSID' }))).toThrow(SidParseError);
  });

  it('accepts version 5 and rejects a version outside 1-5', () => {
    expect(parseSidFile(buildSidFileBytes({ version: 5 })).version).toBe(5);
    expect(() => parseSidFile(buildSidFileBytes({ version: 6 }))).toThrow(SidParseError);
    expect(() => parseSidFile(buildSidFileBytes({ version: 0 }))).toThrow(SidParseError);
  });

  it('rejects a file shorter than its own dataOffset', () => {
    const truncated = buildSidFileBytes().slice(0, 50);
    expect(() => parseSidFile(truncated)).toThrow(SidParseError);
  });

  it('rejects a file too short to contain even the fixed magic/version/dataOffset fields', () => {
    expect(() => parseSidFile(new Uint8Array([0x50, 0x53, 0x49]))).toThrow(SidParseError);
  });

  // Each version reads more of the header than the last. Below that minimum, DataView throws a
  // native RangeError and plain byte indexing reads undefined — which would fabricate a chip address
  // rather than surface the truncation.
  it.each([
    [1, 0x08, 'the fixed fields'],
    [1, 0x15, 'the speed word'],
    [2, 0x08, 'the fixed fields'],
    [2, 0x16, 'the flags field'],
    [2, 0x77, 'the flags field'],
    [3, 0x78, 'the second SID byte'],
    [4, 0x7b, 'the third SID byte'],
    [5, 0x78, 'the multi-SID config byte'],
    [5, 0x7b, 'the SID address start byte'],
  ])('rejects a v%i file of %i bytes, too short for %s', (version, length) => {
    expect(() => parseSidFile(truncatedHeader(version, length))).toThrow(SidParseError);
  });

  it.each([
    [1, 0x16],
    [2, 0x78],
    [3, 0x7b],
    [4, 0x7c],
    [5, 0x7c],
  ])('accepts a v%i file with exactly the %i header bytes its version reads', (version, length) => {
    expect(() => parseSidFile(truncatedHeader(version, length))).not.toThrow();
  });

  it('accepts a v1 file with no more than the fixed fields (v1 never reads the flags field)', () => {
    const bytes = new Uint8Array(0x16 + 3);
    writeAscii(bytes, 0x00, 'PSID');
    const view = new DataView(bytes.buffer);
    view.setUint16(0x04, 1, false); // version 1
    view.setUint16(0x06, 0x16, false); // dataOffset == header size, 3-byte payload follows
    view.setUint16(0x08, 0x1000, false); // loadAddress
    bytes.set([0xa9, 0x00, 0x60], 0x16);
    expect(() => parseSidFile(bytes)).not.toThrow();
  });

  it('rejects an embedded-load-address file whose payload is too short to hold the address', () => {
    const bytes = buildSidFileBytes({ loadAddress: 0, payload: [] });
    expect(() => parseSidFile(bytes)).toThrow(SidParseError);
  });

  it('throws SidParseError with a readable message naming the problem', () => {
    try {
      parseSidFile(buildSidFileBytes({ magic: 'XSID' }));
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(SidParseError);
      expect((error as Error).message).toMatch(/magic/i);
    }
  });
});

describe('parseSidFile header text', () => {
  it('decodes header text as Windows-1252, up to the first NUL', () => {
    // 0xf6 is ö, 0x80 the euro sign, 0x99 the trademark sign and 0x81 an undefined byte.
    const file = parseSidFile(
      buildSidFileBytes({ name: 'F\xf6rk\x80\x99\x81', author: 'Ab\x00cd', released: '\xe5' }),
    );

    expect(file.name).toBe('Förk€™\ufffd');
    expect(file.author).toBe('Ab');
    expect(file.released).toBe('å');
  });

  it('keeps trailing spaces', () => {
    expect(parseSidFile(buildSidFileBytes({ name: 'Padded   ' })).name).toBe('Padded   ');
  });

  it('reads a text field that fills its 32 bytes with no terminator whole', () => {
    const name = 'N'.repeat(32);
    const file = parseSidFile(buildSidFileBytes({ version: 1, name, author: 'Author' }));

    expect(file.name).toBe(name);
    expect(file.author).toBe('Author');
  });

  it('reads the fixed 32-byte fields of a v4 header even when its text looks packed', () => {
    const textBytes = [...ascii('Short'), 0, ...ascii('Mid'), 0, ...ascii('End')];

    const file = parseSidFile(buildSidFileBytes({ version: 4, textBytes }));

    expect(file.name).toBe('Short');
    expect(file.author).toBe('');
    expect(file.released).toBe('');
  });

  it('reads a v5 header whose text is packed with padding between the fields', () => {
    const textBytes = [
      ...ascii('Short Name'),
      0,
      0,
      0,
      ...ascii('Some Author'),
      ...[0, 0, 0, 0, 0],
      ...ascii('2024 Some Label'),
    ];

    const file = parseSidFile(buildSidFileBytes({ version: 5, textBytes }));

    expect(file.name).toBe('Short Name');
    expect(file.author).toBe('Some Author');
    expect(file.released).toBe('2024 Some Label');
  });

  it('reads packed v5 fields longer than 32 bytes, with released filling the area exactly', () => {
    const name = 'N'.repeat(40);
    const author = 'A'.repeat(10);
    const released = 'R'.repeat(44);
    const textBytes = [...ascii(name), 0, ...ascii(author), 0, ...ascii(released)];
    expect(textBytes).toHaveLength(96);

    const file = parseSidFile(buildSidFileBytes({ version: 5, textBytes }));

    expect(file.name).toBe(name);
    expect(file.author).toBe(author);
    expect(file.released).toBe(released);
  });

  it('reads a v5 header of ordinary 32-byte fields the same way a v4 one would', () => {
    const file = parseSidFile(
      buildSidFileBytes({ version: 5, name: 'Name', author: 'Author', released: 'Released' }),
    );

    expect(file.name).toBe('Name');
    expect(file.author).toBe('Author');
    expect(file.released).toBe('Released');
  });

  it("falls back to the fixed fields for the spec's 32-character name example", () => {
    const name = 'TitleThatIsExactly32OfCharacters';
    expect(name).toHaveLength(32);

    const file = parseSidFile(
      buildSidFileBytes({ version: 5, name, author: 'Author', released: 'Released' }),
    );

    expect(file.name).toBe(name);
    expect(file.author).toBe('Author');
    expect(file.released).toBe('Released');
  });

  it('falls back to the fixed fields when the author is empty, which packing cannot express', () => {
    const file = parseSidFile(
      buildSidFileBytes({ version: 5, name: 'Name', author: '', released: 'Released' }),
    );

    expect(file.name).toBe('Name');
    expect(file.author).toBe('');
    expect(file.released).toBe('Released');
  });

  it('falls back to the fixed fields when the text has no terminator at all', () => {
    const file = parseSidFile(buildSidFileBytes({ version: 5, textBytes: ascii('x'.repeat(96)) }));

    expect(file.name).toBe('x'.repeat(32));
    expect(file.author).toBe('x'.repeat(32));
    expect(file.released).toBe('x'.repeat(32));
  });
});

describe('parseSidFile chips before v5', () => {
  it('has a single chip at $D400 for a v2 header and ignores the extra-SID bytes', () => {
    const file = parseSidFile(buildSidFileBytes({ version: 2, byte7a: 0x50, byte7b: 0x60 }));
    expect(file.chips).toEqual([{ address: 0xd400, model: 'unknown' }]);
  });

  it('adds a v3 second chip from the +7A byte', () => {
    const file = parseSidFile(buildSidFileBytes({ version: 3, byte7a: 0x50 }));
    expect(addressesOf(file)).toEqual([0xd400, 0xd500]);
  });

  it('ignores the +7B byte of a v3 header', () => {
    const file = parseSidFile(buildSidFileBytes({ version: 3, byte7a: 0x50, byte7b: 0x60 }));
    expect(addressesOf(file)).toEqual([0xd400, 0xd500]);
  });

  it('adds a v4 third chip from the +7B byte', () => {
    const file = parseSidFile(buildSidFileBytes({ version: 4, byte7a: 0x50, byte7b: 0x42 }));
    expect(addressesOf(file)).toEqual([0xd400, 0xd500, 0xd420]);
  });

  it('lists a v4 third chip second when the second chip byte is 0', () => {
    const file = parseSidFile(buildSidFileBytes({ version: 4, byte7a: 0, byte7b: 0x42 }));
    expect(addressesOf(file)).toEqual([0xd400, 0xd420]);
  });

  it('treats an extra-SID byte of 0 as "none"', () => {
    const file = parseSidFile(buildSidFileBytes({ version: 3, byte7a: 0 }));
    expect(addressesOf(file)).toEqual([0xd400]);
  });

  it.each([
    ['unknown, so the first chip', 0b00, 'mos6581'],
    ['6581', 0b01, 'mos6581'],
    ['8580', 0b10, 'mos8580'],
    ['either', 0b11, 'any'],
  ] as const)('takes a v3 second chip model of %s from bits 6-7', (_name, bits, expected) => {
    const flags = (bits << 6) | (0b01 << 4); // the first chip is a 6581
    const file = parseSidFile(buildSidFileBytes({ version: 3, byte7a: 0x50, flags }));

    expect(file.chips.map((chip) => chip.model)).toEqual(['mos6581', expected]);
  });

  it('takes a v4 third chip model from bits 8-9, and the first chip when they are 0', () => {
    const second = 0b10 << 6;
    const third = 0b10 << 8;
    const first = 0b01 << 4;
    const withThird = parseSidFile(
      buildSidFileBytes({
        version: 4,
        byte7a: 0x50,
        byte7b: 0x60,
        flags: first | second | third,
      }),
    );
    const withoutThird = parseSidFile(
      buildSidFileBytes({ version: 4, byte7a: 0x50, byte7b: 0x60, flags: first | second }),
    );

    expect(withThird.chips.map((chip) => chip.model)).toEqual(['mos6581', 'mos8580', 'mos8580']);
    expect(withoutThird.chips.map((chip) => chip.model)).toEqual(['mos6581', 'mos8580', 'mos6581']);
  });

  it('ignores bits 8-9 on a v3 header, which has no third chip', () => {
    const file = parseSidFile(buildSidFileBytes({ version: 3, byte7a: 0x50, flags: 0b11 << 8 }));
    expect(file.chips).toHaveLength(2);
    expect(file.panning).toEqual({ layout: 'standard', mode: 'direct' });
  });
});

describe('parseSidFile v5 chips', () => {
  const parseV5 = (byte7a: number, byte7b = 0, flags = 0): SidFile =>
    parseSidFile(buildSidFileBytes({ version: 5, byte7a, byte7b, flags }));

  it('has one chip at $D400 when the multi-SID config is 0', () => {
    expect(parseV5(0).chips).toEqual([{ address: 0xd400, model: 'unknown' }]);
  });

  it.each([
    [0, 5, [0xd400, 0xd420, 0xd440, 0xd460, 0xd480]],
    [1, 5, [0xd400, 0xd440, 0xd480, 0xd4c0, 0xd500]],
    [2, 5, [0xd400, 0xd480, 0xd500, 0xd580, 0xd600]],
    [3, 6, [0xd400, 0xd500, 0xd600, 0xd700, 0xde00, 0xdf00]],
    [4, 5, [0xd400, 0xd420, 0xd480, 0xd4a0, 0xd500]],
    [5, 5, [0xd400, 0xd420, 0xd500, 0xd520, 0xd600]],
    [6, 4, [0xd400, 0xd500, 0xde00, 0xdf00]],
  ])('places address config %i with the standard start', (config, count, expected) => {
    expect(addressesOf(parseV5(multiSidConfig(config, count)))).toEqual(expected);
  });

  it.each([
    [0, 0x60, 4, [0xd400, 0xd600, 0xd620, 0xd640]],
    [1, 0x42, 3, [0xd400, 0xd420, 0xd460]],
    [2, 0x50, 3, [0xd400, 0xd500, 0xd580]],
    [3, 0xe0, 3, [0xd400, 0xde00, 0xdf00]],
    [4, 0x50, 4, [0xd400, 0xd500, 0xd520, 0xd580]],
    [5, 0x42, 4, [0xd400, 0xd420, 0xd440, 0xd520]],
    [6, 0x50, 3, [0xd400, 0xd500, 0xd600]],
    [2, 0xfe, 2, [0xd400, 0xdfe0]],
  ])(
    'places address config %i from the explicit start byte %i',
    (config, start, count, expected) => {
      expect(addressesOf(parseV5(multiSidConfig(config, count), start))).toEqual(expected);
    },
  );

  it.each([0x01, 0x40, 0x51, 0x80, 0xde, 0xff])(
    'uses the standard start for the invalid start byte %i',
    (start) => {
      expect(addressesOf(parseV5(multiSidConfig(0, 3), start))).toEqual([0xd400, 0xd420, 0xd440]);
    },
  );

  it('resumes at $DE00 after a step passes $D7E0', () => {
    const file = parseV5(multiSidConfig(0, 6), 0x7a);
    expect(addressesOf(file)).toEqual([0xd400, 0xd7a0, 0xd7c0, 0xd7e0, 0xde00, 0xde20]);
  });

  it('keeps the remaining offset of the step that passes $D7E0', () => {
    const file = parseV5(multiSidConfig(2, 3), 0x7c);
    expect(addressesOf(file)).toEqual([0xd400, 0xd7c0, 0xde40]);
  });

  it.each([
    [0, 15],
    [1, 15],
    [2, 12],
    [3, 6],
    [4, 15],
    [5, 12],
    [6, 4],
  ])('holds config %i to its maximum of %i chips', (config, max) => {
    expect(parseV5(multiSidConfig(config, max)).chips).toHaveLength(max);
    if (max < 15) {
      expect(() => parseV5(multiSidConfig(config, max + 1))).toThrow(SidParseError);
    }
  });

  it('rejects a count beyond the addresses an explicit start leaves', () => {
    expect(() => parseV5(multiSidConfig(3, 4), 0xe0)).toThrow(SidParseError);
  });

  it.each([7, 8, 15])('rejects the reserved address config %i', (config) => {
    expect(() => parseV5(multiSidConfig(config, 2))).toThrow(SidParseError);
  });

  it('rejects a chip count of 1, which a single-chip header writes as 0', () => {
    expect(() => parseV5(multiSidConfig(0, 1))).toThrow(SidParseError);
  });

  it('gives every chip the model of flag bits 4-5 and reads bits 6-9 as panning', () => {
    const flags = (0b10 << 4) | (0b01 << 6) | (0b11 << 8);

    const file = parseV5(multiSidConfig(0, 3), 0, flags);

    expect(file.chips.map((chip) => chip.model)).toEqual(['mos8580', 'mos8580', 'mos8580']);
    expect(file.panning).toEqual({ layout: 'lcr', mode: 'spread' });
  });

  it.each([
    [0b00, 'standard'],
    [0b01, 'lcr'],
    [0b10, 'center-first'],
    [0b11, 'fully-centered'],
  ] as [number, SidPanningLayout][])('decodes panning layout bits %i as %s', (bits, layout) => {
    expect(parseV5(0, 0, bits << 6).panning.layout).toBe(layout);
  });

  it.each([
    [0b00, 'direct'],
    [0b01, 'reverse'],
    [0b10, 'group'],
    [0b11, 'spread'],
  ] as [number, SidPanningMode][])('decodes panning mode bits %i as %s', (bits, mode) => {
    expect(parseV5(0, 0, bits << 8).panning.mode).toBe(mode);
  });

  it('reads the FM flag from bit 11 of a v5 header only', () => {
    expect(parseV5(0, 0, FLAGS_FM).fm).toBe(true);
    expect(parseV5(0, 0, 0).fm).toBe(false);
    expect(parseSidFile(buildSidFileBytes({ version: 4, flags: FLAGS_FM })).fm).toBe(false);
  });

  it('allows a chip in $DF00-$DFFF when there is no FM chip', () => {
    expect(addressesOf(parseV5(multiSidConfig(3, 6))).at(-1)).toBe(0xdf00);
  });

  it('allows FM beside chips that stop short of $DF00', () => {
    const file = parseV5(multiSidConfig(3, 5), 0, FLAGS_FM);
    expect(file.fm).toBe(true);
    expect(addressesOf(file).at(-1)).toBe(0xde00);
  });

  it.each([
    ['config 3 reaching $DF00', multiSidConfig(3, 6), 0],
    ['config 6 reaching $DF00', multiSidConfig(6, 4), 0],
    ['an explicit start at $DFE0', multiSidConfig(0, 2), 0xfe],
  ])('rejects FM with a chip overlapping its range: %s', (_name, byte7a, byte7b) => {
    expect(() => parseV5(byte7a, byte7b, FLAGS_FM)).toThrow(SidParseError);
  });
});

describe('parseSidFile embedded song lengths', () => {
  // The first three entries of the spec's Human_Race example: 2:44.554, 1:16.810 and 1:04.158.
  const humanRaceTable = [0x02, 0x44, 0x05, 0x54, 0x01, 0x16, 0x08, 0x10, 0x01, 0x04, 0x01, 0x58];

  it('reads the BCD table into milliseconds and leaves it out of the payload', () => {
    const file = parseSidFile(
      buildSidFileBytes({
        version: 5,
        songs: 3,
        flags: FLAGS_SONG_LENGTHS,
        payload: [0xa9, 0x00, 0x60],
        trailer: humanRaceTable,
      }),
    );

    expect(file.songLengthsMs).toEqual([164_554, 76_810, 64_158]);
    expect(file.data).toEqual(new Uint8Array([0xa9, 0x00, 0x60]));
  });

  it('leaves the table out of the payload of an embedded-load-address file too', () => {
    const file = parseSidFile(
      buildSidFileBytes({
        version: 5,
        songs: 3,
        loadAddress: 0,
        flags: FLAGS_SONG_LENGTHS,
        payload: [0x34, 0x12, 0xa9, 0x00, 0x60],
        trailer: humanRaceTable,
      }),
    );

    expect(file.loadAddress).toBe(0x1234);
    expect(file.data).toEqual(new Uint8Array([0xa9, 0x00, 0x60]));
  });

  it('is null, with the whole payload kept, when bit 10 is clear', () => {
    const file = parseSidFile(
      buildSidFileBytes({ version: 5, songs: 3, payload: [0xa9, 0x00, 0x60, ...humanRaceTable] }),
    );

    expect(file.songLengthsMs).toBeNull();
    expect(file.data).toHaveLength(3 + humanRaceTable.length);
  });

  it('is not read from a header before v5, where bit 10 means nothing', () => {
    const file = parseSidFile(
      buildSidFileBytes({
        version: 4,
        songs: 3,
        flags: FLAGS_SONG_LENGTHS,
        payload: [0xa9, 0x00, 0x60, ...humanRaceTable],
      }),
    );

    expect(file.songLengthsMs).toBeNull();
    expect(file.data).toHaveLength(3 + humanRaceTable.length);
  });

  it('rejects a table longer than what follows the header', () => {
    const bytes = buildSidFileBytes({
      version: 5,
      songs: 5,
      flags: FLAGS_SONG_LENGTHS,
      payload: [],
      trailer: [0x00, 0x01, 0x00, 0x00],
    });

    expect(() => parseSidFile(bytes)).toThrow(SidParseError);
  });

  it.each([
    ['seconds above 59', [0x01, 0x60, 0x00, 0x00]],
    ['a non-BCD digit', [0x0a, 0x00, 0x00, 0x00]],
    ['a non-BCD millisecond digit', [0x00, 0x01, 0x00, 0x0f]],
    ['a nonzero millisecond high digit', [0x00, 0x01, 0x10, 0x00]],
  ])('rejects an entry with %s', (_name, entry) => {
    const bytes = buildSidFileBytes({
      version: 5,
      flags: FLAGS_SONG_LENGTHS,
      trailer: entry,
    });

    expect(() => parseSidFile(bytes)).toThrow(SidParseError);
  });
});

describe('HVSC #86 header cases', () => {
  interface Expected {
    readonly id: string;
    readonly format: 'PSID' | 'RSID';
    readonly version: number;
    readonly name: string;
    readonly author: string;
    readonly released: string;
    readonly addresses: readonly number[];
    readonly model: SidModel;
    readonly fm?: true;
    readonly panning?: { layout: SidPanningLayout; mode: SidPanningMode };
  }

  const run = (from: number, step: number, count: number): number[] =>
    Array.from({ length: count }, (_, i) => from + i * step);

  const expectations: readonly Expected[] = [
    {
      id: 'master-and-servant',
      format: 'PSID',
      version: 2,
      name: 'Master & Servant',
      author: 'Attila Fekete (Izzy)',
      released: '1998 Singular Crew',
      addresses: [0xd400],
      model: 'mos8580',
    },
    {
      id: '12345',
      format: 'RSID',
      version: 2,
      name: '12345',
      author: 'Beal',
      released: '1988 Beal',
      addresses: [0xd400],
      model: 'mos6581',
    },
    {
      id: 'hallows-eve-2sid',
      format: 'PSID',
      version: 3,
      name: 'Hallows Eve',
      author: 'skeleT',
      released: '2024 skeleT',
      addresses: [0xd400, 0xd420],
      model: 'mos8580',
    },
    {
      id: 'devils-residence-3sid',
      format: 'PSID',
      version: 4,
      name: "Devil's ReSIDence",
      author: 'Pigu',
      released: '2017 Pigu',
      addresses: [0xd400, 0xd420, 0xd440],
      model: 'mos6581',
    },
    {
      id: 'quad-core-4sid',
      format: 'PSID',
      version: 5,
      name: 'Quad Core',
      author: 'László Vincze (Vincenzo)',
      released: '2017 Singular Crew',
      addresses: run(0xd400, 0x20, 4),
      model: 'mos8580',
    },
    {
      id: 'foerklaedd-gud-7sid',
      format: 'PSID',
      version: 5,
      name: 'Förklädd Gud',
      author: 'Linus Åkesson (lft)',
      released: '2001 lft',
      addresses: run(0xd400, 0x20, 7),
      model: 'mos6581',
    },
    {
      id: 'tuneful-eight-8sid',
      format: 'PSID',
      version: 5,
      name: 'The Tuneful Eight',
      author: 'LMan',
      released: '2019 The Tuneful Eight',
      addresses: [0xd400, 0xd420, 0xd480, 0xd4a0, 0xd500, 0xd520, 0xd580, 0xd5a0],
      model: 'mos8580',
    },
    {
      id: 'sugar-plum-fairy-10sid',
      format: 'RSID',
      version: 5,
      name: 'Dance of the Sugar Plum Fairy',
      author: 'David Youd',
      released: '2019 David Youd',
      addresses: run(0xd400, 0x20, 10),
      model: 'mos8580',
    },
    {
      id: '4sid-example-tune',
      format: 'PSID',
      version: 5,
      name: '4SID Example-Tune',
      author: 'Mihály Horváth (Hermit)',
      released: '2022 Hermit',
      addresses: run(0xd400, 0x20, 4),
      model: 'mos8580',
      panning: { layout: 'center-first', mode: 'reverse' },
    },
    {
      id: 'decline-fm',
      format: 'PSID',
      version: 5,
      name: 'Decline',
      author: 'Matt Simmonds (4-Mat)',
      released: '2017 Ate Bit',
      addresses: [0xd400],
      model: 'mos6581',
      fm: true,
    },
    {
      id: 'parodius-nes-fm-2sid',
      format: 'PSID',
      version: 5,
      name: 'Parodius (NES)',
      author: 'Hiroshi Takeyasu & Tomoya Tomita',
      released: '2025 Bansai/BSI Labs',
      addresses: [0xd400, 0xd420],
      model: 'mos8580',
      fm: true,
    },
    {
      id: 'embukyaku-fm',
      format: 'PSID',
      version: 5,
      name: 'Embukyaku',
      author: 'Michael P. Bridgewater (Mibri)',
      released: '2021 Atlantis/MultiStyle Labs/Pretzel Logic',
      addresses: [0xd400],
      model: 'mos8580',
      fm: true,
    },
    {
      id: 'rollin-with-tha-mouse-fm',
      format: 'RSID',
      version: 5,
      name: "Rollin' with Tha Mouse",
      author: 'Michael P. Bridgewater (Mibri)',
      released: '2022 Atlantis/Genesis Project/Xentax',
      addresses: [0xd400],
      model: 'mos8580',
      fm: true,
    },
    {
      id: 'munich-98-3-fm',
      format: 'PSID',
      version: 2,
      name: 'Munich 98,3 FM',
      author: 'MSK, Fanta & Mitch',
      released: '2007 MSK, Fanta & Mitch',
      addresses: [0xd400],
      model: 'mos8580',
    },
  ];

  it.each(expectations)('parses $id', (expected) => {
    const fixture = HVSC_HEADER_CASES.find((candidate) => candidate.id === expected.id);
    if (!fixture) {
      throw new Error(`header case "${expected.id}" not found`);
    }

    const file = parseSidFile(decodeBundledTune(fixture.base64));

    expect(file.format).toBe(expected.format);
    expect(file.version).toBe(expected.version);
    expect(file.name).toBe(expected.name);
    expect(file.author).toBe(expected.author);
    expect(file.released).toBe(expected.released);
    expect(addressesOf(file)).toEqual(expected.addresses);
    expect(file.chips.every((chip) => chip.model === expected.model)).toBe(true);
    expect(file.fm).toBe(expected.fm ?? false);
    expect(file.panning).toEqual(expected.panning ?? { layout: 'standard', mode: 'direct' });
    expect(file.loadAddress).toBeGreaterThan(0);
    expect(file.data.length).toBeGreaterThan(0);
  });
});

describe('bundled tunes', () => {
  it('parses InSID3 Out as PSID v2, 1 subtune, PAL/6581', () => {
    const tune = BUNDLED_TUNES.find((t) => t.id === 'insid3-out');
    if (!tune) {
      throw new Error('bundled tune "insid3-out" not found');
    }

    const file = parseSidFile(decodeBundledTune(tune.base64));

    expect(file.format).toBe('PSID');
    expect(file.version).toBe(2);
    expect(file.songs).toBe(1);
    expect(file.clock).toBe('pal');
    expect(file.chips).toEqual([{ address: 0xd400, model: 'mos6581' }]);
  });

  it('parses Still Time as PSID v2, 1 subtune, PAL/8580', () => {
    const tune = BUNDLED_TUNES.find((t) => t.id === 'still-time');
    if (!tune) {
      throw new Error('bundled tune "still-time" not found');
    }

    const file = parseSidFile(decodeBundledTune(tune.base64));

    expect(file.format).toBe('PSID');
    expect(file.version).toBe(2);
    expect(file.songs).toBe(1);
    expect(file.clock).toBe('pal');
    expect(file.chips).toEqual([{ address: 0xd400, model: 'mos8580' }]);
  });
});

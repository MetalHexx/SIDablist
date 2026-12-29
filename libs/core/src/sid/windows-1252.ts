// Windows-1252 differs from Latin-1 only in 0x80-0x9F. The five bytes it leaves undefined decode to
// U+FFFD.
const HIGH_CONTROL_RANGE_START = 0x80;
const HIGH_CONTROL_RANGE_END = 0x9f;
const CP1252_0x80_TO_0x9F =
  '\u20ac\ufffd\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\ufffd\u017d\ufffd' +
  '\ufffd\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\ufffd\u017e\u0178';

/**
 * Bytes per `String.fromCharCode` call: a spread of the whole input overflows the stack on a
 * multi-megabyte file.
 */
const CHUNK_LENGTH = 8192;

/** Decodes Windows-1252 bytes to a string, in chunks so input of any size is safe. */
export function decodeWindows1252(bytes: Uint8Array): string {
  const chunks: string[] = [];
  const codes = new Array<number>(Math.min(CHUNK_LENGTH, bytes.length));
  for (let start = 0; start < bytes.length; start += CHUNK_LENGTH) {
    const end = Math.min(start + CHUNK_LENGTH, bytes.length);
    codes.length = end - start;
    for (let i = start; i < end; i++) {
      const byte = bytes[i];
      codes[i - start] =
        byte >= HIGH_CONTROL_RANGE_START && byte <= HIGH_CONTROL_RANGE_END
          ? CP1252_0x80_TO_0x9F.charCodeAt(byte - HIGH_CONTROL_RANGE_START)
          : byte;
    }
    chunks.push(String.fromCharCode(...codes));
  }
  return chunks.join('');
}

/**
 * A silent PSID v2 titled `title`, loaded at $1000, whose init ($1000) and play ($1003) return at
 * once. Distinct titles make distinct tunes.
 */
export function sid(title: string): Uint8Array {
  const bytes = new Uint8Array(124 + 6);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode('PSID'), 0);
  view.setUint16(4, 2);
  view.setUint16(6, 124);
  view.setUint16(10, 0x1000);
  view.setUint16(12, 0x1003);
  view.setUint16(14, 1);
  view.setUint16(16, 1);
  bytes.set(new TextEncoder().encode(title), 22);
  bytes.set([0x00, 0x10, 0x60, 0x60, 0x60, 0x60], 124);
  return bytes;
}

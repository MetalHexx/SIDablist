/** What the header says about a tune beside its title. */
export interface SidCredits {
  readonly author?: string;
  /** A year and who released it, such as `1987 Thalamus`. */
  readonly released?: string;
}

/**
 * A silent PSID v2 titled `title`, loaded at $1000, whose init ($1000) and play ($1003) return at
 * once. Distinct titles or credits make distinct tunes. Each text is cut to the header's 32 bytes.
 */
export function sid(title: string, { author = '', released = '' }: SidCredits = {}): Uint8Array {
  const bytes = new Uint8Array(124 + 6);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode('PSID'), 0);
  view.setUint16(4, 2);
  view.setUint16(6, 124);
  view.setUint16(10, 0x1000);
  view.setUint16(12, 0x1003);
  view.setUint16(14, 1);
  view.setUint16(16, 1);
  const text = (value: string, offset: number): void => {
    bytes.set(new TextEncoder().encode(value).subarray(0, 32), offset);
  };
  text(title, 22);
  text(author, 54);
  text(released, 86);
  bytes.set([0x00, 0x10, 0x60, 0x60, 0x60, 0x60], 124);
  return bytes;
}

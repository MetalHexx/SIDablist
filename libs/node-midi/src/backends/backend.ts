/** The output a release thread owns: the native device, or a fake that discards what it is sent. */
export interface MidiBackendOutput {
  /**
   * Opens the named output. Returns false when no output has that name any more; throws when the
   * output exists but cannot be opened (Windows, with another program holding it).
   */
  open(name: string): boolean;
  /** Puts `data[offset .. offset + length)` on the wire. Throws when the output has failed. */
  send(data: Uint8Array, offset: number, length: number): void;
  /** Releases the output. Never throws: an output that is already gone has nothing left to release. */
  close(): void;
}

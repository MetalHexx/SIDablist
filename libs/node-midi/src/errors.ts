/** `open` named an output that is not in the list (or that vanished between listing and opening). */
export class MidiOutputMissingError extends Error {
  override readonly name = 'MidiOutputMissingError';
}

/** `open` named an output another program holds. Windows reports this; CoreMIDI and ALSA never refuse. */
export class MidiOutputInUseError extends Error {
  override readonly name = 'MidiOutputInUseError';
}

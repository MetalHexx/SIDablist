import { VOICE_CONTROL_REGISTERS, createRegisterFrame, type SidFrame } from '@sidablist/core';

/**
 * Makes the builder of the frame that lets go of all three voices' notes and writes nothing else.
 * The frame it returns is reused by its next call, so a caller hands it on before asking again.
 */
export function createGateOff(): () => SidFrame {
  const frame = createRegisterFrame();
  return () => {
    for (const register of VOICE_CONTROL_REGISTERS) frame.onSidWrite(register, 0);
    return frame.takeSnapshot();
  };
}

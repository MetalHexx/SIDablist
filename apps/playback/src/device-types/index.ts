import type { DeviceType } from '@live-sid/core';
import { TEENSYROM } from './teensyrom/index.js';

/** Every make of hardware the app knows. Every device, typed or not, plays ASID over MIDI. */
export const DEVICE_TYPES: readonly DeviceType[] = [TEENSYROM];

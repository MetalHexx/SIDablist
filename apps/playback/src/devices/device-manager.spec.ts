import type { DeviceId, DeviceStateEntry } from '@live-sid/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { aDevice, DoubleMidi, FakeTime, ManualTimers, settle } from '../testing/doubles.js';
import { createDeviceManager, IN_USE_RETRY_MS, type DeviceManager } from './device-manager.js';

interface Rig {
  readonly midi: DoubleMidi;
  readonly timers: ManualTimers;
  readonly manager: DeviceManager;
  readonly changes: { outputs: readonly string[]; states: readonly DeviceStateEntry[] }[];
  readonly unavailable: DeviceId[];
}

function rig(outputs: readonly string[]): Rig {
  const time = new FakeTime();
  const midi = new DoubleMidi(time, outputs);
  const timers = new ManualTimers();
  const changes: Rig['changes'] = [];
  const unavailable: DeviceId[] = [];
  const manager: DeviceManager = createDeviceManager({
    midi,
    time,
    timers,
    onChange: () => changes.push({ outputs: manager.outputs, states: manager.states }),
    onUnavailable: (id) => unavailable.push(id),
  });
  return { midi, timers, manager, changes, unavailable };
}

const stateOf = (r: Rig, id = 'dev-1') => r.manager.states.find((s) => s.device === id)?.state;

describe('device manager', () => {
  let r: Rig;
  beforeEach(() => {
    r = rig(['TeensyROM']);
  });

  it('opens a present output and reports it available once, with a sink over its port', async () => {
    r.manager.setDevices([aDevice()]);
    await settle();
    expect(stateOf(r)).toBe('available');
    expect(r.changes).toEqual([
      { outputs: ['TeensyROM'], states: [{ device: 'dev-1', state: 'available' }] },
    ]);
    const open = r.manager.available('dev-1');
    expect(open?.port).toBe(r.midi.portsOn('TeensyROM')[0]);
    expect(open?.sink).toBeDefined();
  });

  it('reports an output absent from the list as missing, and opens it when it appears', async () => {
    r.midi.unplug('TeensyROM');
    r.manager.setDevices([aDevice()]);
    await settle();
    expect(stateOf(r)).toBe('missing');
    expect(r.manager.available('dev-1')).toBeNull();

    r.midi.plug('TeensyROM');
    await settle();
    expect(stateOf(r)).toBe('available');
  });

  it('closes the port when the output disappears, and reopens a new one when it returns', async () => {
    r.manager.setDevices([aDevice()]);
    await settle();
    r.midi.unplug('TeensyROM');
    expect(stateOf(r)).toBe('missing');
    expect(r.midi.ports[0].closed).toBe(true);
    expect(r.unavailable).toEqual(['dev-1']);

    r.midi.plug('TeensyROM');
    await settle();
    expect(stateOf(r)).toBe('available');
    expect(r.midi.ports).toHaveLength(2);
    expect(r.midi.ports[1].closed).toBe(false);
  });

  it('reports an output another program holds as in use and retries every 2 s while switched on', async () => {
    r.midi.setInUse('TeensyROM', true);
    r.manager.setDevices([aDevice()]);
    await settle();
    expect(stateOf(r)).toBe('in-use');
    expect(r.timers.running(IN_USE_RETRY_MS)).toBe(1);

    r.timers.fire(IN_USE_RETRY_MS);
    await settle();
    expect(stateOf(r)).toBe('in-use');
    expect(r.changes).toHaveLength(1);

    r.midi.setInUse('TeensyROM', false);
    r.timers.fire(IN_USE_RETRY_MS);
    await settle();
    expect(stateOf(r)).toBe('available');
    expect(r.timers.running(IN_USE_RETRY_MS)).toBe(0);
  });

  it('stops retrying an in-use device once it is switched off', async () => {
    r.midi.setInUse('TeensyROM', true);
    r.manager.setDevices([aDevice()]);
    await settle();
    r.manager.setDevices([aDevice({ on: false })]);
    expect(r.timers.running(IN_USE_RETRY_MS)).toBe(0);
    expect(r.manager.states).toEqual([]);
  });

  it('closes the port at once when the device is switched off or dropped', async () => {
    r.manager.setDevices([aDevice()]);
    await settle();
    r.manager.setDevices([aDevice({ on: false })]);
    expect(r.midi.ports[0].closed).toBe(true);
    expect(r.unavailable).toEqual(['dev-1']);
    expect(r.manager.states).toEqual([]);

    r.manager.setDevices([aDevice()]);
    await settle();
    r.manager.setDevices([]);
    expect(r.midi.ports[1].closed).toBe(true);
  });

  it('treats a failure of the open port as the device going missing', async () => {
    r.manager.setDevices([aDevice()]);
    await settle();
    r.midi.ports[0].fail();
    expect(stateOf(r)).toBe('missing');
    expect(r.midi.ports[0].closed).toBe(true);
    expect(r.unavailable).toEqual(['dev-1']);
    expect(r.changes.at(-1)?.states).toEqual([{ device: 'dev-1', state: 'missing' }]);
  });

  it('keeps a port that arrives after its device was switched off from staying open', async () => {
    r.manager.setDevices([aDevice()]);
    r.manager.setDevices([aDevice({ on: false })]);
    await settle();
    expect(r.midi.ports[0].closed).toBe(true);
    expect(r.manager.states).toEqual([]);
  });

  it('sends outputs when the list changes with no device held', async () => {
    r.midi.plug('Other');
    expect(r.changes).toEqual([{ outputs: ['TeensyROM', 'Other'], states: [] }]);
  });

  it('closes every port on dispose', async () => {
    r.manager.setDevices([aDevice()]);
    await settle();
    await r.manager.dispose();
    expect(r.midi.ports[0].closed).toBe(true);
  });
});

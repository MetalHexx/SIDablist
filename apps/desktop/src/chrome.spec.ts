import { describe, expect, it } from 'vitest';
import { applyChrome, parseChrome, trafficLightPosition, type ChromeTarget } from './chrome.js';

const valid = { background: '#09090b', overlay: '#09090bcc', symbol: '#a1a1aa', barHeight: 36 };

describe('parseChrome', () => {
  it('accepts #rrggbb and #rrggbbaa colors and a height from 24 to 96', () => {
    expect(parseChrome(valid)).toEqual(valid);
    expect(parseChrome({ ...valid, barHeight: 24 })?.barHeight).toBe(24);
    expect(parseChrome({ ...valid, barHeight: 96 })?.barHeight).toBe(96);
  });

  it('rounds a fractional height', () => {
    expect(parseChrome({ ...valid, barHeight: 45.4 })?.barHeight).toBe(45);
  });

  it.each([
    ['a short hex', { background: '#fff' }],
    ['a named color', { overlay: 'red' }],
    ['a css function', { symbol: 'rgb(0,0,0)' }],
    ['a non-hex digit', { background: '#09090g' }],
    ['a missing hash', { background: '09090b' }],
    ['a height below 24', { barHeight: 23 }],
    ['a height above 96', { barHeight: 97 }],
    ['a non-finite height', { barHeight: Number.NaN }],
    ['a string height', { barHeight: '36' }],
  ])('rejects %s', (_name, patch) => {
    expect(parseChrome({ ...valid, ...patch })).toBeNull();
  });

  it('rejects what is not an object, and an object with a missing field', () => {
    for (const raw of [null, undefined, 'x', 7, []]) expect(parseChrome(raw)).toBeNull();
    const { background, overlay, barHeight } = valid;
    expect(parseChrome({ background, overlay, barHeight })).toBeNull();
  });
});

describe('applyChrome', () => {
  function recorder(): { target: ChromeTarget; calls: string[] } {
    const calls: string[] = [];
    return {
      calls,
      target: {
        setBackgroundColor: (color) => calls.push(`background ${color}`),
        setTitleBarOverlay: (o) => calls.push(`overlay ${o.color} ${o.symbolColor} ${o.height}`),
        setWindowButtonPosition: (p) => calls.push(`buttons ${p?.x},${p?.y}`),
      },
    };
  }

  it('sets the overlay on Windows and Linux', () => {
    for (const platform of ['win32', 'linux'] as const) {
      const { target, calls } = recorder();
      applyChrome(target, valid, platform, 'custom');
      expect(calls).toEqual([`background #09090b`, `overlay #09090bcc #a1a1aa 36`]);
    }
  });

  it('centers the traffic lights on macOS', () => {
    const { target, calls } = recorder();
    applyChrome(target, valid, 'darwin', 'custom');
    const { x, y } = trafficLightPosition(36);
    expect(calls).toEqual([`background #09090b`, `buttons ${x},${y}`]);
  });

  it('sets only the background under a native frame, which has no overlay to set', () => {
    for (const platform of ['win32', 'linux', 'darwin'] as const) {
      const { target, calls } = recorder();
      applyChrome(target, valid, platform, 'native');
      expect(calls).toEqual(['background #09090b']);
    }
  });
});

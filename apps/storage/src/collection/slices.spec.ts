import { describe, expect, it } from 'vitest';
import { createWriteTurns } from './slices.js';

function gate(): { readonly open: () => void; readonly passed: Promise<void> } {
  let open: () => void = () => undefined;
  const passed = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, passed };
}

/** Lets everything that can run without a gate opening do so. */
const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe('createWriteTurns', () => {
  it('runs an alone once no during runs, and holds a during that arrives meanwhile', async () => {
    const turns = createWriteTurns();
    const order: string[] = [];
    const listing = gate();
    const removing = gate();
    const first = turns.during(async () => {
      order.push('during');
      await listing.passed;
      order.push('during ends');
    });
    const alone = turns.alone(async () => {
      order.push('alone');
      await removing.passed;
      order.push('alone ends');
    });
    const late = turns.during(async () => {
      order.push('late during');
    });
    const turn = turns.turn().then(() => order.push('turn'));

    await settle();
    expect(order).toEqual(['during', 'turn']);
    listing.open();
    await settle();
    expect(order).toEqual(['during', 'turn', 'during ends', 'alone']);
    removing.open();
    await Promise.all([first, alone, late, turn]);
    expect(order.slice(4)).toEqual(['alone ends', 'late during']);
  });

  it('gives turns while an alone waits for a during, and holds them while it runs', async () => {
    const turns = createWriteTurns();
    const order: string[] = [];
    const listing = gate();
    const removing = gate();
    const during = turns.during(() => listing.passed);
    const alone = turns.alone(() => removing.passed);
    const waiting = turns.turn().then(() => order.push('while waiting'));
    await settle();
    expect(order).toEqual(['while waiting']);

    listing.open();
    await settle();
    const running = turns.turn().then(() => order.push('after'));
    await settle();
    expect(order).toEqual(['while waiting']);

    removing.open();
    await Promise.all([during, alone, waiting, running]);
    expect(order).toEqual(['while waiting', 'after']);
  });

  it('runs one alone at a time', async () => {
    const turns = createWriteTurns();
    const order: string[] = [];
    const held = gate();
    const first = turns.alone(async () => {
      await held.passed;
      order.push('first');
    });
    const second = turns.alone(async () => {
      order.push('second');
    });
    await settle();
    expect(order).toEqual([]);
    held.open();
    await Promise.all([first, second]);
    expect(order).toEqual(['first', 'second']);
  });

  it('keeps writes made while alone, in order, and runs them before any turn or during', async () => {
    const turns = createWriteTurns();
    const order: string[] = [];
    const held = gate();
    const alone = turns.alone(() => held.passed);
    const turn = turns.turn().then(() => order.push('turn'));
    const during = turns.during(async () => {
      order.push('during');
    });
    const one = turns.write(() => order.push('one'));
    const failed = expect(
      turns.write(() => {
        throw new Error('two failed');
      }),
    ).rejects.toThrow('two failed');
    const three = turns.write(() => order.push('three'));

    await settle();
    expect(order).toEqual([]);
    held.open();
    await Promise.all([alone, turn, during, one, failed, three]);
    expect(order.slice(0, 2)).toEqual(['one', 'three']);
    expect(order).toHaveLength(4);
  });

  it('writes at once when nobody is alone', () => {
    const turns = createWriteTurns();
    const written: number[] = [];
    void turns.write(() => written.push(1));
    expect(written).toEqual([1]);
  });

  it('runs what write holds when flushed, the alone not over', () => {
    const turns = createWriteTurns();
    const written: number[] = [];
    void turns.alone(() => gate().passed);
    void turns.write(() => written.push(1));
    void turns.write(() => written.push(2));
    expect(written).toEqual([]);
    turns.flush();
    expect(written).toEqual([1, 2]);
  });

  it('runs the held writes and lets the jobs on when the alone fails', async () => {
    const turns = createWriteTurns();
    const written: number[] = [];
    const alone = turns.alone(async () => {
      void turns.write(() => written.push(1));
      throw new Error('no');
    });
    await expect(alone).rejects.toThrow('no');
    await turns.turn();
    expect(written).toEqual([1]);
  });
});

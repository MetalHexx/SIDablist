import type {
  FarEndConsumption,
  Frames,
  Milliseconds,
  SidFrame,
  SidModel,
  SidSink,
  SinkCapabilities,
} from '@sidablist/core';

const HOLDS_NOTHING_CAPABILITIES: SinkCapabilities = {
  perWriteOffsets: false,
  cancellation: false,
  scheduleAheadMs: null,
  preservesWriteOrder: false,
};

const UNKNOWN_CONSUMPTION: FarEndConsumption = { kind: 'unknown', inFlight: 0 };

/** Takes a copy of each frame the engine delivers, as it passes, so the deck can shape it again. */
export interface FrameKeeper {
  keep(frame: SidFrame, frameNumber: Frames, dueAtMs: Milliseconds, catchUpClamped: boolean): void;
}

/**
 * The `SidSink` a deck's engine is given. It forwards every call to the deck's current output, or
 * counts and drops them when there is none (a sink that holds nothing: every frame has passed).
 *
 * It exists to map the sink's own counts onto stream frames. It remembers the deck's stream frame
 * at the last `begin` or `reset` (`base`) and counts the deliveries since, so `firstUnsent()` names
 * the first stream frame the sink has not passed: the frame a command lands on, and where a rewind
 * starts replacing.
 *
 * It swallows `retime`. The package's frames carry exact due times from the driven clock, and a
 * tempo change takes effect from its landing frame by re-rendering, so the frames already held
 * were rightly timed at the old tempo; the engine's retime on a tempo change would re-time them
 * wrongly. It allocates nothing per frame.
 *
 * It hands every frame the engine delivers to the deck's keeper (when it has one) before forwarding
 * it, and `redeliver` forwards a frame the deck shaped again, which the keeper already holds.
 *
 * A sink can be shared through a take-over: `join` takes one whose far end another deck left
 * playing, and counts from the deliveries it had by then; `release` lets go of one and leaves it
 * playing.
 */
export class SinkTap implements SidSink {
  private target: SidSink | null = null;
  private delivered = 0;
  private streamAtMark = 0;
  private begins = 0;
  /** How many deliveries the output had been given before this tap joined it; 0 for one it began. */
  private joinedAt = 0;
  /** `join` was called and the engine has not begun since: its `reset` and `begin` are not sent on. */
  private joining = false;

  /**
   * `streamFrame` reads the deck's stream frame: the frame the next delivery will carry. `keeper`
   * reads who keeps the frames delivered, which changes when the deck's restore ring is rebuilt.
   */
  constructor(
    private readonly streamFrame: () => number,
    private readonly keeper: () => FrameKeeper | null,
  ) {}

  get capabilities(): SinkCapabilities {
    return this.target === null ? HOLDS_NOTHING_CAPABILITIES : this.target.capabilities;
  }

  /** The stream frame at the last `begin` or `reset`: delivery 0 since then carries it. */
  get base(): number {
    return this.streamAtMark;
  }

  /** How many times the engine has called `begin`. */
  get beginCount(): number {
    return this.begins;
  }

  /** The first stream frame the sink has not passed: the next frame not yet sent. */
  firstUnsent(): number {
    return this.streamAtMark + this.passedCount();
  }

  /** Whether `sink` is the output. */
  isOn(sink: SidSink): boolean {
    return this.target === sink;
  }

  begin(tune: { readonly chipModel: SidModel }): void {
    this.begins++;
    this.mark();
    if (!this.joining) {
      this.target?.begin(tune);
      return;
    }
    this.joining = false;
    // Asking to drop from past the end drops nothing and answers with the deliveries so far.
    this.joinedAt = this.target?.replaceFrom(Number.MAX_SAFE_INTEGER) ?? 0;
  }

  end(): void {
    this.target?.end();
  }

  deliver(
    frame: SidFrame,
    frameNumber: Frames,
    dueAtMs: Milliseconds,
    catchUpClamped: boolean,
  ): void {
    this.delivered++;
    this.keeper()?.keep(frame, frameNumber, dueAtMs, catchUpClamped);
    this.target?.deliver(frame, frameNumber, dueAtMs, catchUpClamped);
  }

  /**
   * Delivers a frame the deck shaped again, in place of one `replaceFrom` dropped. The keeper is
   * not told: it holds the frame already.
   */
  redeliver(
    frame: SidFrame,
    frameNumber: Frames,
    dueAtMs: Milliseconds,
    catchUpClamped: boolean,
  ): void {
    this.delivered++;
    this.target?.deliver(frame, frameNumber, dueAtMs, catchUpClamped);
  }

  deliverNow(frame: SidFrame): void {
    this.target?.deliverNow(frame);
  }

  retime(): void {
    // Swallowed on purpose: see the class comment.
  }

  reset(): void {
    this.mark();
    if (!this.joining) this.target?.reset();
  }

  readAt(): FarEndConsumption {
    return this.target === null ? UNKNOWN_CONSUMPTION : this.target.readAt();
  }

  passedCount(): number {
    // Below 0 while the output still holds frames from before this tap joined it.
    return this.target === null
      ? this.delivered
      : Math.max(0, this.target.passedCount() - this.joinedAt);
  }

  replaceFrom(fromCount: number): number {
    const target = this.target;
    if (target !== null) {
      this.delivered = target.replaceFrom(this.joinedAt + fromCount) - this.joinedAt;
    }
    return this.delivered;
  }

  /**
   * Takes `sink`, whose far end is already playing: the engine's next `reset` and `begin` are not
   * sent on, and the counts run from the deliveries the sink has by that `begin`.
   */
  join(sink: SidSink): void {
    this.target = sink;
    this.joinedAt = 0;
    this.joining = true;
  }

  /** Lets go of the output and sends it nothing. Returns it, or null when there was none. */
  release(): SidSink | null {
    const released = this.target;
    this.target = null;
    this.joinedAt = 0;
    this.joining = false;
    return released;
  }

  /**
   * Points the tap at `next`: the old output is reset and ended, and a deck that is rendering
   * (`begun`) starts the new one with the tune's chip model. `base` is the stream frame the new
   * output's first delivery will carry.
   */
  switchTo(next: SidSink | null, base: number, begun: SidModel | null): void {
    const previous = this.target;
    if (previous !== null) {
      previous.reset();
      previous.end();
    }
    this.target = next;
    this.streamAtMark = base;
    this.delivered = 0;
    this.joinedAt = 0;
    this.joining = false;
    if (begun !== null) next?.begin({ chipModel: begun });
  }

  private mark(): void {
    this.streamAtMark = this.streamFrame();
    this.delivered = 0;
    this.joinedAt = 0;
  }
}

/** How far a press may travel and still be a click. */
const DRAG_THRESHOLD_PX = 5;

/** Where the pointer is, and which modifier keys are held. */
export interface PointerPoint {
  readonly x: number;
  readonly y: number;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly metaKey: boolean;
}

/** What to do as one press is followed. */
export interface PointerGesture {
  /** The press was released without having moved 5 px. */
  onclick?: (point: PointerPoint) => void;
  /** A drag begins; returning false drops the gesture, and nothing more is called. */
  onstart?: (point: PointerPoint) => boolean | void;
  /** Once an animation frame while dragging, whether the pointer moved or not. */
  onframe?: (point: PointerPoint) => void;
  /** The drag was released; `onframe` has just run with this same point. */
  ondrop?: (point: PointerPoint) => void;
  /** Escape while dragging, a lost pointer, a lost window, or the returned function. */
  oncancel?: () => void;
  /** Captures the pointer, so that this element's cursor holds for the whole gesture. */
  capture?: HTMLElement;
}

type Modifiers = Pick<PointerPoint, 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>;

const modifiers = ({ ctrlKey, altKey, shiftKey, metaKey }: Modifiers): Modifiers => ({
  ctrlKey,
  altKey,
  shiftKey,
  metaKey,
});

const toPoint = (event: PointerEvent): PointerPoint => ({
  x: event.clientX,
  y: event.clientY,
  ...modifiers(event),
});

/**
 * Follows the press that `event` began to its end, listening on the window, so that it does not
 * matter whether the element pressed is still in the page. Exactly one of `onclick`, `ondrop` and
 * `oncancel` ends it (none when `onstart` drops it). The returned function cancels it.
 */
export function trackPointer(event: PointerEvent, gesture: PointerGesture): () => void {
  const view = event.view ?? window;
  const { capture } = gesture;
  const { pointerId, clientX: startX, clientY: startY } = event;
  const listeners = new AbortController();
  let point = toPoint(event);
  let dragging = false;
  let ended = false;
  let frame = 0;

  /** Takes down the listeners, the frame loop and the capture. */
  function end(): void {
    ended = true;
    listeners.abort();
    view.cancelAnimationFrame(frame);
    if (capture?.hasPointerCapture(pointerId)) capture.releasePointerCapture(pointerId);
  }

  function cancel(): void {
    if (ended) return;
    end();
    gesture.oncancel?.();
  }

  function tick(): void {
    frame = view.requestAnimationFrame(tick);
    gesture.onframe?.(point);
  }

  function move(moved: PointerEvent): void {
    point = toPoint(moved);
    if (dragging || Math.hypot(point.x - startX, point.y - startY) < DRAG_THRESHOLD_PX) return;
    dragging = true;
    if (gesture.onstart?.(point) === false) end();
    // `onstart` may itself have cancelled.
    else if (!ended) frame = view.requestAnimationFrame(tick);
  }

  function release(released: PointerEvent): void {
    // A release can be the first event to show that the pointer has moved.
    move(released);
    if (ended) return;
    end();
    if (!dragging) {
      gesture.onclick?.(point);
      return;
    }
    gesture.onframe?.(point);
    gesture.ondrop?.(point);
  }

  function key(pressed: KeyboardEvent): void {
    point = { ...point, ...modifiers(pressed) };
    if (pressed.type !== 'keydown' || pressed.key !== 'Escape' || !dragging) return;
    pressed.preventDefault();
    pressed.stopImmediatePropagation();
    cancel();
  }

  const options = { capture: true, signal: listeners.signal };
  const own = (handle: (pointer: PointerEvent) => void) => (pointer: PointerEvent) => {
    if (pointer.pointerId === pointerId) handle(pointer);
  };
  view.addEventListener('pointermove', own(move), options);
  view.addEventListener('pointerup', own(release), options);
  view.addEventListener('pointercancel', own(cancel), options);
  view.addEventListener('keydown', key, options);
  view.addEventListener('keyup', key, options);
  // In the capture phase the window also hears every element's blur.
  view.addEventListener('blur', (blurred) => blurred.target === view && cancel(), options);

  try {
    capture?.setPointerCapture(pointerId);
  } catch {
    // Capture throws when the pointer is already up; the window's listeners follow it without.
  }

  return cancel;
}

/**
 * A value that moves too often to be a prop. The component hands over how it paints one and gets back the way to stop;
 * whoever has the value calls `paint` as it moves, and nothing reactive runs.
 */
export type Live<T> = (paint: (value: T) => void) => () => void;

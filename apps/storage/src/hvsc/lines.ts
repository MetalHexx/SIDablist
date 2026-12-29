/** Lines of `text` without their line ends, read lazily so a caller can stop between lines. */
export function* linesOf(text: string): Generator<string> {
  for (let from = 0; from <= text.length;) {
    let end = text.indexOf('\n', from);
    if (end === -1) end = text.length;
    const stop = end > from && text.charCodeAt(end - 1) === 13 ? end - 1 : end;
    yield text.slice(from, stop);
    from = end + 1;
  }
}

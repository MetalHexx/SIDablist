/**
 * The last `lines` lines of a dev log, optionally only those from one source (the `[name] ` prefix
 * every line carries) and only those matching a regular expression. The filters apply first, so
 * `lines` counts matches.
 */
export function filterLog(text, { source, grep, lines = 50 } = {}) {
  const pattern = grep === undefined ? null : new RegExp(grep);
  const prefix = source === undefined ? null : `[${source}] `;
  return text
    .split(/\r?\n/)
    .filter((line) => line !== '')
    .filter((line) => prefix === null || line.startsWith(prefix))
    .filter((line) => pattern === null || pattern.test(line))
    .slice(-lines);
}

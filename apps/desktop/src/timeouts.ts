/**
 * How long storage gets to stop, from a quit and from a development reload. Storage is told to stop
 * during a removal, one statement of it can hold the database for a second or two, and storage then
 * writes what was waiting on it. A quit ends as soon as it exits.
 */
export const STORAGE_STOP_TIMEOUT_MS = 5000;

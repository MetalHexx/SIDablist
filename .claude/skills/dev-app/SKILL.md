---
name: dev-app
description: Start, reuse, look at and read the logs of the running Live SID app in development. Load this before running the app, taking a screenshot of it, driving its UI, attaching to the playback or storage process, or reading its logs.
user-invocable: false
---

# Working on the running app

`pnpm dev` is the one development loop: the UI hot-reloads (Vite HMR), main restarts when it is
rebuilt, and playback and storage re-fork when their build output changes, without reloading the
window. Editing the UI never interrupts the sound.

**Attach to the operator's running window by default.** Run `start.mjs`: it reuses the app when it
runs, so the operator and you see the same window. Start your own only when nothing runs.

Every script is plain Node, run from the repo root, and prints a short summary.

| You need                             | Do                                                                                                                    |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| The app running                      | `node .claude/skills/dev-app/scripts/start.mjs` (reuses a running app, else starts one)                               |
| To know if it runs, and its ports    | `node .claude/skills/dev-app/scripts/status.mjs`                                                                      |
| A screenshot                         | `node .claude/skills/dev-app/scripts/screenshot.mjs [--out <file>]` (prints the PNG path)                             |
| Playback's timing numbers            | `node .claude/skills/dev-app/scripts/timing.mjs` (one line of JSON; [`references/timing.md`](./references/timing.md)) |
| To drive or inspect the UI           | [`references/attach.md`](./references/attach.md) (Playwright or DevTools MCP on port 9222)                            |
| To attach to playback or storage     | [`references/processes.md`](./references/processes.md) (inspectors on 9230 and 9231)                                  |
| Recent logs, by source or by pattern | `node .claude/skills/dev-app/scripts/logs.mjs [--source playback] [--grep re] [--lines 50]`                           |

Log sources are `main`, `ui` (the renderer's console), `playback`, `storage`, and the loop's own
`vite`, `electron` and `tsc:<package>`.

## Stopping what you started

The loop runs until stopped. If you started it, stop it by the pid `status.mjs` reports: `kill <pid>`,
or on Windows `taskkill /pid <pid> /T /F` (it ends the whole tree). Never stop an app you did not
start, and never by process name.

## Rules

- `.dev-app/` holds the state, the log and the screenshots. It is not committed.
- A run of the end-to-end suite never touches this app: it starts its own on no fixed port.
- Change code and let the loop pick it up. Do not restart the app to see a change.

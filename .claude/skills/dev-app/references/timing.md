# Reading playback's timing

`node .claude/skills/dev-app/scripts/timing.mjs` prints the latest timing as one line of JSON, read
from `__liveSidDev.timing()` on the running page (port 9222). The hook exists only in development.
It prints `null` until a test has played: start one from Settings, Devices, Test (Developer mode
must be on to see the Developer panel).

```json
{ "jitterMs": 0.42, "worstGapMs": 3.5, "lateFrames": 0, "driftMs": 0.12, "released": 480 }
```

| Field        | Meaning                                                                     |
| ------------ | --------------------------------------------------------------------------- |
| `jitterMs`   | The standard deviation of the gaps between releases.                        |
| `worstGapMs` | The longest gap between releases.                                           |
| `lateFrames` | Releases more than 5 ms past their moment.                                  |
| `driftMs`    | The latest release's lateness minus the lowest seen since the test started. |
| `released`   | How many packets have been released since the test started.                 |

`__liveSidDev.snapshot()` returns core's snapshot the same way.

## What the proof expects

With Busy UI on (the Developer panel's switch: the renderer's thread is held for 250 ms every
700 ms), `lateFrames` stays 0, and `jitterMs` and `worstGapMs` stay steady against a run with it
off. Playback runs in its own process, so a stalled UI must not move them. Inject late frame is the
control: it stalls playback itself, so `lateFrames` rises and the output light turns to its warning
until clicked.

The numbers come first; the ear decides after.

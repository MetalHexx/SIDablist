# Attaching to playback or storage

In development each utility process runs with Node's inspector open: **playback on 9230, storage
on 9231**, on `127.0.0.1`. `status.mjs` reports both.

- `chrome://inspect` (Configure the two addresses), VS Code's "Attach to Node process" or any Node
  inspector client connects to one.
- `http://127.0.0.1:9230/json/list` names the target and its WebSocket URL.
- A pause stops that process only. Pausing playback stops the sound, so do not pause it on an
  operator's running app unless asked.

Editing a process's source rebuilds it, and the app re-forks that process: the inspector closes and
reopens on the same port, so re-attach after an edit. `logs.mjs --source main --grep "playback started"`
shows each fork's pid (main writes those lines, not the process).

import { deviceEntries, switchOutput, updateDevice } from '../devices/index.js';
import {
  ALL_VOICES,
  busyDevices,
  connectEngineClient,
  createEngineClient,
  type EngineProgress,
  type EngineState,
  type TempoHold,
} from '../engine/index.js';
import {
  browserShowing,
  resizePanel,
  setView,
  stepView,
  togglePanel,
} from '../layout/layout-rules.js';
import { isSessionAction, type ActionId } from '../keys/index.js';
import type {
  ColumnId,
  GroupingId,
  NodeRef,
  RowsQuery,
  SourceId,
  TuneSelection,
} from '../collection/index.js';
import type {
  Link,
  PlaybackInbound,
  PlaybackOutbound,
  StorageInbound,
  StorageOutbound,
  StoredPatch,
  TimingSnapshot,
} from '../messages/index.js';
import {
  DEFAULT_LAYOUT,
  DEFAULT_SETTINGS,
  ZOOM_LEVELS,
  normalizeSnapshot,
  type Device,
  type DeviceId,
  type DeviceState,
  type Layout,
  type PanelId,
  type StoredSnapshot,
  type ViewId,
  type ZoomLevel,
} from '../model/index.js';
import {
  STOPPED_PLAYER,
  playRefusal,
  playerDevice,
  playerStateOf,
  type PlayerState,
  type PlayerTune,
} from '../player/index.js';
import { createSession, type ViewAsk } from '../session/index.js';
import type { AppCore, AppCoreOptions, AppSnapshot, SettingsPage } from './types.js';

const DEFAULT_SAVE_DELAY_MS = 250;
const LOAD_TIMEOUT_MS = 2000;
const FLUSH_TIMEOUT_MS = 1000;
const QUERY_TIMEOUT_MS = 5000;
/** The id of the Developer player's deck, and of the one clip it plays. */
const PLAYER = 'player';

type LoadState = 'idle' | 'loading' | 'done';

function samePlayer(a: PlayerState, b: PlayerState): boolean {
  return (
    a.status === b.status &&
    a.sidHash === b.sidHash &&
    a.subtune === b.subtune &&
    a.device === b.device &&
    a.reason === b.reason
  );
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

/** Creates the app's model and its choices, observable without any framework. */
export function createAppCore(options: AppCoreOptions): AppCore {
  const { newId, timers, log } = options;
  const saveDelayMs = options.saveDelayMs ?? DEFAULT_SAVE_DELAY_MS;

  let outputs: readonly string[] = [];
  let snapshot: AppSnapshot = {
    loaded: false,
    settings: DEFAULT_SETTINGS,
    layout: DEFAULT_LAYOUT,
    devices: [],
    entries: [],
    states: {},
    deviceTypes: [],
    settingsOpen: false,
    settingsPage: 'devices',
    selectedDevice: null,
    test: null,
    lateWarning: false,
    playbackConnected: false,
    sources: [],
    collectionRevision: 0,
    searchFocus: 0,
    selection: null,
    player: STOPPED_PLAYER,
    busyDevices: [],
  };

  const listeners = new Set<() => void>();
  const activityListeners = new Set<(frames: number) => void>();
  const timingListeners = new Set<(timing: TimingSnapshot) => void>();
  const positionListeners = new Set<(elapsedMs: number) => void>();
  const askListeners = new Set<(ask: ViewAsk) => void>();

  let storage: Link<StorageOutbound, StorageInbound> | null = null;
  let storageOff: (() => void) | null = null;
  let playback: Link<PlaybackOutbound, PlaybackInbound> | null = null;
  let playbackOff: (() => void) | null = null;

  const engine = createEngineClient();
  /** What the player was last given; `stopPlayer` forgets it. */
  let played: PlayerTune | null = null;
  /** The whole second last handed to the position listeners; -1 before the first. */
  let playedSecond = -1;

  let nextMessageId = 1;
  let loadState: LoadState = 'idle';
  let loadId = 0;
  let loadHandle: unknown = null;
  let loadDone: (() => void) | null = null;
  let loadPromise: Promise<void> = Promise.resolve();

  interface Query {
    reply(message: StorageOutbound): void;
    abort(error: Error): void;
  }
  const queries = new Map<number, Query>();
  const outstanding = new Set<number>();
  const drainWaiters = new Set<() => void>();
  let layoutHandle: unknown = null;
  let disposed = false;

  function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  function notify(): void {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        log?.error(`listener failed: ${String(error)}`);
      }
    }
  }

  function commit(partial: Partial<AppSnapshot>): void {
    snapshot = { ...snapshot, ...partial };
    notify();
  }

  function setDevices(devices: readonly Device[]): void {
    commit({ devices, entries: deviceEntries(devices, outputs) });
    sendDevices();
  }

  function sendDevices(): void {
    // Until storage answers the list is empty only because it is unknown. Sending it would make a
    // playback that is already running drop its devices, and the test tune with them.
    if (!snapshot.loaded) return;
    playback?.send({ kind: 'devices', devices: snapshot.devices.filter((d) => d.on) });
  }

  // --- storage ---

  function settleOutstanding(id: number): void {
    if (!outstanding.delete(id) || outstanding.size > 0) return;
    for (const waiter of [...drainWaiters]) waiter();
  }

  function save(patch: StoredPatch): void {
    if (storage === null || !snapshot.loaded) return;
    const id = nextMessageId++;
    outstanding.add(id);
    storage.send({ kind: 'save', id, patch });
  }

  function abortQueries(reason: string): void {
    for (const query of [...queries.values()]) query.abort(new Error(reason));
  }

  /** Sends a request and settles with the reply `read` accepts: a `failed` reply, a wrong kind, the timeout and a lost link reject. */
  function request<T>(
    message: (id: number) => StorageInbound,
    read: (reply: StorageOutbound) => T | undefined,
  ): Promise<T> {
    const link = storage;
    if (link === null) return Promise.reject(new Error('storage is not connected'));
    const id = nextMessageId++;
    return new Promise<T>((resolve, reject) => {
      const finish = (): void => {
        timers.clearTimeout(handle);
        queries.delete(id);
      };
      const handle = timers.setTimeout(() => {
        finish();
        reject(new Error('storage did not answer'));
      }, QUERY_TIMEOUT_MS);
      queries.set(id, {
        reply(reply) {
          finish();
          if (reply.kind === 'failed') {
            reject(new Error(reply.reason));
            return;
          }
          const value = read(reply);
          if (value === undefined) reject(new Error(`unexpected storage reply: ${reply.kind}`));
          else resolve(value);
        },
        abort(error) {
          finish();
          reject(error);
        },
      });
      link.send(message(id));
    });
  }

  function cancelLayoutSave(): boolean {
    if (layoutHandle === null) return false;
    timers.clearTimeout(layoutHandle);
    layoutHandle = null;
    return true;
  }

  function saveLayoutNow(): void {
    cancelLayoutSave();
    save({ layout: snapshot.layout });
  }

  function scheduleLayoutSave(): void {
    cancelLayoutSave();
    layoutHandle = timers.setTimeout(() => {
      layoutHandle = null;
      save({ layout: snapshot.layout });
    }, saveDelayMs);
  }

  function setLayout(layout: Layout): void {
    if (layout === snapshot.layout) return;
    commit({ layout });
    scheduleLayoutSave();
  }

  function finishLoad(stored: StoredSnapshot): void {
    if (loadHandle !== null) timers.clearTimeout(loadHandle);
    loadHandle = null;
    loadState = 'done';
    commit({
      loaded: true,
      settings: stored.settings,
      layout: stored.layout,
      devices: stored.devices,
      entries: deviceEntries(stored.devices, outputs),
    });
    sendDevices();
    loadDone?.();
    loadDone = null;
  }

  function loadFailed(reason: string): void {
    log?.warn(`storage load fell back to defaults: ${reason}`);
    finishLoad(normalizeSnapshot(undefined));
  }

  function onStorageMessage(message: StorageOutbound): void {
    if (typeof message !== 'object' || message === null) return;
    // The broadcasts carry no id; everything below is a reply to a request.
    switch (message.kind) {
      case 'sources':
        if (Array.isArray(message.sources)) commit({ sources: message.sources });
        return;
      case 'collection-changed':
        if (
          typeof message.revision === 'number' &&
          message.revision !== snapshot.collectionRevision
        )
          commit({ collectionRevision: message.revision });
        return;
    }
    if (typeof message.id !== 'number') return;
    switch (message.kind) {
      case 'loaded':
        if (loadState === 'loading' && message.id === loadId)
          finishLoad(normalizeSnapshot(message.snapshot));
        break;
      case 'saved':
        settleOutstanding(message.id);
        break;
      case 'failed':
        if (loadState === 'loading' && message.id === loadId) {
          loadFailed(message.reason);
        } else if (queries.has(message.id)) {
          queries.get(message.id)?.reply(message);
        } else {
          log?.error(`storage save failed: ${message.reason}`);
          settleOutstanding(message.id);
        }
        break;
      case 'source-added':
      case 'source-removed':
      case 'tree-result':
      case 'rows-result':
      case 'subtunes-result':
      case 'tune-bytes-result':
        queries.get(message.id)?.reply(message);
        break;
    }
  }

  function startLoad(link: Link<StorageOutbound, StorageInbound>): Promise<void> {
    loadState = 'loading';
    loadId = nextMessageId++;
    loadPromise = new Promise<void>((resolve) => {
      loadDone = resolve;
    });
    loadHandle = timers.setTimeout(() => {
      loadHandle = null;
      loadFailed('no answer');
    }, LOAD_TIMEOUT_MS);
    link.send({ kind: 'load', id: loadId });
    return loadPromise;
  }

  // --- playback ---

  /**
   * Takes what the snapshot shows of the engine. Its state changes many times a second while a mix
   * runs, so it is committed only when what is shown has changed.
   */
  function showEngine(state: EngineState): void {
    const player = playerStateOf(
      state.decks.find((deck) => deck.id === PLAYER),
      played,
    );
    const busy = busyDevices(state);
    const playerMoved = !samePlayer(snapshot.player, player);
    const busyMoved = !sameList(snapshot.busyDevices, busy);
    if (!playerMoved && !busyMoved) return;
    commit({ ...(playerMoved && { player }), ...(busyMoved && { busyDevices: busy }) });
  }

  function onEngineProgress(progress: EngineProgress): void {
    const clip = progress.clips.find((entry) => entry.deck === PLAYER);
    if (clip === undefined || clip.framesPerMs <= 0) return;
    const elapsedMs = clip.position / clip.framesPerMs;
    const second = Math.floor(elapsedMs / 1000);
    if (second === playedSecond) return;
    playedSecond = second;
    for (const listener of [...positionListeners]) listener(Math.round(elapsedMs));
  }

  engine.subscribe(() => showEngine(engine.state));
  engine.onProgress(onEngineProgress);

  function onPlaybackMessage(message: PlaybackOutbound): void {
    if (typeof message !== 'object' || message === null) return;
    switch (message.kind) {
      case 'device-types':
        if (Array.isArray(message.types)) commit({ deviceTypes: message.types });
        break;
      case 'outputs': {
        if (!Array.isArray(message.outputs) || !Array.isArray(message.states)) break;
        outputs = message.outputs;
        const states: Record<DeviceId, DeviceState> = {};
        for (const entry of message.states) states[entry.device] = entry.state;
        commit({ states, entries: deviceEntries(snapshot.devices, outputs) });
        break;
      }
      case 'test-state':
        commit({
          test: message.device === null ? null : { device: message.device, step: message.step },
        });
        break;
      case 'activity':
        for (const listener of [...activityListeners]) listener(message.frames);
        break;
      case 'timing':
        for (const listener of [...timingListeners]) listener(message.timing);
        break;
      case 'late-frame':
        if (!snapshot.lateWarning) commit({ lateWarning: true });
        break;
      // The engine client says nothing of a state equal to its last, which can still be news here:
      // a second tune that failed for the same reason as the one before it.
      case 'engine-state':
        if (Array.isArray(message.state?.decks)) showEngine(message.state);
        break;
    }
  }

  // --- the session ---

  function ask(asked: ViewAsk): void {
    for (const listener of [...askListeners]) listener(asked);
  }

  function fetchTune(sidHash: string): Promise<Uint8Array | null> {
    return request(
      (id) => ({ kind: 'tune-bytes', id, sidHash }),
      (reply) => (reply.kind === 'tune-bytes-result' ? reply.bytes : undefined),
    );
  }

  // --- commands ---

  function openSettings(page?: SettingsPage): void {
    commit({ settingsOpen: true, settingsPage: page ?? snapshot.settingsPage });
  }

  function stopTest(): void {
    const { test } = snapshot;
    if (test !== null) playback?.send({ kind: 'test', device: test.device, on: false });
  }

  function setZoom(level: ZoomLevel): void {
    if (!ZOOM_LEVELS.includes(level) || level === snapshot.settings.zoom) return;
    const settings = { ...snapshot.settings, zoom: level };
    commit({ settings });
    save({ settings });
  }

  function stepZoom(direction: 1 | -1): void {
    const index = ZOOM_LEVELS.indexOf(snapshot.settings.zoom);
    const next = ZOOM_LEVELS[Math.min(ZOOM_LEVELS.length - 1, Math.max(0, index + direction))];
    setZoom(next);
  }

  /** Asks for the search box, opening the view's Browser first. With no source there is no box. */
  function focusSearch(): void {
    if (snapshot.sources.length === 0) return;
    showBrowser();
    commit({ searchFocus: snapshot.searchFocus + 1 });
  }

  function showBrowser(): void {
    if (!browserShowing(snapshot.layout)) setLayout(togglePanel(snapshot.layout, 'browser'));
  }

  /** Only where Session View shows: a tune is never placed out of sight. */
  function placeSelected(): void {
    const { layout, selection } = snapshot;
    if (layout.view === 'session' && selection !== null) session.place(selection);
  }

  function dispatch(action: ActionId): void {
    if (isSessionAction(action)) {
      session.act(action);
      return;
    }
    switch (action) {
      case 'view.next':
        setLayout(stepView(snapshot.layout, 1));
        break;
      case 'view.previous':
        setLayout(stepView(snapshot.layout, -1));
        break;
      case 'settings.toggle':
        if (snapshot.settingsOpen) commit({ settingsOpen: false });
        else openSettings();
        break;
      case 'settings.close':
        if (snapshot.settingsOpen) commit({ settingsOpen: false });
        break;
      case 'panel.browser.toggle':
        setLayout(togglePanel(snapshot.layout, 'browser'));
        break;
      case 'panel.strip.toggle':
        setLayout(togglePanel(snapshot.layout, 'strip'));
        break;
      case 'search.focus':
        focusSearch();
        break;
      case 'zoom.in':
        stepZoom(1);
        break;
      case 'zoom.out':
        stepZoom(-1);
        break;
      case 'zoom.reset':
        setZoom(100);
        break;
      case 'go.session':
        setLayout(setView(snapshot.layout, 'session'));
        ask({ ask: 'focus', area: 'session' });
        break;
      case 'go.library':
        showBrowser();
        ask({ ask: 'focus', area: 'library' });
        break;
      case 'go.top-bar':
        ask({ ask: 'focus', area: 'top-bar' });
        break;
      case 'library.place':
        placeSelected();
        break;
      case 'library.open':
      case 'library.close':
        ask({ ask: 'subtunes', open: action === 'library.open' });
        break;
    }
  }

  const session = createSession({
    app: { getSnapshot: () => snapshot, subscribe },
    engine,
    fetchTune,
    ask,
    ...(options.startingSet && { startingSet: options.startingSet }),
    newId,
    timers,
    ...(log && { log }),
  });

  return {
    session,

    onAsk(listener) {
      askListeners.add(listener);
      return () => {
        askListeners.delete(listener);
      };
    },

    getSnapshot: () => snapshot,

    subscribe,

    onActivity(listener) {
      activityListeners.add(listener);
      return () => {
        activityListeners.delete(listener);
      };
    },

    onTiming(listener) {
      timingListeners.add(listener);
      return () => {
        timingListeners.delete(listener);
      };
    },

    onPlayerPosition(listener) {
      positionListeners.add(listener);
      return () => {
        positionListeners.delete(listener);
      };
    },

    attachStorage(link) {
      storageOff?.();
      abortQueries('storage re-attached');
      // Saves sent on the old link will never be answered.
      const orphaned = [...outstanding];
      outstanding.clear();
      if (orphaned.length > 0) for (const waiter of [...drainWaiters]) waiter();

      storage = link;
      storageOff = link.onMessage(onStorageMessage);
      if (loadState === 'idle') return startLoad(link);
      if (loadState === 'loading') {
        link.send({ kind: 'load', id: loadId });
        return loadPromise;
      }
      return Promise.resolve();
    },

    attachPlayback(link) {
      playbackOff?.();
      playback = link;
      const unsubscribe = link.onMessage(onPlaybackMessage);
      commit({ playbackConnected: true });
      // Before the engine's commands: a deck is declared on a device playback already knows.
      sendDevices();
      const disconnect = connectEngineClient(engine, link);
      playbackOff = () => {
        unsubscribe();
        disconnect();
      };
    },

    dispatch,

    setView: (view: ViewId) => setLayout(setView(snapshot.layout, view)),
    togglePanel: (panel: PanelId) => setLayout(togglePanel(snapshot.layout, panel)),

    resizePanel(panel, px, final = false) {
      setLayout(resizePanel(snapshot.layout, panel, px));
      if (final) saveLayoutNow();
    },

    openSettings,
    closeSettings: () => {
      if (snapshot.settingsOpen) commit({ settingsOpen: false });
    },
    showSettingsPage: (page) => {
      if (snapshot.settingsPage !== page) commit({ settingsPage: page });
    },

    setDeveloperMode(on) {
      if (on === snapshot.settings.developerMode) return;
      const settings = { ...snapshot.settings, developerMode: on };
      const showPanel = on && !snapshot.layout.developer;
      commit({ settings, ...(showPanel && { layout: { ...snapshot.layout, developer: true } }) });
      save({ settings });
      if (showPanel) scheduleLayoutSave();
    },

    setTheme(id) {
      if (id === '' || id === snapshot.settings.theme) return;
      const settings = { ...snapshot.settings, theme: id };
      commit({ settings });
      save({ settings });
    },

    setZoom,

    addFolder: (path) =>
      request(
        (id) => ({ kind: 'add-folder', id, path }),
        (reply) => (reply.kind === 'source-added' ? true : undefined),
      ).then(() => undefined),

    removeSource: (source: SourceId) =>
      request(
        (id) => ({ kind: 'remove-source', id, source }),
        (reply) => (reply.kind === 'source-removed' ? true : undefined),
      ).then(() => undefined),

    tree: (node: NodeRef | null, search: string | null) =>
      request(
        (id) => ({ kind: 'tree', id, node, search }),
        (reply) => (reply.kind === 'tree-result' ? reply.nodes : undefined),
      ),

    rows: (query: RowsQuery) =>
      request(
        (id) => ({ kind: 'rows', id, query }),
        (reply) => (reply.kind === 'rows-result' ? reply.page : undefined),
      ),

    subtunes: (sidHash: string) =>
      request(
        (id) => ({ kind: 'subtunes', id, sidHash }),
        (reply) => (reply.kind === 'subtunes-result' ? reply.subtunes : undefined),
      ),

    select(selection: TuneSelection | null) {
      if (selection !== snapshot.selection) commit({ selection });
    },

    play() {
      const { selection } = snapshot;
      if (selection === null || playback === null) return;
      const device = playerDevice(snapshot.devices, snapshot.states, snapshot.busyDevices);
      if (device === null || playRefusal(selection, device) !== null) return;
      const tune = {
        sidHash: selection.sidHash,
        subtune: selection.subtune ?? selection.startSubtune,
      };
      played = { ...tune, device: device.id };
      playedSecond = -1;
      engine.borrow({ id: PLAYER, device: device.id });
      engine.send({
        kind: 'launch',
        wait: 0,
        starts: [{ deck: PLAYER, clip: { id: PLAYER, tune, voices: ALL_VOICES, ratio: null } }],
      });
    },

    stopPlayer() {
      engine.send({ kind: 'stop', deck: PLAYER });
      played = null;
      showEngine(engine.state);
    },

    setGrouping(id: GroupingId, on: boolean) {
      const { library } = snapshot.settings;
      if (library.groupings[id] === on) return;
      const settings = {
        ...snapshot.settings,
        library: { ...library, groupings: { ...library.groupings, [id]: on } },
      };
      commit({ settings });
      save({ settings });
    },

    setColumn(id: ColumnId, on: boolean) {
      const { library } = snapshot.settings;
      if (id === 'title' || library.columns[id] === on) return;
      const settings = {
        ...snapshot.settings,
        library: { ...library, columns: { ...library.columns, [id]: on } },
      };
      commit({ settings });
      save({ settings });
    },

    switchOutput(output, on) {
      const before = snapshot.devices;
      const devices = switchOutput(before, output, on, newId);
      if (devices === before) return;
      setDevices(devices);
      save({ devices });
      if (!on) {
        const off = devices.find((d) => d.output === output);
        if (off === undefined) return;
        if (snapshot.selectedDevice === off.id) commit({ selectedDevice: null });
        if (snapshot.test?.device === off.id) stopTest();
      }
    },

    updateDevice(id, patch) {
      const before = snapshot.devices;
      const devices = updateDevice(before, id, patch);
      if (devices === before) return;
      setDevices(devices);
      save({ devices });
    },

    selectDevice(id) {
      if (id !== snapshot.selectedDevice) commit({ selectedDevice: id });
    },

    startTest(id) {
      if (snapshot.states[id] !== 'available' || snapshot.busyDevices.includes(id)) return;
      playback?.send({ kind: 'test', device: id, on: true });
    },

    stopTest,

    setSync(sync: TempoHold) {
      const { playback: stored } = snapshot.settings;
      if (sync === stored.sync) return;
      const settings = { ...snapshot.settings, playback: { ...stored, sync } };
      commit({ settings });
      save({ settings });
    },

    injectLateFrame() {
      if (snapshot.settings.developerMode) playback?.send({ kind: 'inject-late-frame' });
    },

    resetTiming() {
      playback?.send({ kind: 'reset-timing' });
    },

    acknowledgeLateFrame() {
      if (snapshot.lateWarning) commit({ lateWarning: false });
    },

    flush() {
      if (cancelLayoutSave()) save({ layout: snapshot.layout });
      if (outstanding.size === 0) return Promise.resolve();
      return new Promise<void>((resolve) => {
        const done = (): void => {
          timers.clearTimeout(handle);
          drainWaiters.delete(done);
          resolve();
        };
        const handle = timers.setTimeout(done, FLUSH_TIMEOUT_MS);
        drainWaiters.add(done);
      });
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      // First, so the fetches aborted below are nothing to it.
      session.dispose();
      cancelLayoutSave();
      if (loadHandle !== null) timers.clearTimeout(loadHandle);
      abortQueries('the app core was disposed');
      storageOff?.();
      playbackOff?.();
      listeners.clear();
      activityListeners.clear();
      timingListeners.clear();
      positionListeners.clear();
      askListeners.clear();
      for (const waiter of [...drainWaiters]) waiter();
    },
  };
}

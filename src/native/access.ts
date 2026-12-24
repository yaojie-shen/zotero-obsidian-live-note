import { config } from "./catalog";
import { msg } from "./locale";
import { useMarkDB } from "./markdb";
import { matching, readiness } from "./readiness";

const flag = "obsidianlive.export",
  binding = flag + "Binding";
const changed = "Export settings or template changed. Review and retry.";
type Ready = Awaited<ReturnType<typeof readiness>>;
type State = { root: string; checked: boolean; ready: boolean; reason: string };
export const matchingPrefs = [
  "filefilterstrategy",
  "filepattern",
  "matchstrategy",
  "yamlkeyword",
  "bbtyamlkeyword",
  "zotkeyregexp",
];

// One authority for every window, including the preferences pane. The old
// boolean (even a saved true) carries no evidence of an approved target.
export function exportAccess(...args: Parameters<typeof readiness>) {
  const [z, io] = args;
  const prefs = z.Prefs;
  const listeners = new Set<(state: State) => void>();
  let revision = 0,
    closed = false,
    writing = false;
  let ready: Ready | undefined;
  let reason = msg("Choose a vault in Settings.");
  let rules = matching(z),
    root = config(z).root;
  function saved(): string | undefined {
    const key = prefs.get(binding);
    if (
      prefs.get(flag) === true &&
      typeof key === "string" &&
      /^v1:[a-f0-9]{64}$/.test(key) &&
      prefs.prefHasUserValue?.(flag) !== false &&
      prefs.prefHasUserValue?.(binding) !== false
    )
      return key;
  }
  let consent: string | undefined = saved();

  // Keep the approved ticket and the native queue while refreshing. The
  // writer must wait for a successful refresh before using that ticket.
  let refreshing = false;
  const waiting = new Set<() => void>();
  function resume() {
    refreshing = false;
    for (const resolve of waiting) resolve();
    waiting.clear();
  }
  function accepting() {
    return (
      !closed &&
      !!ready &&
      ready.binding === consent &&
      saved() === consent &&
      matching(z) === ready.rules
    );
  }
  function publish() {
    const state = {
      root,
      checked: !!consent,
      ready: !!ready && !refreshing,
      reason,
    };
    for (const listener of listeners) {
      try {
        listener(state);
      } catch {
        listeners.delete(listener);
      }
    }
  }
  function persist(value?: string) {
    writing = true;
    try {
      if (!value && prefs.get(flag) === true) prefs.set(flag, false);
      if (value || prefs.get(binding)) prefs.set(binding, value || "");
      if (value) prefs.set(flag, true);
    } finally {
      writing = false;
    }
  }
  function off(message?: string) {
    revision++;
    consent = undefined;
    if (message || !ready || refreshing) {
      ready = undefined;
      reason = message || msg("Export is off. Recheck the setup to enable it.");
    }
    resume();
    persist();
    publish();
  }
  async function check(request?: string) {
    if (closed) return;
    const version = ++revision;
    const expected = request || consent;
    refreshing = !request && accepting();
    if (!refreshing) ready = undefined;
    reason = msg("Checking…");
    if (request) consent = request;
    publish();
    try {
      const result = await readiness(...args);
      if (version !== revision) return;
      if (
        expected &&
        (result.binding !== expected || (!request && saved() !== expected))
      ) {
        off(msg(changed));
        return;
      }
      if (request) {
        persist(request);
        if (version !== revision) return;
        if (saved() !== request) throw Error(msg(changed));
      }
      ready ??= result;
      resume();
      reason = msg("Setup checked. Each note is checked separately.");
      publish();
    } catch (e) {
      if (version === revision)
        off(e instanceof Error ? e.message : msg(changed));
    }
  }
  // A masked MarkDB change can invalidate a pending switch even when
  // the current vault and its approved export jobs are unaffected.
  let sourceVersion = 0;
  function invalidate() {
    sourceVersion++;
    const next = matching(z),
      dir = config(z).root;
    if (next === rules && dir === root) return;
    rules = next;
    root = dir;
    off(dir ? msg(changed) : msg("Choose a vault in Settings."));
    if (panes && dir) void check();
  }
  let panes = 0;
  const observers: unknown[] = [];
  for (const name of ["sourcedir", ...matchingPrefs])
    for (const prefix of ["obsidianlive.", "mdbc."])
      observers.push(prefs.registerObserver(prefix + name, invalidate));
  for (const name of [flag, binding])
    observers.push(
      prefs.registerObserver(name, () => {
        if (!writing) off();
      }),
    );
  if (consent) void check();
  else persist();
  return {
    accepting,
    active: () => !refreshing && accepting(),
    subscribe(fn: (state: State) => void, pane = false) {
      if (pane) panes++;
      listeners.add(fn);
      fn({ root, checked: !!consent, ready: !!ready && !refreshing, reason });
      return () => {
        if (listeners.delete(fn) && pane) panes--;
      };
    },
    recheck: () => check(),
    useMarkDB(enabled: () => Promise<boolean>, valid: () => boolean) {
      const version = ++sourceVersion;
      return useMarkDB(
        z,
        io,
        enabled,
        () => !closed && sourceVersion === version && valid(),
      );
    },
    async set(value: boolean) {
      if (closed) return;
      if (value !== true) off();
      else if (ready && !consent) await check(ready.binding);
      else publish();
    },
    async authorize(plan?: Parameters<Ready["verify"]>[0]) {
      const ticket = ready;
      const current = () => !!ticket && ready === ticket && accepting();
      // A format read begun under this ticket may fail after the user
      // has disabled export or explicitly approved a different setup.
      const revoke = (error: unknown): never => {
        if (!closed && ready === ticket)
          off(error instanceof Error ? error.message : msg(changed));
        throw error;
      };
      if (!ticket || !current()) throw Error(msg("Export cancelled."));
      do {
        while (refreshing && current())
          await new Promise<void>((resolve) => waiting.add(resolve));
        if (!current()) throw Error(msg("Export cancelled."));
        await ticket.verify(plan).catch(revoke);
        if (!current()) throw Error(msg("Export cancelled."));
      } while (refreshing);
      const validated = revision;
      // A successful passive refresh retains the ticket but invalidates
      // any final file snapshot acquired across that refresh.
      const unchanged = () =>
        validated === revision && !refreshing && current();
      return { current, revoke, unchanged };
    },
    close() {
      closed = true;
      resume();
      ready = undefined;
      revision++;
      listeners.clear();
      for (const id of observers) prefs.unregisterObserver(id);
    },
  };
}

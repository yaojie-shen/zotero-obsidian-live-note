var chromeHandle, host, pane;
function install() {}
function uninstall() {}
function debug(message) {
  globalThis.Zotero?.debug?.("[ObsidianLiveNote] " + message);
}
async function startup({ rootURI, version }, reason) {
  try {
    const { Zotero } = globalThis;
    if (!Zotero) throw Error("Missing Zotero bootstrap global");
    const event =
      reason === globalThis.APP_STARTUP
        ? "APP_STARTUP"
        : reason === globalThis.ADDON_INSTALL
          ? "ADDON_INSTALL"
          : reason;
    debug(`startup ${version} (${event})`);
    await Zotero.initializationPromise;
    await loadHost(rootURI, Zotero);
  } catch (error) {
    debug("startup failed: " + error);
    await shutdown();
    throw error;
  }
}
async function loadHost(rootURI, Zotero) {
  // Zotero injects these into the bootstrap sandbox even before a window exists.
  const { Components, Services, IOUtils } = globalThis;
  if (!Components?.classes || !Components.interfaces || !Components.utils)
    throw Error("Missing bootstrap Components");
  if (
    !Services?.io ||
    !Services.scriptloader ||
    !Services.scriptSecurityManager
  )
    throw Error("Missing bootstrap Services");
  if (
    !IOUtils?.getChildren ||
    !IOUtils.stat ||
    !IOUtils.readUTF8 ||
    !IOUtils.writeUTF8
  )
    throw Error("Missing bootstrap IOUtils");
  const name = "obsidianlivenote";
  chromeHandle = Components.classes[
    "@mozilla.org/addons/addon-manager-startup;1"
  ]
    .getService(Components.interfaces.amIAddonManagerStartup)
    .registerChrome(Services.io.newURI(rootURI + "manifest.json"), [
      ["content", name, rootURI + "chrome/content/"],
      ...["en-US", "zh-CN"].map((locale) => [
        "locale",
        name,
        locale,
        rootURI + "chrome/locale/" + locale + "/",
      ]),
    ]);
  debug("chrome registered");
  // Nunjucks compiles templates as JavaScript. Give each invocation an
  // isolated, unprivileged global with neither Zotero nor the vault IO bridge.
  const script = await Zotero.File.getResourceAsync(
    "chrome://obsidianlivenote/content/scripts/template.js",
  );
  const Cu = Components.utils;
  function renderTemplate(json) {
    const sandbox = Cu.Sandbox(
      Services.scriptSecurityManager.createNullPrincipal({}),
      {
        wantComponents: false,
        sandboxName: "Obsidian Live Note template",
      },
    );
    try {
      const text = Cu.evalInSandbox(
        script + "\nTemplate.render(" + JSON.stringify(json) + ")",
        sandbox,
      );
      if (typeof text !== "string") throw Error("Invalid template result");
      return text;
    } catch (error) {
      throw Error("Template rendering failed: " + String(error));
    } finally {
      Cu.nukeSandbox(sandbox);
    }
  }
  const scope = {
    Zotero,
    IOUtils,
    renderTemplate,
    crypto: globalThis.crypto,
    TextEncoder: globalThis.TextEncoder,
    expose: (fn, w) => Cu.exportFunction(fn, w),
    into: (value, w) => Cu.cloneInto(value, w),
  };
  Services.scriptloader.loadSubScriptWithOptions(
    rootURI + "chrome/content/scripts/host.js",
    {
      target: scope,
      ignoreCache: true,
    },
  );
  host = scope.LiveHost;
  host.initialize();
  pane = await Zotero.PreferencePanes?.register({
    id: "obsidian-live-settings",
    pluginID: "obsidian-live-note@yaojie.local",
    label: "Obsidian Live Note",
    src: "chrome/content/preferences.xhtml",
    scripts: ["chrome/content/preferences.js"],
  });
  for (const window of Zotero.getMainWindows()) onMainWindowLoad({ window });
}
function onMainWindowLoad({ window }) {
  if (window.closed) return;
  if (!window.MozXULElement && window.document?.readyState === "loading") {
    window.addEventListener(
      "load",
      () => {
        if (chromeHandle) onMainWindowLoad({ window });
      },
      { once: true },
    );
    return;
  }
  host?.start(window);
}
function onMainWindowUnload({ window }) {
  host?.unload(window);
}
async function shutdown() {
  try {
    await host?.shutdown();
  } finally {
    if (pane) globalThis.Zotero.PreferencePanes.unregister(pane);
    pane = undefined;
    chromeHandle?.destruct();
    host = chromeHandle = null;
  }
}

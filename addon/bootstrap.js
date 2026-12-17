var chromeHandle, host, hostURI;
function install() {}
function uninstall() {}
async function startup({ rootURI }) {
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
  await Zotero.initializationPromise;
  const scope = { Zotero, IOUtils, Services, PathUtils };
  hostURI = rootURI + "chrome/content/scripts/host.js";
  Services.scriptloader.loadSubScriptWithOptions(hostURI, {
    target: scope,
    ignoreCache: true,
  });
  host = scope.LiveHost;
  for (const window of Zotero.getMainWindows()) onMainWindowLoad({ window });
  host.start();
}
function onMainWindowLoad({ window }) {
  window.MozXULElement.insertFTLIfNeeded("obsidianlivenote.ftl");
}
function onMainWindowUnload({ window }) {
  host?.unload(window);
}
async function shutdown(_data, reason) {
  try {
    await host?.shutdown();
  } finally {
    // Subscripts bypass the module cache. Some Gecko versions also expose Cu.unload.
    if (reason !== APP_SHUTDOWN && hostURI) {
      try {
        const Cu = Components.utils;
        Cu.unload?.(hostURI);
      } catch (e) {
        Zotero.debug(String(e));
      }
    }
    chromeHandle?.destruct();
    host = chromeHandle = null;
  }
}

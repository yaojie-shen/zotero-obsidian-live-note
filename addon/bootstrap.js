var chromeHandle, host;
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
  Services.scriptloader.loadSubScript(
    rootURI + "chrome/content/scripts/host.js",
    scope,
  );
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
async function shutdown() {
  try {
    await host?.shutdown();
  } finally {
    chromeHandle?.destruct();
    host = chromeHandle = null;
  }
}

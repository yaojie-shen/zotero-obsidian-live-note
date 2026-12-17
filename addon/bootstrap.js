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
        sandboxName: "Markdown export",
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
  const scope = { Zotero, IOUtils, Services, renderTemplate };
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

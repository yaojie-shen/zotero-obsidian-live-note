import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, test, vi } from "vitest";

test("manifest meets Zotero 10 requirements and all plugin icons resolve", () => {
  const manifest = JSON.parse(readFileSync("addon/manifest.json", "utf8"));
  const zotero = manifest.applications.zotero;
  expect(zotero.id).toBe("obsidian-live-note@yaojie.local");
  expect(zotero.strict_min_version).toBe("7.0");
  expect(zotero.strict_max_version).toBe("10.*");
  expect(new URL(zotero.update_url).protocol).toBe("https:");
  expect(zotero.update_url).toBe(
    "https://github.com/Yaojie-Shen/zotero-obsidian-live/releases/latest/download/update.json",
  );
  for (const size of [16, 20, 48, 96])
    expect(manifest.icons[size]).toBe(
      `chrome/content/icons/obsidian-${size === 16 ? 16 : 20}.svg`,
    );
  for (const path of Object.values(manifest.icons))
    expect(readFileSync("addon/" + path).length).toBeGreaterThan(0);
});

const rootURI = "jar:file:///plugin.xpi!/";
function bootstrap(windows: object[] = []) {
  const debug = vi.fn();
  const destruct = vi.fn();
  const registerChrome = vi.fn(() => ({ destruct }));
  const host = { start: vi.fn(), shutdown: vi.fn() };
  const IOUtils = {
    getChildren: vi.fn(),
    stat: vi.fn(),
    readUTF8: vi.fn(),
    writeUTF8: vi.fn(),
  };
  const globals = {
    APP_STARTUP: 1,
    ADDON_INSTALL: 5,
    Components: {
      classes: {
        "@mozilla.org/addons/addon-manager-startup;1": {
          getService: () => ({ registerChrome }),
        },
      },
      interfaces: {},
      utils: {},
    },
    Services: {
      io: { newURI: (url: string) => url },
      scriptSecurityManager: {},
      scriptloader: {
        loadSubScriptWithOptions(url: string, { target }: any) {
          expect(url).toBe(rootURI + "chrome/content/scripts/host.js");
          expect(target.IOUtils).toBe(IOUtils);
          target.LiveHost = host;
        },
      },
    },
    Zotero: {
      initializationPromise: Promise.resolve(),
      debug,
      File: { getResourceAsync: async () => "script" },
      getMainWindows: () => windows,
    },
    IOUtils,
  };
  const api = runInNewContext(
    readFileSync("addon/bootstrap.js", "utf8") +
      "\n({startup, shutdown, onMainWindowLoad})",
    globals,
  );
  return { api, globals, host, debug, registerChrome, destruct };
}

test.each([1, 5])(
  "bootstrap waits for initialization and mounts windows (reason %i)",
  async (reason) => {
    const insertFTLIfNeeded = vi.fn();
    const window = { MozXULElement: { insertFTLIfNeeded } };
    const { api, globals, host, registerChrome, destruct, debug } = bootstrap(
      reason === 1 ? [] : [window],
    );
    let ready!: () => void;
    globals.Zotero.initializationPromise = new Promise<void>((resolve) => {
      ready = resolve;
    });
    const startup = api.startup({ rootURI, version: "1.0.0" }, reason);
    await Promise.resolve();
    expect(registerChrome).not.toHaveBeenCalled();
    ready();
    await startup;
    expect(debug).toHaveBeenCalledWith(
      `[ObsidianLiveNote] startup 1.0.0 (${reason === 1 ? "APP_STARTUP" : "ADDON_INSTALL"})`,
    );
    expect(debug).toHaveBeenCalledWith("[ObsidianLiveNote] chrome registered");
    expect(registerChrome).toHaveBeenCalledWith(
      rootURI + "manifest.json",
      expect.arrayContaining([
        ["content", "obsidianlivenote", rootURI + "chrome/content/"],
      ]),
    );
    if (reason === 1) {
      expect(host.start).not.toHaveBeenCalled();
      api.onMainWindowLoad({ window });
    }
    expect(host.start).toHaveBeenCalledExactlyOnceWith(window);
    expect(insertFTLIfNeeded).toHaveBeenCalledWith("obsidianlivenote.ftl");
    await api.shutdown();
    expect(host.shutdown).toHaveBeenCalledOnce();
    expect(destruct).toHaveBeenCalledOnce();
  },
);

test.each(["Zotero", "Components", "Services", "IOUtils"])(
  "startup fails clearly before chrome registration without %s",
  async (name) => {
    const { api, globals, registerChrome } = bootstrap();
    Reflect.deleteProperty(globals, name);
    await expect(api.startup({ rootURI }, 5)).rejects.toThrow(
      new RegExp("Missing .*" + name),
    );
    expect(registerChrome).not.toHaveBeenCalled();
  },
);

test("a failed host startup reports the error and releases chrome once", async () => {
  const { api, host, debug, destruct } = bootstrap([{}]);
  host.start.mockImplementation(() => {
    throw Error("navigation unavailable");
  });
  await expect(api.startup({ rootURI }, 5)).rejects.toThrow(
    "navigation unavailable",
  );
  expect(debug).toHaveBeenCalledWith(
    "[ObsidianLiveNote] startup failed: Error: navigation unavailable",
  );
  await api.shutdown();
  expect(destruct).toHaveBeenCalledOnce();
});

test("the editor CSP allows bundled resources from Gecko chrome and the browser origin", () => {
  const html = readFileSync("addon/chrome/content/editor.html", "utf8");
  const directives = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/
    .exec(html)![1]
    .split(";")
    .map((rule) => rule.trim().split(/\s+/));
  expect(directives).toContainEqual(["default-src", "'none'"]);
  expect(directives).toContainEqual(["script-src", "'self'", "chrome:"]);
  expect(directives).toContainEqual([
    "style-src",
    "'self'",
    "chrome:",
    "'unsafe-inline'",
  ]);
  expect(directives).toContainEqual(["font-src", "'self'", "chrome:"]);
  expect(directives).toContainEqual([
    "img-src",
    "'self'",
    "chrome:",
    "data:",
    "blob:",
  ]);
  expect(html).toMatch(/scripts\/errors\.js[\s\S]+scripts\/editor\.js/);
});

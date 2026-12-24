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
  const homepage = "https://github.com/yaojie-shen/zotero-obsidian-live-note";
  expect(manifest.homepage_url).toBe(homepage);
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
  expect(pkg.homepage).toBe(homepage);
  expect(pkg.repository.url).toBe(homepage);
  expect(pkg.description).toBe(manifest.description);
  for (const root of [pkg, lock, lock.packages[""]]) {
    expect(root.name).toBe("zotero-obsidian-live-note");
    expect(root.version).toBe(manifest.version);
  }
  expect(pkg.license).toBe("MIT");
  expect(lock.packages[""].license).toBe(pkg.license);
  expect(readFileSync("LICENSE", "utf8")).toContain("MIT License");
  expect(zotero.update_url).toBe(
    homepage + "/releases/latest/download/update.json",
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
  const host = { initialize: vi.fn(), start: vi.fn(), shutdown: vi.fn() };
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
    const window = { MozXULElement: {} };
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
    expect(host.initialize).toHaveBeenCalledOnce();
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

test("release host never registers a sidebar, iframe editor or custom tab", () => {
  const host = readFileSync("src/host.ts", "utf8");
  expect(host).not.toMatch(
    /sidenav|Zotero_Tabs|iframe|ResizeObserver|MutationObserver|addEventListener/,
  );
  expect(host).toContain('target: "main/library/item"');
  expect(host).toContain("config(Zotero).root");
  const prefs = readFileSync("addon/chrome/content/preferences.xhtml", "utf8");
  const zh = JSON.parse(
    readFileSync("addon/chrome/locale/zh-CN/native.json", "utf8"),
  );
  for (const label of prefs.matchAll(/(?:label|placeholder)="([^"]+)"/g))
    expect(zh[label[1]]).toBeTruthy();
  expect(zh["Choose an Obsidian vault above to enable vault links."]).toBeTruthy();
  for (const label of [
    "Open in Obsidian",
    "Create Obsidian Note…",
    "Refresh Entire Note from Zotero…",
    "Export now",
    "Obsidian note · ",
    "Shown as ",
    "Edit",
    "Unlink",
  ])
    expect(zh[label]).toBeTruthy();
});

test("automatic export defaults off and has no direct preference binding", () => {
  const defaults = new Map();
  runInNewContext(readFileSync("addon/prefs.js", "utf8"), {
    pref: (k: string, v: unknown) => defaults.set(k, v),
  });
  expect(defaults.get("extensions.zotero.obsidianlive.export")).toBe(false);
  const pane = readFileSync("addon/chrome/content/preferences.xhtml", "utf8");
  expect(pane).not.toContain(
    'preference="extensions.zotero.obsidianlive.export"',
  );
  expect(pane).toMatch(/<checkbox id="olv-export" disabled="true"/);
});

test("Settings uses Zotero's native sections and keeps every preference binding", () => {
  const pane = readFileSync("addon/chrome/content/preferences.xhtml", "utf8");
  const headings = [
    ...pane.matchAll(
      /<groupbox aria-labelledby="([^"]+)">\s*<label><html:h2 id="\1">([^<]+)<\/html:h2><\/label>/g,
    ),
  ];
  expect(headings.map(([, , title]) => title)).toEqual([
    "Obsidian Vault",
    "Editing and Formatting",
    "LaTeX Suite",
    "Wikilinks",
    "One-way export",
  ]);
  const controls = pane.match(/<checkbox\b[^>]+>/g) ?? [];
  expect(controls).toHaveLength(13);
  for (const control of controls) expect(control).toContain('native="true"');
  const bound = [
    ...pane.matchAll(/preference="extensions\.zotero\.obsidianlive\.(\w+)"/g),
  ];
  expect(bound.map(([, key]) => key).sort()).toEqual([
    "brackets",
    "callouts",
    "checkboxes",
    "fraction",
    "latex",
    "links",
    "markdown",
    "matrix",
    "papers",
    "preview",
    "slash",
    "style",
  ]);
});

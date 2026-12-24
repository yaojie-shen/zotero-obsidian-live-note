import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { test, expect, vi } from "vitest";
import { configFile } from "../src/core/integration";
import { render } from "../src/core/template";
import { exportAccess } from "../src/native/access";

const flag = "obsidianlive.export",
  binding = flag + "Binding";
const layout = `{% persist "outline" %}{% endpersist %}
{% for child in notes %}{{ child.note }}{% endfor %}
{% persist "thoughts" %}{% endpersist %}`;
function fixture(prefs: Record<string, unknown> = {}) {
  const values: Record<string, unknown> = {
    "mdbc.sourcedir": "/vault",
    ...prefs,
  };
  const observers = new Map<string, () => void>();
  const set = vi.fn((key: string, value: unknown) => {
    values[key] = value;
    observers.get(key)?.();
  });
  const file = {
    isSymlink: () => false,
    isWritable: () => true,
    isReadable: () => true,
  };
  const z = {
    Prefs: {
      get: (k: string) => values[k],
      set,
      clear: vi.fn((key: string) => set(key, undefined)),
      registerObserver(k: string, f: () => void) {
        observers.set(k, f);
        return k;
      },
      unregisterObserver(k: string) {
        observers.delete(k);
      },
    },
    File: { pathToFile: (_path: string) => file },
    Profile: { dir: "/profile" },
  };
  const format: Record<string, unknown> = { templatePath: "template.txt" };
  const disk: Record<string, string> = {
    [configFile]: JSON.stringify({ exportFormats: [format] }),
    "template.txt": layout,
  };
  const io = {
    read: vi.fn(),
    write: vi.fn(),
    writeUTF8: vi.fn(),
    makeDirectory: vi.fn(),
    move: vi.fn(),
    remove: vi.fn(),
    getChildren: vi.fn(async (_p: string) => [] as string[]),
    readUTF8: vi.fn(async (p: string) => disk[p.split("/").slice(2).join("/")]),
    exists: async (p: string) => ["/vault", "/other", "/profile"].includes(p),
    stat: vi.fn(async (p: string) => ({
      type: /\./.test(p) ? "regular" : "directory",
      creationTime: 123,
      size: 1,
      lastModified: 1,
    })),
  };
  const restart = (runtime = render) => exportAccess(z, io, runtime);
  const gate = restart();
  return { z, io, values, set, file, disk, gate, restart };
}
test.each([undefined, false, true, "true", 1])(
  "no opt-in from legacy %j, setting a vault, or rechecking",
  async (value) => {
    const f = fixture({ [flag]: value });
    expect(f.gate.active()).toBe(false);
    await f.gate.recheck();
    f.set("obsidianlive.sourcedir", "/other");
    await f.gate.recheck();
    expect(f.gate.active()).toBe(false);
    expect(f.values[flag]).not.toBe(true);
    expect(f.values[binding]).toBeFalsy();
  },
);
test("explicit opt-in needs a successful check, survives restart after revalidation and cannot follow MarkDB", async () => {
  const f = fixture();
  await f.gate.set(true);
  expect(f.gate.active()).toBe(false);
  await f.gate.recheck();
  await f.gate.set(true);
  expect(f.gate.active()).toBe(true);
  expect(f.values[flag]).toBe(true);
  expect(f.values[binding]).toMatch(/^v1:[a-f0-9]{64}$/);
  f.gate.close();
  const g = f.restart();
  expect(g.active()).toBe(false);
  await g.recheck();
  expect(g.active()).toBe(true);
  f.set("mdbc.sourcedir", "/other");
  expect(g.active()).toBe(false);
  f.set("mdbc.sourcedir", "/vault");
  await g.recheck();
  expect(g.active()).toBe(false);
});
test("automatic export accepts distinct configured block names", async () => {
  const f = fixture();
  f.disk["template.txt"] = layout
    .replace("outline", "索引")
    .replace("thoughts", "my_notes");
  await f.gate.recheck();
  await f.gate.set(true);
  expect(f.gate.active()).toBe(true);
});
test.each([
  "",
  "plain",
  "{% invalid %}",
  "{# " + layout + " #}",
  layout.replace("{{ child.note }}", "fixed"),
  layout.replace("{{ child.note }}", "") + "{{ notes[0].note }}",
  layout.replace("outline", " "),
  layout.replace("outline", " leading"),
  layout.replace("outline", "bad%%name"),
  layout.replace("outline", "trailing "),
  layout.replace(
    '{% persist "outline" %}{% endpersist %}',
    "%% begin outline %%%% end outline %%",
  ),
  "```md\n" + layout + "\n```",
  layout.replace("outline", "thoughts"),
  layout.replace("{{ child.note }}", "{{ child.note | unknown }}"),
  "{% if false %}" + layout + "{% endif %}",
  '{% include "other.md" ignore missing %}' + layout,
])("reject an unusable rendered layout %#", async (source) => {
  const f = fixture();
  f.disk["template.txt"] = source;
  await f.gate.recheck();
  await f.gate.set(true);
  expect(f.gate.active()).toBe(false);
});
test.each([
  { "mdbc.filefilterstrategy": "customfileregexp", "mdbc.filepattern": "[" },
  { "mdbc.filefilterstrategy": "customfileregexp", "mdbc.filepattern": ".*" },
  { "mdbc.matchstrategy": "unknown" },
  { "mdbc.matchstrategy": "zotitemkey", "mdbc.zotkeyregexp": "[a-z]+" },
  { "mdbc.matchstrategy": "zotitemkey", "mdbc.zotkeyregexp": "[" },
  { "mdbc.matchstrategy": "citekeyyaml", "mdbc.yamlkeyword": " " },
])(
  "invalid active matching options cannot fall back to defaults %#",
  async (opts) => {
    const f = fixture(opts);
    await f.gate.recheck();
    await f.gate.set(true);
    expect(f.gate.active()).toBe(false);
  },
);

type Setup = ReturnType<typeof fixture>;
function watch(gate: Setup["gate"]) {
  let last!: Parameters<Parameters<typeof gate.subscribe>[0]>[0];
  gate.subscribe((s) => {
    last = s;
  });
  return () => last;
}

test.each([
  ["unset", (f: Setup) => f.set("mdbc.sourcedir", undefined)],
  ["relative", (f: Setup) => f.set("obsidianlive.sourcedir", "relative")],
  [
    "traversal",
    (f: Setup) => f.set("obsidianlive.sourcedir", "/other/../vault"),
  ],
  ["link", (f: Setup) => (f.file.isSymlink = () => true)],
  ["unreadable", (f: Setup) => (f.file.isReadable = () => false)],
  ["read only", (f: Setup) => (f.file.isWritable = () => false)],
  [
    "cannot list",
    (f: Setup) => f.io.getChildren.mockRejectedValue(new Error()),
  ],
  [
    "not a directory",
    (f: Setup) =>
      f.io.stat.mockResolvedValue({
        type: "regular",
        creationTime: 1,
        lastModified: 1,
        size: 1,
      }),
  ],
  ["missing format", (f: Setup) => delete f.disk[configFile]],
  ["missing template", (f: Setup) => delete f.disk["template.txt"]],
  [
    "unsafe first format",
    (f: Setup) =>
      (f.disk[configFile] = JSON.stringify({
        exportFormats: [
          { templatePath: "../template.txt" },
          { templatePath: "template.txt" },
        ],
      })),
  ],
  [
    "template directory",
    (f: Setup) =>
      f.io.stat.mockResolvedValue({
        type: "directory",
        creationTime: 1,
        lastModified: 1,
        size: 1,
      }),
  ],
  [
    "template link",
    (f: Setup) =>
      (f.z.File.pathToFile = (p) => ({
        ...f.file,
        isSymlink: () => p === "/vault/template.txt",
      })),
  ],
  [
    "backup link",
    (f: Setup) =>
      (f.z.File.pathToFile = (p) => ({
        ...f.file,
        isSymlink: () => p === "/profile/obsidian-live",
      })),
  ],
] as const)("blocks %s and gives a reason", async (_, breakSetup) => {
  const f = fixture();
  breakSetup(f);
  const state = watch(f.gate);
  await f.gate.recheck();
  expect(state()).toMatchObject({
    checked: false,
    ready: false,
    reason: expect.stringMatching(/vault|Zotero|template/i),
  });
  await f.gate.set(true);
  expect(f.gate.active()).toBe(false);
});

test("only the effective options matter and text export needs no creation or image path", async () => {
  const f = fixture({
    "obsidianlive.sourcedir": "/vault/",
    "mdbc.zotkeyregexp": "[",
    "mdbc.filepattern": "[",
  });
  f.disk[configFile] = JSON.stringify({
    exportFormats: [
      {
        templatePath: "template.txt",
        outputPathTemplate: null,
        imageOutputPathTemplate: "../no",
      },
    ],
  });
  const state = watch(f.gate);
  await f.gate.recheck();
  expect(state()).toMatchObject({
    checked: false,
    ready: true,
    root: "/vault",
  });
  expect(f.set).not.toHaveBeenCalled();
  for (const op of [
    f.io.write,
    f.io.writeUTF8,
    f.io.makeDirectory,
    f.io.move,
    f.io.remove,
  ])
    expect(op).not.toHaveBeenCalled();
  await f.gate.set(true);
  f.set("mdbc.sourcedir", "/other");
  expect(f.gate.active()).toBe(true);
  f.set("mdbc.matchstrategy", "zotitemkey");
  expect(f.gate.active()).toBe(false);
  f.set("mdbc.zotkeyregexp", "/items/(\\w+)");
  await f.gate.recheck();
  expect(state()).toMatchObject({ checked: false, ready: true });
});

test("an unusable runtime cannot opt in", async () => {
  const f = fixture();
  f.gate.close();
  const g = f.restart(() => {
    throw Error();
  });
  const state = watch(g);
  await g.recheck();
  expect(state()).toMatchObject({
    checked: false,
    ready: false,
    reason: expect.stringMatching(/syntax/),
  });
});
test.each(["enable", "recheck", "startup"])(
  "immediate disable supersedes pending %s",
  async (phase) => {
    const f = fixture();
    await f.gate.recheck();
    if (phase !== "enable") await f.gate.set(true);
    let release!: (v: string[]) => void;
    f.io.getChildren.mockImplementationOnce(
      () =>
        new Promise((ok) => {
          release = ok;
        }),
    );
    if (phase === "startup") f.gate.close();
    const g = phase === "startup" ? f.restart() : f.gate;
    const state = watch(g);
    const pending =
      phase === "enable"
        ? g.set(true)
        : phase === "recheck"
          ? g.recheck()
          : undefined;
    await vi.waitFor(() => expect(release).toBeDefined());
    expect(state()).toMatchObject({ ready: false, checked: true });
    expect(g.active()).toBe(false);
    await g.set(false);
    expect(state().checked).toBe(false);
    release([]);
    await pending;
    await g.recheck();
    expect(state()).toMatchObject({ checked: false, ready: true });
    expect(f.values[flag]).not.toBe(true);
  },
);
test("late success for a previous directory cannot win over a newer failure", async () => {
  const f = fixture();
  const state = watch(f.gate);
  await f.gate.recheck();
  let release!: (v: string[]) => void;
  f.io.getChildren.mockImplementationOnce(
    () =>
      new Promise((ok) => {
        release = ok;
      }),
  );
  const pending = f.gate.set(true);
  await vi.waitFor(() => expect(release).toBeDefined());
  f.set("mdbc.sourcedir", "relative");
  await f.gate.recheck();
  release([]);
  await pending;
  expect(state()).toMatchObject({
    root: "relative",
    ready: false,
    checked: false,
  });
});
test.each(["template", "first format", "replacement directory", "access loss"])(
  "a change in %s before consent, restart or a write fails closed",
  async (what) => {
    for (const phase of ["enable", "restart", "save"]) {
      const f = fixture();
      await f.gate.recheck();
      if (phase !== "enable") await f.gate.set(true);
      if (what === "template") f.disk["template.txt"] = "header" + layout;
      if (what === "first format")
        f.disk[configFile] = JSON.stringify({
          exportFormats: [{ name: "changed", templatePath: "template.txt" }],
        });
      if (what === "replacement directory") {
        const stat = f.io.stat.getMockImplementation()!;
        f.io.stat.mockImplementation(async (p) => ({
          ...(await stat(p)),
          creationTime: 111,
        }));
      }
      if (what === "access loss") f.file.isWritable = () => false;
      let g = f.gate;
      if (phase === "restart") {
        g.close();
        g = f.restart();
        await g.recheck();
      } else if (phase === "enable") await g.set(true);
      else await expect(g.authorize()).rejects.toThrow();
      expect(g.active()).toBe(false);
      f.file.isWritable = () => true;
      await g.recheck();
      expect(g.active()).toBe(false);
      expect(f.values[flag]).not.toBe(true);
    }
  },
);

function openSettings(f: Setup, locale: string, active: boolean | null = true) {
  const strings = readFileSync(
    "addon/chrome/locale/" + locale + "/native.json",
    "utf8",
  );
  const controls = new Map<string, any>();
  const pane = readFileSync("addon/chrome/content/preferences.xhtml", "utf8");
  for (const [, id, label] of pane.matchAll(
    /id="(olv-[^"]+)"[^>]*?(?:label="([^"]*)")?\s*\/?>/g,
  )) {
    controls.set(id, {
      label,
      hasAttribute: (k: string) => k === "label" && !!label,
      getAttribute: () => label,
      setAttribute(k: string, val: string) {
        Object.assign(this, { [k]: val });
      },
      addEventListener(k: string, fn: () => void) {
        Object.assign(this, { [k]: fn });
      },
    });
  }
  const toggle = controls.get("olv-export"),
    reason = controls.get("olv-export-status"),
    retry = controls.get("olv-export-recheck");
  const unload = vi.fn();
  runInNewContext(
    readFileSync("addon/chrome/content/preferences.js", "utf8") +
      "\nObsidianLiveSettings.init()",
    {
      ChromeUtils: {
        importESModule: () => ({
          AddonManager: {
            getAddonByID: async (id: string) =>
              id === "daeda@mit.edu" && active !== null
                ? { isActive: active }
                : null,
          },
          FilePicker: class {
            returnOK = 1;
            init() {}
            async show() {
              return 0;
            }
          },
        }),
      },
      document: {
        querySelectorAll: () => controls.values(),
        getElementById: (id: string) => controls.get(id),
      },
      window: { addEventListener: unload },
      Zotero: {
        ...f.z,
        ObsidianLiveExport: f.gate,
        File: { getContentsFromURL: () => strings },
      },
    },
  );
  return { controls, toggle, reason, retry, unload };
}
test.each(["en-US", "zh-CN"])(
  "Settings pane requires explicit consent and localizes recheck in %s",
  async (locale) => {
    const f = fixture();
    delete f.disk["template.txt"];
    const zh = locale === "zh-CN";
    const { controls, toggle, reason, retry, unload } = openSettings(f, locale);
    expect(toggle.disabled).toBe(true);
    expect(retry.label).toBe(zh ? "重新核对" : "Recheck");
    await vi.waitFor(() =>
      expect(reason.textContent).toMatch(zh ? /模板文件/ : /template file/),
    );
    expect(toggle.checked).toBe(false);
    expect(controls.get("olv-path").value).toBe("/vault");
    f.disk["template.txt"] = layout;
    await retry.command();
    expect(toggle).toMatchObject({ disabled: false, checked: false });
    expect(reason.textContent).toMatch(zh ? /单独核对/ : /checked separately/);
    toggle.checked = true;
    const pending = toggle.command();
    expect(toggle).toMatchObject({ disabled: false, checked: true });
    expect(f.values[flag]).not.toBe(true);
    await pending;
    expect(f.gate.active()).toBe(true);
    const checking = retry.command();
    expect(toggle).toMatchObject({ disabled: false, checked: true });
    toggle.checked = false;
    toggle.command();
    expect(f.values[flag]).toBe(false);
    await checking;
    expect(f.gate.active()).toBe(false);
    unload.mock.calls[0][1]();
    f.set("mdbc.sourcedir", "/other");
    expect(controls.get("olv-path").value).toBe("/vault");
  },
);

test.each([
  '{% include "extra.md" ignore missing %}',
  '{% if itemType == "preprint" %}{% include "extra.md" %}{% endif %}',
  '{% if itemType == "preprint" %}{{ title | unknown }}{% endif %}',
  '{% if itemType == "preprint" %}{% from "extra.md" import example %}{% endif %}',
])(
  "single-file validation checks array fields inside persist blocks %#",
  async (statement) => {
    for (const nested of [false, true]) {
      const f = fixture();
      f.disk["template.txt"] = nested
        ? layout.replace("{% endpersist %}", statement + "{% endpersist %}")
        : statement + layout;
      const state = watch(f.gate);
      await f.gate.recheck();
      await f.gate.set(true);
      expect(state()).toMatchObject({ ready: false, checked: false });
      expect(f.gate.active()).toBe(false);
    }
  },
);

test.each(["valid", "invalid", "disable", "close"])(
  "authorization waits for passive validation and resolves safely on %s",
  async (outcome) => {
    const f = fixture();
    await f.gate.recheck();
    await f.gate.set(true);
    let finish!: (v: string[]) => void;
    f.io.getChildren.mockImplementationOnce(
      () =>
        new Promise((ok) => {
          finish = ok;
        }),
    );
    const pending = f.gate.recheck();
    await vi.waitFor(() => expect(finish).toBeDefined());
    let returned = false;
    const grant = f.gate
      .authorize()
      .then(
        () => true,
        () => false,
      )
      .finally(() => {
        returned = true;
      });
    await new Promise((ok) => setTimeout(ok, 0));
    expect(returned).toBe(false);
    if (outcome === "disable") await f.gate.set(false);
    if (outcome === "close") f.gate.close();
    if (outcome === "invalid") delete f.disk["template.txt"];
    if (outcome === "disable" || outcome === "close")
      expect(await grant).toBe(false);
    finish([]);
    await pending;
    expect(await grant).toBe(outcome === "valid");
    expect(f.gate.active()).toBe(outcome === "valid");
  },
);

test("a stale failed read cannot revoke a newer explicit opt-in", async () => {
  const f = fixture();
  await f.gate.recheck();
  await f.gate.set(true);
  const old = await f.gate.authorize();
  await f.gate.set(false);
  await f.gate.set(true);
  expect(old.current()).toBe(false);
  expect(() => old.revoke(Error("stale template"))).toThrow("stale template");
  expect(f.gate.active()).toBe(true);
});

const localDir = "obsidianlive.sourcedir",
  markDir = "mdbc.sourcedir";
function markDBFixture(prefs: Record<string, unknown> = {}) {
  const f = fixture({ [localDir]: "/vault", [markDir]: "/other", ...prefs });
  const stat = f.io.stat.getMockImplementation()!;
  f.io.stat.mockImplementation(async (p) =>
    p === "/other/.obsidian" || p === "/vault/.obsidian"
      ? { ...(await stat(p)), type: "directory" }
      : stat(p),
  );
  return f;
}
test.each(["en-US", "zh-CN"])(
  "Use MarkDB preserves the approved vault on failure and follows a repaired source in %s",
  async (locale) => {
    const f = markDBFixture({ [markDir]: "" });
    const { controls } = openSettings(f, locale);
    await f.gate.recheck();
    await f.gate.set(true);
    const previous = f.values[binding];
    const button = controls.get("olv-clear");
    await button.command();
    expect(f.values[localDir]).toBe("/vault");
    expect(f.z.Prefs.clear).not.toHaveBeenCalled();
    expect(f.values[binding]).toBe(previous);
    expect(f.gate.active()).toBe(true);
    const status = controls.get("olv-markdb-status");
    expect(status.textContent).toMatch(
      locale === "en-US" ? /choose.*MarkDB/i : /MarkDB.*选择/,
    );
    f.set(markDir, "/other/");
    delete f.disk[configFile];
    await button.command();
    expect(f.values[localDir]).toBeUndefined();
    expect(controls.get("olv-path").value).toBe("/other");
    expect(f.gate.active()).toBe(false);
    expect(f.values[flag]).toBe(false);
    expect(status.textContent).toMatch(
      locale === "en-US" ? /Using MarkDB/ : /已沿用/,
    );
    f.set(markDir, "/vault");
    expect(controls.get("olv-path").value).toBe("/vault");
    await f.gate.recheck();
    expect(f.gate.active()).toBe(false);
  },
);
test.each([
  "disabled",
  "uninstalled",
  "MarkDB disabled by preference",
  "empty",
  "bad type",
  "relative",
  "parent",
  "symlink",
  "no access",
  "not a directory",
  "missing .obsidian",
  "listing failed",
  "invalid matching",
])(
  "Use MarkDB refuses %s without disturbing a local choice",
  async (condition) => {
    const f = markDBFixture();
    if (condition === "MarkDB disabled by preference")
      f.set("mdbc.enable", false);
    if (condition === "empty") f.set(markDir, "  ");
    if (condition === "bad type") f.set(markDir, true);
    if (condition === "relative") f.set(markDir, "folder");
    if (condition === "parent") f.set(markDir, "/tmp/../other");
    if (condition === "symlink")
      f.z.File.pathToFile = (p) => ({
        ...f.file,
        isSymlink: () => p === "/other/.obsidian",
      });
    if (condition === "no access")
      f.z.File.pathToFile = (p) => ({
        ...f.file,
        isReadable: () => p !== "/other",
      });
    if (condition === "not a directory" || condition === "missing .obsidian") {
      const stat = f.io.stat.getMockImplementation()!;
      f.io.stat.mockImplementation(async (p) =>
        p === (condition === "not a directory" ? "/other" : "/other/.obsidian")
          ? { ...(await stat(p)), type: "regular" }
          : stat(p),
      );
    }
    if (condition === "listing failed")
      f.io.getChildren.mockImplementation(async (p) => {
        if (p === "/other") throw Error("denied");
        return [];
      });
    if (condition === "invalid matching") f.set("mdbc.matchstrategy", "bad");
    const { controls } = openSettings(
      f,
      "en-US",
      condition === "uninstalled" ? null : condition !== "disabled",
    );
    await controls.get("olv-clear").command();
    expect(f.values[localDir]).toBe("/vault");
    expect(f.z.Prefs.clear).not.toHaveBeenCalled();
    expect(controls.get("olv-markdb-status").textContent).toMatch(/MarkDB/);
    expect(controls.get("olv-clear").disabled).toBe(false);
  },
);
test("Use MarkDB allows a readable vault for links without requiring write access or a connector", async () => {
  const f = markDBFixture();
  delete f.disk[configFile];
  f.file.isWritable = () => false;
  const { controls } = openSettings(f, "en-US");
  await controls.get("olv-clear").command();
  expect(f.values[localDir]).toBeUndefined();
  expect(controls.get("olv-path").value).toBe("/other");
  expect(f.gate.active()).toBe(false);
});
test("Use MarkDB on the same vault retains consent and repeated clicks are harmless", async () => {
  const f = markDBFixture({ [markDir]: "/vault/" });
  const { controls } = openSettings(f, "en-US");
  await f.gate.recheck();
  await f.gate.set(true);
  const previous = f.values[binding];
  for (let i = 0; i < 2; i++) await controls.get("olv-clear").command();
  expect(f.z.Prefs.clear).toHaveBeenCalledTimes(1);
  expect(f.values[localDir]).toBeUndefined();
  expect(f.values[binding]).toBe(previous);
  expect(f.gate.active()).toBe(true);
});
test.each(["source", "local", "picker", "unload", "shutdown"])(
  "Use MarkDB cannot commit a stale check after %s",
  async (change) => {
    const f = markDBFixture();
    const { controls, unload } = openSettings(f, "en-US");
    let release!: (v: string[]) => void;
    f.io.getChildren.mockImplementation(async (p) =>
      p === "/other"
        ? new Promise((ok) => {
            release = ok;
          })
        : [],
    );
    const pending = controls.get("olv-clear").command();
    await vi.waitFor(() => expect(release).toBeDefined());
    expect(controls.get("olv-clear").disabled).toBe(true);
    if (change === "source") {
      f.set(markDir, "/new");
      f.set(markDir, "/other");
    }
    if (change === "local") f.set(localDir, "/new");
    if (change === "picker") await controls.get("olv-browse").command();
    if (change === "unload") unload.mock.calls[0][1]();
    if (change === "shutdown") f.gate.close();
    release([]);
    await pending;
    expect(f.z.Prefs.clear).not.toHaveBeenCalled();
    expect(f.values[localDir]).toBe(change === "local" ? "/new" : "/vault");
  },
);

test.each(["en-US", "zh-CN"])(
  "Clear disconnects both local and MarkDB vaults and disables vault-linked controls in %s",
  async (locale) => {
    const f = markDBFixture();
    const zh = locale === "zh-CN";
    const { controls, toggle, reason } = openSettings(f, locale);
    const disconnect = controls.get("olv-disconnect"),
      links = controls.get("olv-links"),
      papers = controls.get("olv-papers"),
      linksHelp = controls.get("olv-links-help");
    await f.gate.recheck();
    await f.gate.set(true);
    expect(disconnect.label).toBe(zh ? "清除" : "Clear");
    expect(disconnect.disabled).toBe(false);
    expect(links.disabled).toBe(false);
    expect(papers.disabled).toBe(false);
    expect(linksHelp.hidden).toBe(true);

    disconnect.command();
    expect(f.values[localDir]).toBe("");
    expect(f.values[markDir]).toBe("/other");
    expect(controls.get("olv-path").value).toBe("");
    expect(disconnect.disabled).toBe(true);
    expect(links.disabled).toBe(true);
    expect(papers.disabled).toBe(true);
    expect(linksHelp.hidden).toBe(false);
    expect(toggle).toMatchObject({ checked: false, disabled: true });
    expect(f.gate.active()).toBe(false);
    expect(reason.textContent).toMatch(zh ? /选择 Vault/ : /Choose a vault/);

    // External MarkDB changes stay ignored while cleared.
    f.set(markDir, "/vault");
    expect(controls.get("olv-path").value).toBe("");
    expect(disconnect.disabled).toBe(true);

    // Explicitly clicking Use MarkDB reconnects and re-enables vault controls.
    await controls.get("olv-clear").command();
    expect(f.values[localDir]).toBeUndefined();
    expect(controls.get("olv-path").value).toBe("/vault");
    expect(disconnect.disabled).toBe(false);
    expect(links.disabled).toBe(false);
    expect(papers.disabled).toBe(false);
    expect(linksHelp.hidden).toBe(true);
  },
);

test("Clear cancels an in-flight Use MarkDB validation so it cannot reconnect", async () => {
  const f = markDBFixture();
  const { controls } = openSettings(f, "en-US");
  let release!: (v: string[]) => void;
  f.io.getChildren.mockImplementation(async (p) =>
    p === "/other"
      ? new Promise((ok) => {
          release = ok;
        })
      : [],
  );
  const pending = controls.get("olv-clear").command();
  await vi.waitFor(() => expect(release).toBeDefined());
  controls.get("olv-disconnect").command();
  expect(f.values[localDir]).toBe("");
  expect(controls.get("olv-clear").disabled).toBe(false);
  release([]);
  await pending;
  expect(f.z.Prefs.clear).not.toHaveBeenCalled();
  expect(f.values[localDir]).toBe("");
  expect(controls.get("olv-path").value).toBe("");
});

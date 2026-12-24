var ObsidianLiveSettings = {
  init() {
    const strings = JSON.parse(
      Zotero.File.getContentsFromURL(
        "chrome://obsidianlivenote/locale/native.json",
      ),
    );
    for (const node of document.querySelectorAll(
      "#olv-settings :is(checkbox, button, input, h2, description)",
    )) {
      const key = node.hasAttribute("label")
        ? "label"
        : node.hasAttribute("placeholder")
          ? "placeholder"
          : "";
      const text = key ? node.getAttribute(key) : node.textContent;
      if (strings[text]) {
        if (key) node.setAttribute(key, strings[text]);
        else node.textContent = strings[text];
      }
    }
    const path = document.getElementById("olv-path");
    const markDB = document.getElementById("olv-clear");
    const disconnect = document.getElementById("olv-disconnect");
    const feedback = document.getElementById("olv-markdb-status");
    const links = document.getElementById("olv-links");
    const papers = document.getElementById("olv-papers");
    const linksHelp = document.getElementById("olv-links-help");
    let selection = 0;
    function report(text) {
      feedback.textContent = strings[text] || text;
      feedback.hidden = !text;
    }
    const toggle = document.getElementById("olv-export");
    const status = document.getElementById("olv-export-status");
    const gate = Zotero.ObsidianLiveExport;
    const stop = gate.subscribe(({ root, checked, ready, reason }) => {
      if (path.value !== root) report("");
      path.title = path.value = root;
      disconnect.disabled = !root;
      links.disabled = papers.disabled = !root;
      linksHelp.hidden = !!root;
      toggle.checked = checked;
      toggle.disabled = !checked && !ready;
      status.textContent = strings[reason] || reason;
    }, true);
    window.addEventListener(
      "unload",
      () => {
        selection++;
        stop();
      },
      { once: true },
    );
    toggle.addEventListener("command", () => gate.set(toggle.checked));
    document
      .getElementById("olv-export-recheck")
      .addEventListener("command", () => gate.recheck());
    gate.recheck();
    document
      .getElementById("olv-browse")
      .addEventListener("command", async () => {
        const version = ++selection;
        report("");
        markDB.disabled = false;
        const { FilePicker } = ChromeUtils.importESModule(
          "chrome://zotero/content/modules/filePicker.mjs",
        );
        const picker = new FilePicker();
        picker.init(
          window,
          strings["Choose an Obsidian vault"] || "Choose an Obsidian vault",
          picker.modeGetFolder,
        );
        if (
          (await picker.show()) === picker.returnOK &&
          version === selection
        ) {
          Zotero.Prefs.set("obsidianlive.sourcedir", picker.file);
        }
      });
    disconnect.addEventListener("command", () => {
      if (disconnect.disabled) return;
      selection++;
      report("");
      markDB.disabled = false;
      Zotero.Prefs.set("obsidianlive.sourcedir", "");
    });
    async function enabled() {
      const { AddonManager } = ChromeUtils.importESModule(
        "resource://gre/modules/AddonManager.sys.mjs",
      );
      return (
        (await AddonManager.getAddonByID("daeda@mit.edu"))?.isActive === true
      );
    }
    markDB.addEventListener("command", async () => {
      if (markDB.disabled) return;
      const version = ++selection;
      const current = () => version === selection;
      markDB.disabled = true;
      report("Checking…");
      try {
        const message = await gate.useMarkDB(enabled, current);
        if (current()) report(message);
      } catch {
        if (current())
          report(
            "Could not switch to MarkDB. Check your settings and try again.",
          );
      } finally {
        if (current()) markDB.disabled = false;
      }
    });
  },
};

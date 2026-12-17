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
    const display = () => {
      path.value =
        Zotero.Prefs.get("obsidianlive.sourcedir") ||
        Zotero.Prefs.get("mdbc.sourcedir") ||
        "";
      path.title = path.value;
    };
    display();
    document
      .getElementById("olv-browse")
      .addEventListener("command", async () => {
        const { FilePicker } = ChromeUtils.importESModule(
          "chrome://zotero/content/modules/filePicker.mjs",
        );
        const picker = new FilePicker();
        picker.init(
          window,
          strings["Choose an Obsidian vault"] || "Choose an Obsidian vault",
          picker.modeGetFolder,
        );
        if ((await picker.show()) === picker.returnOK) {
          Zotero.Prefs.set("obsidianlive.sourcedir", picker.file);
          display();
        }
      });
    document.getElementById("olv-clear").addEventListener("command", () => {
      Zotero.Prefs.clear("obsidianlive.sourcedir");
      display();
    });
  },
};

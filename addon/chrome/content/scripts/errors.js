// Install before the editor bundle so initialization failures reach Zotero too.
(() => {
  function report(message) {
    window.parent.postMessage(
      {
        channel: "obsidianlivenote",
        token: location.hash.slice(1),
        type: "error",
        message: String(message),
      },
      "*",
    );
  }
  window.addEventListener(
    "error",
    (event) => {
      if (event.target instanceof HTMLScriptElement)
        report("Failed to load " + event.target.src);
      else if (event.message)
        report(
          event.message + " (" + event.filename + ":" + event.lineno + ")",
        );
    },
    true,
  );
  window.addEventListener("unhandledrejection", (event) =>
    report(event.reason),
  );
})();

import Turndown from "turndown";
const converter = new Turndown({
  headingStyle: "atx",
  bulletListMarker: "-",
  codeBlockStyle: "fenced",
});
const escape = converter.escape.bind(converter);
converter.escape = (text) =>
  text
    .split(/(\$\$[\s\S]+?\$\$|\$(?!\s)(?:\\.|[^$\n\\])+?(?<!\s)\$)/g)
    .map((part, i) => (i % 2 ? part : escape(part)))
    .join("");
converter.remove(["script", "style", "iframe"]);
converter.addRule("math", {
  filter: (node) =>
    node.classList.contains("math") || node.classList.contains("math-display"),
  replacement: (_, node) => {
    const text = node.textContent?.trim() || "";
    const display =
      node.classList.contains("math-display") ||
      text.startsWith("$$") ||
      node.nodeName === "PRE";
    const raw = text.replace(/^[$]{1,2}|[$]{1,2}$/g, "");
    return display ? "\n\n$$\n" + raw + "\n$$\n\n" : "$" + raw + "$";
  },
});
converter.addRule("pre", {
  filter: (node) =>
    node.nodeName === "PRE" &&
    !node.classList.contains("math") &&
    !node.classList.contains("math-display") &&
    node.firstElementChild?.nodeName !== "CODE",
  replacement: (_, node) => {
    const text = node.textContent || "";
    const fence = "`".repeat(
      Math.max(
        3,
        ...Array.from(text.matchAll(/^`+/gm), (m) => m[0].length + 1),
      ),
    );
    return "\n\n" + fence + "\n" + text + "\n" + fence + "\n\n";
  },
});
converter.addRule("annotation", {
  filter: (node) => node.hasAttribute("data-annotation"),
  replacement: (content, node) => {
    try {
      const a = JSON.parse(
        decodeURIComponent(node.getAttribute("data-annotation")!),
      );
      const match =
        /\/(?:groups\/(\d+)|users\/[^/]+(?:\/[^/]+)?)\/items\/(\w+)$/.exec(
          a.attachmentURI,
        );
      if (match && /^\w+$/.test(a.annotationKey || "")) {
        const library = match[1] ? "groups/" + match[1] : "library";
        const page = encodeURIComponent(a.pageLabel ?? 1);
        // The template adds the wiki embed at the closing parenthesis,
        // then removes the Go link. Keep it separated from later URLs.
        const link =
          "[Go to annotation](zotero://open-pdf/" +
          library +
          "/items/" +
          match[2] +
          "?page=" +
          page +
          "&annotation=" +
          a.annotationKey +
          ")";
        return node.nodeName === "IMG"
          ? "\n\n" + link + "\n\n"
          : content + " " + link;
      }
    } catch {
      /* Preserve the text of malformed annotations. */
    }
    return content || node.getAttribute("alt") || "";
  },
});
export function toMarkdown(html: string) {
  // In the editor, template contents are inert, even for remote <img> URLs.
  let source: string | DocumentFragment = html;
  if (typeof document !== "undefined") {
    const template = document.createElement("template");
    template.innerHTML = html;
    source = template.content;
  }
  return converter
    .turndown(source)
    .replace(/(\[Go to annotation\]\(zotero:\/\/[^)]+\))(?=\n|\S)/g, "$1 ");
}

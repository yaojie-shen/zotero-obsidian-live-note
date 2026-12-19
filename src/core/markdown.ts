import { calloutMarker, taskMarker } from "./markers";
import Turndown from "turndown";
const converter = new Turndown({
  headingStyle: "atx",
  bulletListMarker: "-",
  codeBlockStyle: "fenced",
});
const escape = converter.escape.bind(converter);
converter.escape = (text) =>
  text
    .split(
      /((?:\\\\)*\\\$|(?:\\\\)+(?=\$)|\[\[[^\]\n]+\]\]|\$\$[\s\S]+?\$\$|\$(?!\s)(?:\\.|[^$\n\\])+?(?<!\s)\$)/g,
    )
    .map((part, i) => (i % 2 ? part : escape(part)))
    .join("");
// Restore only the leading marker in its own container. Delegate numbering,
// indentation and nested quotes to Turndown's original block rules.
for (const filter of ["li", "blockquote"] as const) {
  const render = converter.rules.array.find(
    (rule) => rule.filter === filter,
  )!.replacement!;
  converter.addRule(filter + "Marker", {
    filter,
    replacement(content, node, options) {
      const first = node.firstChild;
      const start = first?.nodeName === "P" ? first.firstChild : first;
      if (
        start?.nodeType === 3 &&
        (filter !== "li" || node.parentNode?.nodeName === "UL")
      ) {
        // The next run may supply the separator, but never part of the
        // marker. A hard break or nested list ends the line.
        const next = start.nextSibling;
        const continuation =
          next &&
          !["BR", "UL", "OL", "P"].includes(next.nodeName) &&
          !/^\s/.test(next.textContent || "");
        const marker = (filter === "li" ? taskMarker : calloutMarker)(
          (start.textContent || "") + (continuation ? "\uFFFC" : ""),
        )?.[0];
        if (marker && content.trimStart().startsWith(escape(marker)))
          content = content.replace(escape(marker), marker);
      }
      return render(content, node, options);
    },
  });
}
converter.remove(["script", "style", "iframe"]);
converter.addRule("highlight", {
  filter: (node) =>
    node.nodeName === "SPAN" &&
    /background-color:\s*(?:rgba\(255,\s*212,\s*0,\s*0\.5\)|#ffd40080)/i.test(
      node.getAttribute("style") || "",
    ),
  replacement: (t) => "==" + t + "==",
});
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
converter.addRule("nativeImage", {
  filter: (node) =>
    node.nodeName === "IMG" && node.hasAttribute("data-live-image"),
  replacement: (_, node) =>
    "\n\n![[" + node.getAttribute("data-live-image") + "]]\n\n",
});
converter.addRule("strike", {
  filter: ["del", "s"],
  replacement: (t) => "~~" + t + "~~",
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
        // Keep the annotation link separated from later URLs.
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
export function toMarkdown(html: string | DocumentFragment) {
  // In the editor, template contents are inert, even for remote <img> URLs.
  let source: string | DocumentFragment = html;
  if (typeof html === "string" && typeof document !== "undefined") {
    const template = document.createElement("template");
    template.innerHTML = html;
    source = template.content;
  }
  return converter
    .turndown(source)
    .replace(/(\[Go to annotation\]\(zotero:\/\/[^)]+\))(?=\n|\S)/g, "$1 ");
}

// The older serializer changes the list prefix at the item, never dashes,
// numbers or indentation found in arbitrary Markdown (e.g. fenced code).
export function priorMarkdown(
  fragment: DocumentFragment,
  desktopURI: string,
  annotations: Map<string, string>,
) {
  const prior = new Turndown(converter.options);
  prior.escape = converter.escape;
  prior.rules.array = converter.rules.array.slice();
  prior.remove(["script", "style", "iframe"]);
  const item = prior.rules.array.find(
    (rule) => rule.filter === "li",
  )!.replacement!;
  prior.addRule("compactList", {
    filter: "li",
    replacement(content, node, options) {
      const line = item(content, node, options);
      const extra = node.parentNode?.nodeName === "UL" ? "  " : " ";
      return line
        .replace(/^-   /, "- ")
        .replace(/^(\d+\.)  /, "$1 ")
        .replaceAll("\n" + extra, "\n");
    },
  });
  prior.addRule("citationItem", {
    filter: (node) => node.classList.contains("citation-item"),
    replacement: (label) => "[" + label + "](" + desktopURI + ")",
  });
  prior.addRule("leadingAnnotation", {
    filter: (node) => node.hasAttribute("data-annotation"),
    replacement(content, node) {
      const link = annotations.get(node.getAttribute("data-annotation")!)!;
      return node.nodeName === "IMG" ? "  \n" + link : link + " " + content;
    },
  });
  return prior.turndown(fragment);
}

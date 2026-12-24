import { escapedOpener } from "./links";
import { enterTitle } from "./callout-input";
import { taskMarker, calloutMarker } from "../core/markers";
import { slashMenu } from "./slash";
import {
  completionPrefix,
  escaped,
  inInlineSource,
  markdownTail,
  trailingLink,
} from "./slash-commands";
import { msg } from "./locale";
import { type Catalog, suggest } from "./catalog";
import {
  type Snippet,
  type Stop,
  expansion,
  fraction,
  identityMatrix,
} from "./latex";

export type Enabled = (key: string) => boolean;
type SuiteOptions = {
  mathPreviewEnabled?: boolean;
  matrixShortcutsEnabled?: boolean;
  matrixShortcutsEnvNames?: string;
  taboutEnabled?: boolean;
  autofractionEnabled?: boolean;
  autofractionBreakingChars?: string;
  autofractionSymbol?: string;
};
declare function into(value: object, w: any): any;

export function wikiQuery(before: string) {
  const m = /\[\[([^\[\]\n|\0\uFFFC]*)$/.exec(before);
  // Evaluate the same prefix as slash commands. The opening brackets
  // and the search string are not part of a preceding expression.
  return m &&
    !escapedOpener(before, m.index) &&
    !inInlineSource(before.slice(0, m.index))
    ? m
    : undefined;
}

export function bindInput(
  doc: Document,
  catalog: Catalog,
  enabled: Enabled,
  latex: () =>
    { rules: Snippet[]; options: SuiteOptions; identity: boolean } | undefined,
  log: (s: string) => void,
  shortcuts = true,
) {
  const w: any = doc.defaultView;
  let composing = false,
    request = 0,
    index = 0,
    timer = 0;
  let choices: ReturnType<typeof suggest> = [];
  let pending: Stop[] = [],
    last = "",
    inside: any;
  const menu = doc.createElement("div");
  menu.className = "olv-menu";
  menu.setAttribute("role", "listbox");
  function close() {
    request++;
    menu.remove();
    choices = [];
    index = 0;
  }
  // The bundled ProseMirror editor owns the document, history and save
  // cycle. Only dispatch native transactions at the current text selection.
  // In math mode Zotero maps inner transactions into the outer document.
  function editorView() {
    return w.wrappedJSObject._currentEditorInstance?._editorCore?.view;
  }
  function current(allowInlineCode = false) {
    const outer = editorView();
    if (
      !outer?.editable ||
      outer.composing ||
      composing ||
      doc.activeElement?.matches(".olv-fold,.olv-type") ||
      !outer.dom.contains(doc.activeElement)
    )
      return;
    const math: any = doc.activeElement?.closest(".math-node");
    const inner = math?.wrappedJSObject?.pmViewDesc?.spec?._innerView;
    if (math && !inner) return;
    const view = inner || outer;
    if (!view.composing) view.domObserver?.flush();
    const { selection, doc: model, schema, storedMarks } = view.state;
    const { $from, from, to } = selection;
    if (
      view.composing ||
      selection.node ||
      !$from.sameParent(selection.$to) ||
      ($from.parent.type.spec.code && !inner)
    )
      return;
    const inlineCode =
      !inner && !!schema.marks.code.isInSet(storedMarks || $from.marks());
    if (inlineCode && !allowInlineCode) return;
    // Never convert across an existing math node, citation, hard break or image.
    const before: string = inner
      ? $from.parent.textBetween(0, $from.parentOffset)
      : $from.parent.textBetween(0, $from.parentOffset, "\n", "\uFFFC");

    const after: string = $from.parent.textBetween(
      selection.$to.parentOffset,
      $from.parent.content.size,
      "\n",
      "\uFFFC",
    );
    const mode: "M" | "n" | "t" = inner
      ? math.localName === "math-display"
        ? "M"
        : "n"
      : "t";
    return {
      view,
      outer,
      mode,
      from,
      to,
      before,
      after,
      model,
      selection,
      schema,
      math,
      inlineCode,
      visual: model.textBetween(from, to),
    };
  }
  type Point = NonNullable<ReturnType<typeof current>>;
  function textSelect(tr: any, p: Point, from: number, to = from) {
    return tr.setSelection(p.selection.constructor.create(tr.doc, from, to));
  }
  function replace(
    p: Point,
    start: number,
    end: number,
    text: string,
    stops: Stop[] = [],
  ) {
    const tr = p.view.state.tr.insertText(text, start, end);
    const targets = stops.map((s) => ({
      ...s,
      start: s.start + start,
      end: s.end + start,
    }));
    const first = targets.shift();
    textSelect(tr, p, first?.start ?? start + text.length, first?.end);
    p.view.dispatch(tr.scrollIntoView());
    if (p.math) {
      shift(p);
      const delta = text.length - end + start;
      pending = [
        ...targets,
        ...pending
          .filter((t) => t.start >= end)
          .map((t) => ({ ...t, start: t.start + delta, end: t.end + delta })),
      ];
      last = p.view.state.doc.textContent;
    }
  }
  function shift(p: Point) {
    const now = p.model.textContent;
    if (inside !== p.view) {
      inside = p.view;
      pending = [];
    }
    if (now !== last && pending.length) {
      let i = 0;
      while (i < Math.min(now.length, last.length) && now[i] === last[i]) i++;
      const diff = now.length - last.length;
      pending = pending
        .filter(
          (t) =>
            t.start >= i && t.end + diff <= now.length && t.start + diff >= 0,
        )
        .map((t) => ({ ...t, start: t.start + diff, end: t.end + diff }));
    }
    last = now;
  }
  function formula(p: Point, n: number, block: boolean) {
    const start = p.from - n;
    if (
      block &&
      (p.before.length !== n ||
        p.after ||
        p.selection.$from.parent.type.name !== "paragraph")
    )
      return false;

    const type = p.schema.nodes[block ? "math_display" : "math_inline"];
    const node = type.create();
    const a = block ? start - 1 : start;
    const tr = p.view.state.tr.replaceWith(a, block ? p.to + 1 : p.to, node);
    tr.setSelection(
      Object.getPrototypeOf(p.selection.constructor).fromJSON(
        tr.doc,
        into({ type: "node", anchor: a }, w),
      ),
    );
    p.view.dispatch(tr.scrollIntoView());
    return true;
  }
  function bulletStart({ selection: { $from } }: Point) {
    return (
      $from.depth >= 3 &&
      $from.index(-1) === 0 &&
      $from.node(-1).type.name === "listItem" &&
      $from.node(-2).type.name === "bulletList"
    );
  }
  function markerPrefix(p: Point, text: string) {
    const { $from } = p.selection;
    if (bulletStart(p)) return taskMarker(text);
    if (
      $from.depth > 1 &&
      $from.index(-1) === 0 &&
      $from.node(-1).type.name === "blockquote"
    )
      return calloutMarker(text);
  }

  // Zotero's link shortcut can start at the first "[" of a rendered
  // marker and replace everything up to the URL. Keep the earlier nodes
  // and marks intact by deleting only the trailing link's punctuation.
  function markerLink(p: Point) {
    if (!p.before.startsWith("[") || !p.before.includes("](")) return false;
    const { parent } = p.selection.$from;
    const first = parent.child(0);
    if (!first.isText || first.marks.length) return false;
    // textBetween represents a hard break like any other leaf. A break
    // immediately following the bare prefix also ends the marker line.
    const line =
      parent.childCount > 1 && parent.child(1).type?.name === "hardBreak"
        ? first.text
        : p.before;
    const marker = markerPrefix(p, line)?.[0];
    if (
      !marker ||
      !first.text.startsWith(marker) ||
      !enabled(bulletStart(p) ? "checkboxes" : "callouts")
    )
      return false;
    const source = completionPrefix(p.selection.$from).slice(marker.length);
    const link = trailingLink(source);
    if (!link) {
      // Zotero can only consume a non-whitespace destination. Once a
      // completed target is separated from the caret, let its native
      // rules (including math on punctuation) handle the new prose.
      if (!/\]\(\S*$/.test(p.before) && !inInlineSource(source)) return false;
      // No safe text-only label (e.g. a code mark or atom inside it).
      replace(p, p.from, p.to, ")");
      return true;
    }
    const a = p.from - link.length;
    const mark = p.schema.marks.link.create(into({ href: link.href }, w));
    const tr = p.view.state.tr
      .delete(a + 1 + link.label.length, p.to)
      .delete(a, a + 1)
      .addMark(a, a + link.label.length, mark)
      .removeStoredMark(mark)
      .setMeta("closeHistory$", true);
    p.view.dispatch(tr.scrollIntoView());
    return true;
  }

  function markdown(p: Point, key: string, source: string) {
    if (p.from !== p.to) return false;
    const input = p.before + key;
    const heading = /^(#{1,6}) $/.exec(input);
    if (heading && p.selection.$from.parent.type.name === "paragraph") {
      const a = p.from - heading[1].length;
      const tr = p.view.state.tr
        .delete(a, p.to)
        .setBlockType(
          a,
          a,
          p.schema.nodes.heading,
          into({ level: heading[1].length }, w),
        );
      p.view.dispatch(tr);
      return true;
    }
    // A task star or a callout type containing "_" is syntax, not
    // a possible opening mark. Match only the trailing prose.
    const prefix = markerPrefix(p, input);
    const offset = prefix?.[0].length ?? 0;
    const tail = markdownTail(source.slice(offset), key);
    const prose = tail + key;
    const inline =
      /(\*\*|__|~~|==|`|\*|_)([^\s*_~=`\uFFFC](?:[^\n\uFFFC]*?[^\s*_~=`\uFFFC])?)\1$/.exec(
        prose,
      );
    if (!inline) {
      // Zotero can retry against the entire marker line, even across a
      // native link or code mark. Its underscore rule skips word-internal
      // openers. Other punctuation can first trigger native dollar math.
      if (prefix && "*_~`".includes(key)) {
        const earlier = p.before.slice(offset, p.before.length - tail.length);
        const crossesBoundary =
          key === "_"
            ? /(^|[^a-zA-Z0-9])_/.test(earlier)
            : earlier.includes(key) && !/\$[^$]+\$$/.test(p.before);
        if (crossesBoundary) {
          replace(p, p.from, p.to, key);
          return true;
        }
      }
      return false;
    }
    if (inline[1].length === 1 && prose[inline.index - 1] === inline[1])
      return false;
    const marker = inline[1],
      name =
        marker === "=="
          ? "backgroundColor"
          : marker === "~~"
            ? "strike"
            : marker === "`"
              ? "code"
              : marker.length === 2
                ? "strong"
                : "em";
    const mark = p.schema.marks[name].create(
      name === "backgroundColor" ? into({ color: "#ffd40080" }, w) : undefined,
    );
    const a = p.from - inline[0].length + 1;
    if (p.model.rangeHasMark(a, p.to, p.schema.marks.code)) return false;
    const tr = p.view.state.tr
      .delete(p.to - marker.length + 1, p.to)
      .delete(a, a + marker.length)
      .addMark(a, a + inline[2].length, mark)
      .removeStoredMark(mark);
    p.view.dispatch(tr);
    return true;
  }
  function protectedRange(p: Point, start: number, end: number) {
    return (
      p.model.rangeHasMark(start, end, p.schema.marks.link) ||
      p.model.rangeHasMark(start, end, p.schema.marks.code)
    );
  }
  function wiki(p: Point) {
    if (
      !catalog.configured() ||
      p.math ||
      p.from !== p.to ||
      !p.before.includes("[[")
    )
      return;
    if (
      p.schema.marks.link.isInSet(
        p.view.state.storedMarks || p.selection.$from.marks(),
      )
    )
      return;
    const m = wikiQuery(completionPrefix(p.selection.$from));
    if (!m) return;
    const paper = m[1].startsWith("@");
    if (!enabled(paper ? "papers" : "links")) return;
    // Only a matching closer proves that text to the right is part of
    // this target. Otherwise keep ordinary prose after a partial query.
    const closed =
      /^[^\[\]|\r\n\0\uFFFC]*((?:\|[^\[\]\r\n\0\uFFFC]*)?\]\])/.exec(p.after);
    const suffix = closed?.[0] ?? (p.after.startsWith("]") ? "]" : "");
    const start = p.from - m[0].length,
      end = p.to + suffix.length;
    // textBetween may descend into an inline atom containing brackets.
    if (
      protectedRange(p, start, end) ||
      (suffix && p.model.textBetween(p.to, end, "\n", "\uFFFC") !== suffix)
    )
      return;
    return {
      start,
      end,
      suffix,
      keep: closed?.[1] ?? "",
      paper,
      q: m[1].slice(paper ? 1 : 0),
    };
  }
  let signature = "";
  function choose(i: number) {
    const p = current(),
      link = p && wiki(p),
      value = choices[i]?.value;
    if (p && link && value && signature === JSON.stringify(link)) {
      // Keep existing delimiters and alias in the model, including their
      // native marks. A suggestion's alias only fills a missing one.
      const { start, end, keep } = link;
      const from = keep ? start + 2 : start;
      let text = keep ? value.slice(2, -2) : value;
      if (keep.startsWith("|")) text = text.split("|")[0];
      const tr = p.view.state.tr.insertText(text, from, end - keep.length);
      tr.setMeta("closeHistory$", true);
      textSelect(tr, p, from + text.length + keep.length);
      p.view.dispatch(tr.scrollIntoView());
    }
    close();
  }
  function draw() {
    menu.replaceChildren();
    choices.forEach(({ label, detail }, i) => {
      const option = doc.createElement("div");
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", String(index === i));
      option.textContent = label;
      option.title = detail;
      const small = doc.createElement("small");
      small.textContent = detail;
      option.append(small);
      option.onmousedown = (e) => {
        if (e.button === 0) {
          e.preventDefault();
          choose(i);
        }
      };
      menu.append(option);
    });
    if (!menu.isConnected) doc.body.append(menu);
    menu.children[index]?.scrollIntoView({ block: "nearest" });
  }
  async function complete() {
    const p = current(),
      link = p && wiki(p);
    if (!p || !link || !catalog.configured()) return close();
    const id = ++request;
    const entries = await catalog.entries();
    if (request !== id || composing) return;
    signature = JSON.stringify(link);
    choices = suggest(entries, link.q, link.paper);
    if (!catalog.configured()) return close();
    const r = p.view.coordsAtPos(p.from);
    const area = p.view.dom.closest(".editor-core")?.getBoundingClientRect();
    if (area && (r.bottom < area.top || r.top > area.bottom)) return close();
    index = 0;
    const above = r.bottom > w.innerHeight * 0.56;
    if (r.bottom < 0 || r.top > w.innerHeight) return close();
    Object.assign(menu.style, {
      left: Math.max(5, Math.min(r.left, w.innerWidth - 328)) + "px",
      top: above ? "auto" : r.bottom + 3 + "px",
      bottom: above ? w.innerHeight - r.top + 3 + "px" : "auto",
    });
    draw();
    if (!choices.length) {
      const empty = doc.createElement("div");
      empty.textContent = msg(
        link.paper ? "No matching papers" : "No matching notes",
      );
      menu.append(empty);
    }
  }
  function preview() {
    const p = current(),
      suite = latex();
    if (
      p?.math &&
      enabled("latex") &&
      enabled("preview") &&
      suite &&
      suite.options.mathPreviewEnabled !== false
    )
      p.math.wrappedJSObject.pmViewDesc.spec.renderMath();
  }
  function changed() {
    w.clearTimeout(timer);
    timer = w.setTimeout(() => {
      try {
        preview();
        void complete().catch((e) => log(String(e)));
      } catch (e) {
        log(String(e));
      }
    }, 0);
  }
  function key(p: Point, event: KeyboardEvent) {
    const k = event.key;
    if (k === "Escape" && (menu.isConnected || wiki(p))) {
      w.clearTimeout(timer);
      close();
      return true;
    }
    if (menu.isConnected && (!wiki(p) || signature !== JSON.stringify(wiki(p))))
      close();
    if (
      menu.isConnected &&
      ["ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"].includes(
        k,
      )
    )
      close();
    if (choices.length) {
      if (k === "ArrowDown" || k === "ArrowUp") {
        index =
          (index + (k === "ArrowDown" ? 1 : -1) + choices.length) %
          choices.length;
        draw();
        return true;
      }
      if ((k === "Enter" || k === "Tab") && !event.shiftKey) {
        choose(index);
        return true;
      }
    }
    if (!p.math || !enabled("latex")) return;
    const suite = latex();
    if (!suite) return;
    const { rules, options } = suite;
    if (k === "Tab" && !event.shiftKey) {
      const manual = expansion(rules, p.before, p.mode, true);
      if (manual) {
        replace(p, p.from - manual.length, p.to, manual.text, manual.stops);
        return true;
      }
      shift(p);
      while (pending.length) {
        const s = pending.shift()!;
        if (s.start < p.from) continue;
        p.view.dispatch(textSelect(p.view.state.tr, p, s.start, s.end));
        return true;
      }
    }
    const env = Array.from(p.before.matchAll(/\\begin\{(\w+)\}/g)).at(-1)?.[1];
    if (
      env &&
      p.after.includes("\\end{" + env + "}") &&
      enabled("matrix") &&
      options.matrixShortcutsEnabled !== false &&
      (options.matrixShortcutsEnvNames || "pmatrix,bmatrix,matrix,cases,align")
        .split(/,\s*/)
        .includes(env)
    ) {
      if ((k === "Tab" && !event.shiftKey) || k === "Enter") {
        replace(p, p.from, p.to, k === "Tab" ? " & " : " \\\\\n");
        return true;
      }
      if (k === "Tab" && event.shiftKey) {
        const end = "\\end{" + env + "}";
        p.view.dispatch(
          textSelect(
            p.view.state.tr,
            p,
            p.from + p.after.indexOf(end) + end.length,
          ),
        );
        return true;
      }
    }
    if (k === "Tab" && !event.shiftKey && options.taboutEnabled !== false) {
      const closing = /[}\])]/.exec(p.after);
      if (closing)
        p.view.dispatch(
          textSelect(p.view.state.tr, p, p.from + closing.index + 1),
        );
      else {
        const outer = p.outer,
          s = outer.state.selection,
          tr = outer.state.tr;
        if (p.mode === "M" && !tr.doc.resolve(s.to).nodeAfter)
          tr.insert(s.to, outer.state.schema.nodes.paragraph.create());
        tr.setSelection(s.constructor.near(tr.doc.resolve(s.to), 1));
        outer.dispatch(tr.scrollIntoView());
        outer.focus();
      }
      return true;
    }
  }
  // Zotero 10 retries the last pair on a non-word character, Enter or
  // an arrow, even when one of those two dollars was escaped.
  function escapedPair(p: Point) {
    if (p.math || !p.before.endsWith("$")) return false;
    const left = p.before.lastIndexOf("$", p.before.length - 2);
    if (left < 0 || left >= p.before.length - 2) return false;
    if (!escaped(p.before, left) && !escaped(p.before, p.before.length - 1))
      return false;
    const { $from, $to } = p.selection;
    // Zotero's input rule can consume a selection but cannot insert math
    // in every text block (for example, a heading).
    return $from.parent.canReplaceWith(
      $from.index(),
      $to.index(),
      p.schema.nodes.math_inline,
    );
  }
  function insert(p: Point, k: string) {
    // Keep the typed quote literal inside a task marker. Zotero can also
    // consume the marker star when the first prose star is typed, before
    // the add-on has a complete emphasis pair to format.
    if (
      !p.math &&
      ((k === '"' && p.before === "[") ||
        (k === "*" && /^\[\*\]\s[^*]*$/.test(p.before))) &&
      enabled("checkboxes") &&
      bulletStart(p)
    ) {
      replace(p, p.from, p.to, k);
      return true;
    }
    if (!p.math && k === ")" && markerLink(p)) return true;
    if (!shortcuts) return;
    if (!p.math) {
      const format = enabled("markdown") && " *_~=`".includes(k);
      const before = format
        ? completionPrefix(p.selection.$from, k === "=")
        : p.before;
      if (/\[\[[^\]]*$/.test(before)) return;
      if (format && markdown(p, k, before)) return true;
    }
    if (!enabled("latex") || (p.visual && !p.math)) return;
    // An opaque run inside literal code does not close its delimiters.
    const source = p.math ? "" : completionPrefix(p.selection.$from);
    if (!p.math && inInlineSource(source, true)) return;
    if (
      p.math &&
      k === p.after[0] &&
      ")]}".includes(k) &&
      enabled("brackets")
    ) {
      p.view.dispatch(textSelect(p.view.state.tr, p, p.from + 1));
      return true;
    }
    if (p.math && !enabled("brackets") && "([{".includes(k)) return;
    const suite = latex();
    if (!suite) return;
    const { rules, options, identity } = suite;
    if (
      p.math &&
      identity &&
      enabled("matrix") &&
      p.before.endsWith("iden") &&
      /^[1-9]$/.test(k)
    ) {
      replace(p, p.from - 4, p.to, identityMatrix(Number(k)));
      return true;
    }
    const m =
      (p.math &&
        k === "/" &&
        enabled("fraction") &&
        options.autofractionEnabled !== false &&
        fraction(
          p.before,
          options.autofractionBreakingChars,
          options.autofractionSymbol,
        )) ||
      expansion(rules, p.before + k, p.mode, false, p.visual);
    if (!m) return;
    if (!p.math) {
      // Snippets match unmasked text. Only consume existing plain offsets,
      // excluding the pending key, for both formula and text replacements.
      const start = source.length - (m.length - 1);
      if (
        p.from !== p.to ||
        start < 0 ||
        /[\0\uFFFC]/.test(source.slice(start))
      )
        return;
      if (m.text === "$$" || m.text === "$$\n\n$$")
        return formula(p, m.length - 1, m.text.includes("\n"));
      replace(p, p.from - m.length + 1, p.to, m.text, m.stops);
      return true;
    }
    replace(p, p.from - m.length + 1, p.to, m.text, m.stops);
    return true;
  }
  const slash = enabled("slash")
    ? slashMenu(doc, current, enabled, catalog.configured, changed, log)
    : undefined;
  function handle(event: Event) {
    const e = event as KeyboardEvent & InputEvent;
    if (
      composing ||
      e.isComposing ||
      e.keyCode === 229 ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      e.defaultPrevented ||
      !e.cancelable
    )
      return;
    try {
      const text =
        e.inputType === "insertText" && e.data?.length === 1 ? e.data : "";
      const move =
        e.type === "keydown" &&
        !e.shiftKey &&
        /^(Enter|Arrow(Up|Down|Left|Right))$/.test(e.key);
      // Inline code is eligible only for Zotero's escaped-dollar retry.
      const retry = shortcuts && (move || /\W/.test(text));
      const p = current(retry);
      if (!p) return slash?.close();
      const protect = retry && (!move || p.from === p.to) && escapedPair(p);
      if (protect && move) {
        // Let Gecko move the caret. Its default paragraph insertion, however,
        // replays the same Enter keymap, so split with a native transaction.
        if (e.key === "Enter") {
          if (enabled("callouts") && enterTitle(p.view)) {
            e.preventDefault();
            e.stopImmediatePropagation();
            return;
          }
          const { $from } = p.selection;
          const list =
            $from.depth > 1 && $from.node(-1).type === p.schema.nodes.listItem;
          p.view.dispatch(
            p.view.state.tr.split(p.from, list ? 2 : 1).scrollIntoView(),
          );
          e.preventDefault();
        }
        e.stopPropagation();
        return;
      }
      if (protect) {
        // insertText inherits the selection's marks, including inline code.
        replace(p, p.from, p.to, text);
      } else {
        if (p.inlineCode) return slash?.close();
        if (e.type === "beforeinput" && slash?.typing(p, e)) {
          close();
          return; // Let Gecko insert the literal query without running snippets.
        }
        const acted =
          e.type === "keydown"
            ? slash?.key(p, e) || key(p, e)
            : text && insert(p, text);
        if (!acted) return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      if (shortcuts && !p.inlineCode && e.key !== "Escape" && !choices.length)
        changed();
    } catch (err) {
      log("input: " + err);
    }
  }
  if (!shortcuts) {
    // Marker-only settings must not opt into other input behavior.
    doc.addEventListener("beforeinput", handle, true);
    return () => doc.removeEventListener("beforeinput", handle, true);
  }
  const reposition = (event: Event) => {
    slash?.reposition(event);
    if (menu.isConnected) void complete().catch(() => close());
  };
  w.addEventListener("resize", reposition);
  if (slash) w.addEventListener("blur", slash.close);
  const events: Record<string, EventListener> = {
    scroll: (e) => {
      if (e.target !== menu) reposition(e);
    },
    beforeinput: handle,
    keydown: handle,
    input: () => {
      if (!composing && !editorView()?.composing) slash?.update();
      changed();
    },
    selectionchange: () => slash?.reposition(),
    paste: () => slash?.close(),
    compositionstart: () => {
      composing = true;
      slash?.suspend();
      close();
    },
    compositionend: () => {
      composing = false;
      slash?.resume(editorView());
      changed();
    },
    focusout: () => {
      slash?.close();
      close();
    },
    pointerdown: (e) => {
      slash?.outside(e);
      if (!menu.contains(e.target as Node)) close();
    },
  };
  for (const [k, v] of Object.entries(events)) doc.addEventListener(k, v, true);
  return () => {
    w.removeEventListener("resize", reposition);
    if (slash) w.removeEventListener("blur", slash.close);
    slash?.close();
    close();
    w.clearTimeout(timer);
    for (const [k, v] of Object.entries(events))
      doc.removeEventListener(k, v, true);
  };
}

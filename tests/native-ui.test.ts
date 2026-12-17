import { createRequire } from "node:module";
import { afterEach, expect, test, vi } from "vitest";
import {
  filterCommands,
  inInlineSource,
  slashBoundary,
} from "../src/native/slash-commands";
import { wikiQuery } from "../src/native/input";
import { slashMenu } from "../src/native/slash";
import { bindStatus, type Status } from "../src/native/status";

const { createWindow } = createRequire(import.meta.url)("@mixmark-io/domino");
afterEach(() => vi.useRealTimers());

// Supply the few DOM methods and layout measurements missing from Domino.
// The editor's actual schema, history and geometry are exercised in Gecko.
function fixture() {
  const w = createWindow(
    '<div class="toolbar"><div class="start"></div><div class="end"><button>More</button></div></div><div class="editor-core"></div>',
  );
  const doc = w.document;
  const find = (s: string) => doc.querySelector(s);
  w.innerWidth = 320;
  w.innerHeight = 420;
  w.setTimeout = setTimeout;
  w.clearTimeout = clearTimeout;
  const media = { matches: false };
  w.matchMedia = () => media;
  let update!: (target?: Node) => void;
  w.MutationObserver = class {
    constructor(fn: Function) {
      update = (target) => fn(target ? [{ target }] : []);
    }
    observe() {}
    disconnect() {}
  };
  doc.hasFocus = () => true;
  const create = doc.createElement.bind(doc);
  doc.createElement = (tag: string) => {
    const el = create(tag);
    // Domino caches the children collection while the list is detached.
    if (tag === "section")
      Object.defineProperty(el, "children", { get: () => el.childNodes });
    el.dataset = {};
    el.offsetWidth = 260;
    el.getBoundingClientRect = () => ({ right: 316, bottom: 34 });
    return el;
  };
  const proto = w.Element.prototype;
  if (!proto.append) {
    proto.append = function (...nodes: any[]) {
      for (const node of nodes)
        this.appendChild(
          typeof node === "string"
            ? this.ownerDocument.createTextNode(node)
            : node,
        );
    };
    proto.prepend = function (el: any) {
      this.insertBefore(el, this.firstChild);
    };
    proto.replaceChildren = function () {
      while (this.lastChild) this.lastChild.remove();
    };
  }
  return { w, doc, find, media, rerender: (target?: Node) => update(target) };
}

test.each(["", "after ", "after\t", "中文　", "[[target]] "])(
  "allows a fresh slash after %j",
  (text) => {
    expect(slashBoundary(text, false)).toBe(true);
  },
);

test.each([
  "x",
  "/",
  "2026",
  "https:",
  "./path",
  "[[folder ",
  "[label](path ",
  "`code ",
  "$x ",
])("leaves an ordinary slash after %j alone", (text) => {
  expect(slashBoundary(text, false)).toBe(false);
});

test("a hard break starts a line, and English command prefixes ignore case", () => {
  expect(slashBoundary("before\uFFFC", true)).toBe(true);
  expect(slashBoundary("before\uFFFC", false)).toBe(false);
  const ids = (q: string) => filterCommands(q).map(([id]) => id);
  expect(ids("H2")).toEqual(["heading2"]);
  expect(ids("heading")).toEqual(["heading1", "heading2", "heading3"]);
  expect(ids("math")).toEqual(["math_inline", "math_display"]);
  expect(ids("list")).toEqual(["bulletList", "orderedList"]);
  expect(ids("paper")).toEqual(["papers"]);
  expect(ids("zzz")).toEqual([]);
});

function editor(math = false) {
  const { doc, find } = fixture();
  const type = { name: "paragraph", validContent: () => true };
  const content = { cut: () => ({ append: () => ({ size: 0 }) }) };
  const block = { type, attrs: {}, content, canReplaceWith: () => true };
  const point = {
    parent: block,
    marks: () => [],
    start: () => 1,
    depth: 1,
    index: () => 0,
    node: () => block,
  };
  let text = "",
    pos = 1;
  const tr = {
    setMeta: vi.fn(),
    insertText: vi.fn(),
    scrollIntoView: () => tr,
  };
  const state = {
    schema: {
      marks: { code: {}, link: { isInSet: () => false } },
      nodes: {
        paragraph: type,
        heading: { validContent: () => false },
        math_inline: {},
        math_display: {},
        bulletList: {},
        orderedList: {},
        listItem: {},
        blockquote: {},
      },
    },
    selection: {
      get from() {
        return pos;
      },
      $from: point,
    },
    tr,
    doc: { textBetween: () => text, rangeHasMark: () => false },
  };
  const area = find(".editor-core");
  area.getBoundingClientRect = () => ({ top: 40, bottom: 420 });
  const view = {
    state,
    dom: area,
    coordsAtPos: () => ({ left: 305, top: 360, bottom: 380 }),
    dispatch: vi.fn(),
  };
  const current = () => ({
    from: pos,
    to: pos,
    before: text,
    math: math ? {} : null,
    view,
  });
  const errors = vi.fn(),
    changed = vi.fn();
  const slash = slashMenu(
    doc,
    current,
    (key) => key !== "papers",
    () => true,
    changed,
    errors,
  );
  const insert = (ch: string) => {
    slash.typing(current(), {
      inputType: "insertText",
      data: ch,
    } as InputEvent);
    text += ch;
    pos += ch.length;
    state.doc = { ...state.doc };
    slash.update();
    expect(errors).not.toHaveBeenCalled();
  };
  const key = (key: string) => slash.key(current(), { key } as KeyboardEvent);
  return {
    find,
    slash,
    insert,
    key,
    view,
    changed,
    move: () => {
      pos--;
      slash.reposition();
    },
  };
}

test("the menu checks the schema and preferences, then hands off to link completion in one transaction", () => {
  const { insert, find, key, view, changed } = editor();
  insert("/");
  expect(find(".olv-slash").style.left).toBe("54px");
  expect(find(".olv-slash").style.bottom).toBe("64px");
  expect(find(".olv-slash").textContent).not.toMatch(/Heading|Paper|Paragraph/);
  expect(key("ArrowUp")).toBe(true);
  expect(find('[aria-selected="true"]').textContent).toContain("Vault link");
  insert("wiki");
  expect(key("Enter")).toBe(true);
  expect(view.state.tr.insertText).toHaveBeenCalledWith("[[", 1, 6);
  expect(view.dispatch).toHaveBeenCalledOnce();
  expect(changed).toHaveBeenCalledOnce();
  expect(find(".olv-slash")).toBeNull();
});

test("a stale selection, escape or unmatched Enter cannot consume text or reopen a query", () => {
  const { insert, key, slash, find, view } = editor();
  insert("/");
  insert("z");
  expect(find(".olv-slash").textContent).toContain("No matching commands");
  expect(key("Enter")).toBeUndefined();
  expect(view.dispatch).not.toHaveBeenCalled();
  for (const reason of ["move", "escape"]) {
    const e = editor();
    e.insert("/");
    if (reason === "move") e.move();
    else e.key("Escape");
    e.slash.update();
    expect(e.find(".olv-slash")).toBeNull();
    expect(e.key("Enter")).toBeUndefined();
    expect(e.view.dispatch).not.toHaveBeenCalled();
  }
  slash.update();
  expect(find(".olv-slash")).toBeNull();
});

test("a composition can filter a live session but cannot trigger on its own", () => {
  const { insert, find, slash, view } = editor();
  slash.update();
  expect(find(".olv-slash")).toBeNull();
  insert("/");
  slash.suspend();
  expect(find(".olv-slash")).toBeNull();
  insert("wiki");
  expect(find('[aria-selected="true"]').textContent).toContain("Vault link");
  expect(view.dispatch).not.toHaveBeenCalled();
});

test("toolbar status follows the native slots, preserves warnings, and only runs the selected action", () => {
  vi.useFakeTimers();
  const { doc, w, find, media, rerender } = fixture();
  let status: Status | undefined;
  const copy = vi.fn(),
    recheck = vi.fn();
  const toolbar = bindStatus(doc, () => status, recheck, copy);
  const btn = find(".end .olv-status");
  expect(btn.getAttribute("aria-label")).toContain("Choose a vault");
  status = {
    kind: "verified",
    text: "Verified · file.md",
    filename: "file.md",
  };
  toolbar.paint();
  btn.onmouseenter();
  vi.advanceTimersByTime(300);
  expect(find('[role="tooltip"]').textContent).toBe(
    "Obsidian · Verified · file.md",
  );
  btn.click();
  status = {
    kind: "paused",
    text: "Paused · Conflict",
    filename: "file.md",
    preview: "proposed",
  };
  toolbar.paint();
  expect(find('[role="dialog"]').textContent).toContain("file.md");
  expect(btn.getAttribute("aria-label")).toContain("Conflict");
  expect(recheck).not.toHaveBeenCalled();
  find('[role="dialog"] button').click();
  expect(copy).toHaveBeenCalledWith("proposed");
  find('[role="dialog"] button:last-child').click();
  expect(recheck).toHaveBeenCalledOnce();
  media.matches = true;
  w.dispatchEvent(new w.Event("resize"));
  expect(find(".start .olv-status")).toBe(btn);
  btn.remove();
  rerender();
  expect(doc.querySelectorAll(".olv-status")).toHaveLength(1);
  const esc = new w.Event("keydown", { bubbles: true, cancelable: true });
  Object.assign(esc, { key: "Escape" });
  doc.dispatchEvent(esc);
  expect(esc.defaultPrevented).toBe(true);
  expect(find(".olv-status-panel")).toBeNull();
  btn.onmouseenter();
  toolbar.clean();
  vi.advanceTimersByTime(300);
  expect(find(".olv-status,.olv-status-panel")).toBeNull();
  expect(find(".end button").textContent).toBe("More");
});

test.each([
  "Cost $25 ",
  "Total $1,234.50 today ",
  "$3.50, ",
  "Price $25\uFFFCMore ",
  "`previous\nNew ",
  "[[previous\uFFFCNew ",
])("literal prices and prior lines allow commands after %j", (prefix) => {
  expect(slashBoundary(prefix, false)).toBe(true);
});

test("a hard break ends unfinished markup even after a price", () => {
  expect(slashBoundary("Cost $25\uFFFC", true)).toBe(true);
  expect(slashBoundary("`unclosed\uFFFC", true)).toBe(true);
  expect(slashBoundary("$x\uFFFC", true)).toBe(true);
});

test.each([
  "Cost $25, ratio $x ",
  "价格 $25，公式（$\\frac{1}{2} + x ",
  "$2+3 ",
  "before\uFFFC`source ",
  "Cost $25 [[folder ",
])(
  "markup on the current line still suppresses commands after %j",
  (prefix) => {
    expect(slashBoundary(prefix, false)).toBe(false);
  },
);

test.each([
  "$2 + x ",
  "$2 - 3 ",
  "$2 * x ",
  "$2 ≤ x ",
  "$2 · x ",
  "$2 [x + y] ",
  "Price $25 then $ 2 + x ",
  "$2.5 × x ",
  "$1,000.00 ÷ y ",
  "$2 / y ",
  "$2 = x ",
  "$2 ^ 3 ",
  "$2 (x + y) ",
  "$2 \\times x ",
  "$2 \\leq y ",
  "$2 + x\\$ ",
  "Price $25, ratio $2 + x ",
  "Price $25, ratio $2 + x$ then $4 − y ",
  "$$2 + x ",
  "$$2 + x$ ",
  "Full price $25 and $$x + 2 ",
  "`$2 + x$ ",
])("unfinished math or code excludes slash and wiki after %j", (prefix) => {
  expectCompletions(prefix, false);
  expect(inInlineSource(prefix)).toBe(true);
});

test.each([
  "$2 + x$ ",
  "价格 $25，公式（$\\frac{1}{2} + x$） ",
  "$2 x$ ",
  "Price $25 then $ 2 + x $ ",
  "$2 x$。Next ",
  "$2 + x\\$ + z$ ",
  "$2 + x$ then $5 ",
  "A $25 price and a $2 + x$ formula ",
  "Prices $25 and $3.50 ",
  "$1,000.00 today ",
  "$2 ",
  "$2.50, ",
  "\\$2 + x ",
  "\\`plain ",
  "`$2 + x` ",
  "$$2 + x$$ ",
  "Price $25 then $$2 + x$$ ",
])(
  "prices, escapes and closed source allow slash and wiki after %j",
  (prefix) => {
    expectCompletions(prefix, true);
    expect(inInlineSource(prefix)).toBe(false);
  },
);

// Use both production trigger checks on exactly the same editor prefix.
function expectCompletions(prefix: string, allowed: boolean) {
  expect(
    [
      slashBoundary(prefix, false),
      !!wikiQuery(prefix + "[["),
      !!wikiQuery(prefix + "[[Evid"),
    ],
    prefix,
  ).toEqual([allowed, allowed, allowed]);
}

test.each([
  "2\\,x + y",
  "2! + x",
  "2!!=y",
  "2 x + y",
  "2 x^2",
  "2.5 \\! x",
  "1,234.50\\;y",
  "2 \\ x",
  "2\\times x",
  "2!\\cdot x",
  "2 ! [x + y]",
])("numeric math keeps both menus out until closure for %j", (body) => {
  for (const prefix of ["", "Cost $25 each, ", "总价 $1,250.00，"]) {
    expectCompletions(prefix + "$" + body + " ", false);
    expectCompletions(prefix + "$" + body + "$ ", true);
  }
});

test.each([
  "设",
  "Let",
  "若（",
  "Cost $25 each, 设",
  "Cost $25 then",
  "价格 $1,250.00 设",
  "$2 x$。设",
  "[[Evidence|Value $x]] 设",
  "`$x` Let",
])("a spaced dollar opens its own formula next to %j", (prefix) => {
  for (const body of ["x + y", "12 + y", "\\frac{1}{2} + x"]) {
    expectCompletions(prefix + "$ " + body + " ", false);
    expectCompletions(prefix + "$ " + body + " $ ", true);
  }
  expectCompletions(prefix + "$ x + y $ then $z ", false);
});

test.each([
  "Cost $25! ",
  "Cost $25! Today ",
  "$2!$ ",
  "Cost $25 \\$5 ",
  "Total $1,250.00 each ",
  "价格 $1,250.00，今天 ",
  "Cost $25. `$2! + x` ",
  "Cost $25 [[Evidence|$2!]] ",
  "$2 x$ then $25 each ",
  "$2 x$ + $3 y$ ",
  "$2 x$ (example) ",
  "Cost $25 each (today) ",
])("prices and completed spans allow both menus after %j", (prefix) => {
  expectCompletions(prefix, true);
});

test.each([
  "2 xy + z",
  "2 abc-d",
  "2.5 αβ ≤ γ",
  "1,250.50 x2y ÷ z",
  "2 x\u0302y! = z",
  "2 xyz \\cdot t",
  "2 xy^2",
  "2 xy / z",
  "2 x + y",
  "2! + x",
  "2\\,x + y",
])("adjacent formulas keep independent menu boundaries after %j", (body) => {
  for (const prefix of ["", "Cost $25 each then ", "价格 $25，设"]) {
    const first = prefix + "$" + body;
    const closed = first + "$ ";
    expectCompletions(first + " ", false);
    expectCompletions(closed, true);
    for (const second of ["then $a + b", "设$ xy + z ", "then $3 uv + w"]) {
      expectCompletions(closed + second.trimEnd() + " ", false);
      expectCompletions(closed + second + "$ ", true);
    }
  }
});

test.each([
  "Cost $25 each ",
  "Cost $25 each (today) ",
  "Cost $25 + $10 shipping ",
  "Cost $25 each + $10 shipping ",
  "Cost $25 [[Evidence|Value $x]] ",
  "Cost $25 each, then ",
  "Cost $25 each - ",
])("a price leaves the next formula independent after %j", (prefix) => {
  for (const formula of ["$a + b", "$ xy + z", "$2 xy + z"]) {
    const source = prefix + formula;
    expectCompletions(source + " ", false);
    expectCompletions(source + "$ ", true);
    expectCompletions(source + "$ then $x + y ", false);
  }
});

const pricePrefixes = ["", "Cost $25 ", "Cost $25 each ", "价格 $25， "];
const linkPrefixes = ["", "[[Evidence]] ", "[[Evidence|Proof]] "];

test.each(pricePrefixes)(
  "completed links allow another trigger after %j",
  (price) => {
    for (const link of linkPrefixes) expectCompletions(price + link, true);
    // Delimiters inside a completed label belong to the label.
    expectCompletions(price + "[[Evidence|Value $x]] ", true);
  },
);

test.each(pricePrefixes)(
  "only the current expression controls completion after %j",
  (price) => {
    for (const link of linkPrefixes)
      for (const [left, right] of [
        ["(", ")"],
        ["（", "）"],
        ["“", "”"],
        ["", ""],
      ])
        for (const expression of [
          "\\frac{1}{2} + x",
          "x + y",
          "2 + x",
          "2.5+x",
          "1,200.5x",
        ]) {
          const source = price + link + left + "$" + expression;
          expectCompletions(source + " ", false);
          expectCompletions(source + "$" + right + " ", true);
        }
  },
);

test.each(["$2 [x + y] ", "$2 (x + y) ", "$2 \\sqrt{x} "])(
  "single math groups still suppress completion after %j",
  (source) => {
    expectCompletions(source, false);
    expectCompletions(source.trimEnd() + "$ ", true);
  },
);

test.each(["math", "codeBlock", "link"])(
  "the menu stays out of native %s",
  (context) => {
    const { insert, find, view } = editor(context === "math");
    if (context === "codeBlock")
      view.state.selection.$from.parent.type.name = "codeBlock";
    if (context === "link") view.state.schema.marks.link.isInSet = () => true;
    insert("/");
    expect(find(".olv-slash")).toBeNull();
    expect(view.dispatch).not.toHaveBeenCalled();
  },
);

test.each(["remove", "replace"])(
  "narrow toolbar restores the leading slot when Return disappears (%s)",
  (action) => {
    const { doc, media, find, rerender } = fixture();
    media.matches = true;
    const toolbar = bindStatus(doc, () => undefined, vi.fn(), vi.fn());
    const start = find(".start"),
      returnButton = doc.createElement("button");
    const status = find(".start .olv-status");
    start.appendChild(returnButton);
    rerender(start);
    expect(find(".end .olv-status")).toBe(status);
    expect(Array.from(doc.querySelectorAll(".toolbar button"))).toEqual([
      returnButton,
      status,
      find(".end button:last-child"),
    ]);
    if (action === "replace") {
      find(".toolbar").replaceChild(start.cloneNode(false), start);
      rerender(find(".toolbar"));
    } else {
      returnButton.remove();
      rerender(start);
    }
    expect(find(".start .olv-status")).toBe(status);
    expect(doc.querySelectorAll(".olv-status")).toHaveLength(1);
    expect(doc.querySelector(".toolbar button")).toBe(status);
    toolbar.clean();
  },
);

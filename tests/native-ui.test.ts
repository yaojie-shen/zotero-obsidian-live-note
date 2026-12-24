import { createRequire } from "node:module";
import { afterEach, expect, test, vi } from "vitest";
import {
  completionPrefix,
  filterCommands,
  inInlineSource,
  slashBoundary,
} from "../src/native/slash-commands";
import { bindInput, wikiQuery } from "../src/native/input";
import * as locale from "../src/native/locale";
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

test("a hard break starts a line", () => {
  expect(slashBoundary("before\uFFFC", true)).toBe(true);
  expect(slashBoundary("before\uFFFC", false)).toBe(false);
});

test("English command prefixes and aliases ignore case", () => {
  const ids = (q: string) => filterCommands(q).map(([id]) => id);
  expect(ids("H2")).toEqual(["heading2"]);
  expect(ids("head")).toEqual(["heading1", "heading2", "heading3"]);
  expect(ids("math")).toEqual(["math_inline", "math_display"]);
  expect(ids("list")).toEqual(["bulletList", "orderedList"]);
  expect(ids("paper")).toEqual(["papers"]);
  expect(ids("zzz")).toEqual([]);
});

function editor(math = false, callouts = true) {
  const { doc, find } = fixture();
  const type = { name: "paragraph", spec: {}, validContent: () => true };
  const content = { cut: () => ({ append: () => ({ size: 0 }) }) };
  const block = {
    textBetween: (from: number, to: number) => text.slice(from, to),
    childCount: 1,
    child: () => ({ isText: true, marks: [], text, nodeSize: text.length }),
    type,
    attrs: {},
    content,
    canReplaceWith: () => true,
  };
  const root = {
    type: { name: "doc", schema: { nodes: { blockquote: {} } } },
    canReplaceWith: () => true,
  };
  const point = {
    before: () => 0,
    after: () => pos + 1,
    parent: block,
    get parentOffset() {
      return text.length;
    },
    sameParent: () => true,
    marks: () => [],
    start: () => 1,
    depth: 1,
    index: () => 0,
    node: () => root,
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
      marks: { code: { isInSet: () => false }, link: { isInSet: () => false } },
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
      get to() {
        return pos;
      },
      $to: point,
      $from: point,
    },
    tr,
    doc: { textBetween: () => text, rangeHasMark: () => false },
  };
  const area = find(".editor-core");
  area.getBoundingClientRect = () => ({ top: 40, bottom: 420 });
  const view = {
    state,
    editable: true,
    composing: false,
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
    (key) => key !== "papers" && (key !== "callouts" || callouts),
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
    doc,
    setText: (value: string) => {
      text = value;
      pos = text.length + 1;
      state.doc = { ...state.doc };
    },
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

test.each(["公式", "论文", "标题", "列表", "提示块", "警告", "wiki笔记"])(
  "typing %s after a slash leaves the text and Enter to the editor",
  (text) => {
    const { insert, key, find, view } = editor();
    insert("/");
    for (const ch of text) insert(ch);
    expect(find(".olv-slash")?.textContent).toBeUndefined();
    expect(key("Enter")).toBeUndefined();
    expect(view.dispatch).not.toHaveBeenCalled();
  },
);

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
  "Cost \\$25 ",
  "Total \\$1,234.50 today ",
  "\\$3.50, ",
  "Price $25\uFFFCMore ",
  "`previous\nNew ",
  "[[previous\uFFFCNew ",
])("literal prices and prior lines allow commands after %j", (prefix) => {
  expect(slashBoundary(prefix, false)).toBe(true);
});

test("a hard break ends unfinished markup even after a price", () => {
  expect(slashBoundary("Cost \\$25\uFFFC", true)).toBe(true);
  expect(slashBoundary("`unclosed\uFFFC", true)).toBe(true);
  expect(slashBoundary("$x\uFFFC", true)).toBe(true);
});

test.each([
  "Cost \\$25, ratio $x ",
  "价格 \\$25，公式（$\\frac{1}{2} + x ",
  "$2+3 ",
  "before\uFFFC`source ",
  "Cost \\$25 [[folder ",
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
  "Price \\$25 then $ 2 + x ",
  "$2.5 × x ",
  "$1,000.00 ÷ y ",
  "$2 / y ",
  "$2 = x ",
  "$2 ^ 3 ",
  "$2 (x + y) ",
  "$2 \\times x ",
  "$2 \\leq y ",
  "$2 + x\\$ ",
  "Price \\$25, ratio $2 + x ",
  "Cost \\$25 each$ x + y ",
  "Cost \\$25 each!$ x + y ",
  "Cost \\$25!$ x + y ",
  "价格\\$25 元$甲,乙 \\in S ",
  "Cost \\$25 each$甲,乙 \\in S ",
  "价格 \\$25 每件$甲 + 乙 ",
  "Price \\$25, ratio $2 + x$ then $4 − y ",
  "$$2 + x ",
  "$$2 + x$ ",
  "Full price \\$25 and $$x + 2 ",
  "`$2 + x$ ",
])("unfinished math or code excludes slash and wiki after %j", (prefix) => {
  expectCompletions(prefix, false);
  expect(inInlineSource(prefix)).toBe(true);
});

test.each([
  "$2 + x$ ",
  "价格 \\$25，公式（$\\frac{1}{2} + x$） ",
  "$2 x$ ",
  "Price \\$25 then $ 2 + x $ ",
  "$2 x$。Next ",
  "$2 + x\\$ + z$ ",
  "$2 + x$ then \\$5 ",
  "A \\$25 price and a $2 + x$ formula ",
  "Prices \\$25 and \\$3.50 ",
  "\\$1,000.00 today ",
  "\\$2 ",
  "\\$2.50, ",
  "\\$2 + x ",
  "\\`plain ",
  "`$2 + x` ",
  "$$2 + x$$ ",
  "Price \\$25 then $$2 + x$$ ",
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
  for (const prefix of ["", "Cost \\$25 each, ", "总价 \\$1,250.00，"]) {
    expectCompletions(prefix + "$" + body + " ", false);
    expectCompletions(prefix + "$" + body + "$ ", true);
  }
});

test.each([
  "设",
  "Let",
  "若（",
  "Cost \\$25 each, 设",
  "Cost \\$25 then",
  "价格 \\$1,250.00 设",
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
  "Cost \\$25! ",
  "Cost \\$25! Today ",
  "$2!$ ",
  "Cost \\$25 \\$5 ",
  "Total \\$1,250.00 each ",
  "价格 \\$1,250.00，今天 ",
  "Cost \\$25. `$2! + x` ",
  "Cost \\$25 [[Evidence|$2!]] ",
  "$2 x$ then \\$25 each ",
  "$2 x$ + $3 y$ ",
  "$2 x$ (example) ",
  "Cost \\$25 each (today) ",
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
  for (const prefix of ["", "Cost \\$25 each then ", "价格 \\$25，设"]) {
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
  "Cost \\$25 each ",
  "Cost \\$25 each (today) ",
  "Cost \\$25 + \\$10 shipping ",
  "Cost \\$25 each + \\$10 shipping ",
  "Cost \\$25 [[Evidence|Value $x]] ",
  "Cost \\$25 each, then ",
  "Cost \\$25 each - ",
])("a price leaves the next formula independent after %j", (prefix) => {
  for (const formula of ["$a + b", "$ xy + z", "$2 xy + z"]) {
    const source = prefix + formula;
    expectCompletions(source + " ", false);
    expectCompletions(source + "$ ", true);
    expectCompletions(source + "$ then $x + y ", false);
  }
});

const pricePrefixes = ["", "Cost \\$25 ", "Cost \\$25 each ", "价格 \\$25， "];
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

test.each([
  "Cost \\$25 each + tax. Let ",
  "Cost \\$25 pre-tax. Let ",
  "From \\$1,234.50 door-to-door! Next ",
  "Price \\$12 fees + delivery? Now ",
  "总计 \\$300 服务费 + 运费。设",
  "价格 \\$45 包装-配送！设",
  "费用 \\$10 保费 + 其他？设",
  "Cost \\$25 each + tax. ",
  "“Cost \\$25 each + tax.” ",
  "“Cost \\$25 each + tax.” Let ",
  "“Cost \\$25 pre-tax.” Let ",
  '"From \\$1,234.50 door-to-door!" Next ',
  "'Price \\$12 fees + delivery?' Now ",
  "‘Price \\$3.50 per-day.’ Then ",
  "（“总计 \\$300 服务费 + 运费。”）设",
  "「费用 \\$10 保费 + 其他?」 设",
  "「总计 \\$300 服务费 + 运费。」",
  "「总计 \\$300 服务费 + 运费。」 ",
  "此前：“价格 \\$25 每件 + 运费！”",
  "此前：“价格 \\$25 每件 + 运费！” ",
  "他说：「『总计 \\$300 服务费 + 运费？』」",
  "参考（‘费用 \\$1,200.50 保费 + 其他。’）",
  '报价 "总计 \\$300 服务费 + 运费。"',
  "'费用 \\$10 保费 + 其他？'",
  "他说'费用 \\$10 保费 + 其他？'",
  "「先看 $x$，总计 \\$300 服务费 + 运费。」",
  "此前 \\$9，参考「总计 \\$300 服务费 + 运费。」",
  "原价 \\$25 每件。「现价 \\$10 每件。总计 \\$300 服务费 + 运费。」",
  "原价 \\$25 每件。「$x + 」y$ 现价 \\$10 每件。总计 \\$300 服务费 + 运费。」",
  "原价 \\$25 每件。「[[Example|」]] 现价 \\$10 每件。总计 \\$300 服务费 + 运费。」",
  "‘Trader’s fee \\$25 per-item。’",
  "(“They said ‘From \\$12 per-item.’”) Then ",
])(
  "a complete price sentence is independent of later math after %j",
  (prefix) => {
    expectCompletions(prefix.trimEnd() + " ", true);
    expectCompletions(prefix + "\\$a + b ", true);
    expectCompletions(prefix + "$$a + b ", false);
    expectCompletions(prefix + "$$a + b$$ ", true);
    for (const expr of [
      "a + b",
      " x + y ",
      "2 xy + z",
      "\\frac{a}{b} + x",
      "x + \\$5",
    ]) {
      const open = prefix + "$" + expr;
      expectCompletions(open.trimEnd() + " ", false);
      expectCompletions(open + "$ ", true);
      expectCompletions(open + "$ and $a + b ", false);
      expectCompletions(open + "$ and $a + b$ ", true);
    }
  },
);

test.each([
  "2 xy + 3.14",
  "2 xy! + z",
  "2 abc-d",
  "2 xy + z\\. t",
  "2 xy + \\text{see. here}",
  "2 xy + [[x|a. b]]",
  "2 xy + `a. b`",
  "2 xy + z\\.” t",
  "2 xy + \\text{“a.” b}",
  "2 xy + [[x|“a.” b]]",
  "2 xy + `“a.” b`",
  "2 + “a.” b",
  "2 + x. Next",
  "x + y. Next",
])("punctuation leaves explicit or nested math intact in %j", (body) => {
  expectCompletions("$" + body + " ", false);
  expectCompletions("$" + body + "$ ", true);
  expectCompletions("$" + body + ".$ ", true);
});

test("quoted punctuation attached to the math closer stays in the formula", () => {
  for (const body of ["2 xy + z.”", '2 xy + z!"', "2 xy + z。」"]) {
    expectCompletions("$" + body + "$ ", true);
    expectCompletions("$" + body + "$ and $a + b ", false);
  }
});

test.each([
  "「前文」 $2 xy + z。」",
  "「原价 \\$25 每件。」现价 \\$10 每件。例 $2 xy + z。」",
  "「原价 \\$25 每件。」$x + 「y$ 现价 \\$10 每件。例 $2 xy + z。」",
  "「原价 \\$25 每件。」`「` 现价 \\$10 每件。例 $2 xy + z。」",
  "It's $2 xy + z。'",
  "$x + 「z$ then $2 xy + z。」",
  "$$x + 「z$$ then $2 xy + z。」",
  "前文 “$2 xy + z。」",
  "「例子 $2 xy + 「z。」",
  "这里是 $2 xy + 「z。」",
  "这里是 $2 xy + z！”",
  "\\「例子 $2 xy + z。」",
  "`「` 例子 $2 xy + z。」",
  "[[Example|「]] 例子 $2 xy + z。」",
  "「opaque\uFFFC例子 $2 xy + z。」",
])("quotation marks do not change the delimiters in %j", (math) => {
  expectCompletions(math + "$ ", true);
  expectCompletions(math + "$ $a + b ", false);
  expectCompletions(math + "$ then $a + b ", false);
});

test("a long sequence of quoted prices and formulas stays independent", () => {
  const prefix = "「总计 \\$300 服务费 + 运费。」$a + b$ ".repeat(1000);
  expectCompletions(prefix, true);
  expectCompletions(prefix + "$a + b ", false);
});

test.each(["2 x", "2 xy", "2.5 α", "1,250.50 x2", "2 x!", "2 + x"])(
  "a numeric formula before Han prose leaves later quotes independent (%s)",
  (body) => {
    for (const prose of ["的值", "是结果", "变量", "𠀀", " 的值"]) {
      const closed = "计算$" + body + "$" + prose;
      expectCompletions(closed + " ", true);
      expectCompletions(closed + " $a + b ", false);
      const price =
        closed +
        "。「原价 \\$25 每件。现价 \\$10 每件。总计 \\$300 服务费 + 运费。」";
      expectCompletions(price + " ", true);
      expectCompletions(price + "$a + b ", false);
      expectCompletions(price + "$a + b$ ", true);
      expectCompletions(price + "$a + b$ then $c + d ", false);
    }
  },
);

test.each([
  "「单价 \\$25/件。」设",
  "“Cost \\$25/ea.” Let ",
  "Cost \\$25/ea. Let ",
  "「单价 \\$1,200.50/件。」",
  '("Fee \\$2.50/mo!") Next ',
])("a complete unit price leaves both menus independent after %j", (price) => {
  expectCompletions(price.trimEnd() + " ", true);
  expectCompletions(price + "$a + b ", false);
  expectCompletions(price + "$a + b$ ", true);
  expectCompletions(price + "$a + b$ then $c + d ", false);
});

test.each([
  "2/y",
  "2 / y",
  "2/y + z",
  "2/y\\. t",
  "2/\\text{a. b}",
  "2/(x。y)",
])("division remains math in %j", (expr) => {
  expectCompletions("$" + expr + " ", false);
  expectCompletions("$" + expr + "$ ", true);
  expectCompletions("$" + expr + "。」$ ", true);
});

test.each(["math_inline", "code", "link", "hardBreak"])(
  "a native %s bounds source without exposing its contents",
  (kind) => {
    function masked(left: string) {
      const marked = kind === "code" || kind === "link";
      const nodes = [
        { isText: true, text: left, nodeSize: left.length, marks: [] },
        {
          isText: marked,
          text: "」$x",
          marks: [{ type: { name: kind } }],
          type: { name: kind },
          nodeSize: marked ? 3 : kind === "hardBreak" ? 1 : 5,
        },
      ];
      const parentOffset = left.length + nodes[1].nodeSize;
      const source = completionPrefix({
        parentOffset,
        parent: { childCount: 2, child: (i: number) => nodes[i] },
      });
      expect(source).toHaveLength(parentOffset);
      return source;
    }
    expectCompletions(masked("unfinished $x") + " plain ", true);
    const prefix = masked("「先看 ") + "，总计 \\$300 服务费 + 运费。」";
    expectCompletions(prefix + "$a + b ", false);
    expectCompletions(prefix + "$a + b$ ", true);
    expectCompletions(masked("先看 ") + " 例 $2 xy + z。」$ ", true);
  },
);

const numericExpressions = [
  "2 x",
  "2 xy",
  "2.5 α",
  "1,250.50 x2",
  "2 x\u0302",
  "2 x!",
  "2!",
  "2 + x",
];

test.each(numericExpressions)(
  "a closed numeric expression %j takes precedence over later Han prose",
  (body) => {
    const first = "已知$" + body + "$";
    const price =
      first +
      "的值，x=3 时的报价为「原价 \\$25 每件。现价 \\$10 每件。总计 \\$300 服务费 + 运费。」";
    expectCompletions(price + " ", true);
    expectCompletions(price + "$a + b ", false);
    expectCompletions(price + "$a + b$ ", true);
    expectCompletions(price + "$a + b$ then $c + d ", false);
  },
);

test.each(numericExpressions)(
  "a spaced product after %j has its own opener and closer",
  (body) => {
    const first = "已知$" + body + "$";
    for (const next of [" x y + z ", " x ", " x y z ", " 甲,乙 \\in S "]) {
      const open = first + "求$" + next;
      expectCompletions(open, false);
      expectCompletions(open + "$ ", true);
      expectCompletions(open + "$ then $c + d ", false);
    }
  },
);

test("matching delimiters close a product before a Han list", () => {
  const list = "甲,乙 \\in S ";
  for (const prefix of ["$2 x$", "已知 $2 x$", "已知$2 xy$"])
    expectCompletions(prefix + list, true);
  for (const price of ["价格 \\$25 USD", "价格\\$25 每件", "Cost \\$25 each"])
    expectCompletions(price + "$" + list, false);
});

test.each([
  "甲,乙 \\in S",
  "甲，乙、丙 ≤ 丁",
  "甲 ; 乙 (x + y)",
  "甲,乙 \\! + γ",
  "甲,乙 \\in \\text{a。b!} + \\frac{1}{2}",
  "甲,乙 \\in \\{x,y\\}",
  "甲,乙 \\in \\text{a。b!}",
  "甲,乙 \\in (x! + y)",
  "甲,乙 \\in S + \\$5",
])("a price leaves the Han expression %j independent", (body) => {
  const open = "价格 \\$25 每件$" + body;
  const closed = open + "$";
  const price =
    closed +
    "。「原价 \\$25 每件。现价 \\$10 每件。总计 \\$300 服务费 + 运费。」";
  expectCompletions(open + " ", false);
  expectCompletions(closed + " ", true);
  expectCompletions(price + " ", true);
  expectCompletions(price + "$a + b ", false);
  expectCompletions(price + "$a + b$ ", true);
  expectCompletions(price + "$a + b$ then $c + d ", false);
});

test.each(["甲", "甲,乙", "甲，乙、丙"])(
  "a single closing dollar after %j is independent of an earlier price",
  (body) => {
    const prefix = "价格 \\$25 每件$" + body + "$";
    expectCompletions(prefix + " ", true);
    expectCompletions(prefix + " then $a + b ", false);
    expectCompletions(prefix + " then $a + b$ ", true);
  },
);

test.each([
  "原价 \\$25 每件。现价 \\$10 每件。",
  "原价 \\$25 每件\\$10 每件。",
  "计算\\$2 x\\$的值。",
  "计算`$2 x$`的值。",
  "计算[[Example|$2 x$]]的值。",
  "计算\uFFFC的值。",
  "计算$2 x$与$3 y$的值。",
  "计算$2 x$的值，另有\\$25 每件。",
  "计算$2 x$的值，另有\\$1,234.50 每件。",
  "计算$2 x$的值$ a + b$。",
  "计算$2 x$的值$ (a + b)$。",
  "计算$2 x$的值$ 2 xy + z$。",
  "计算$2 x$的值，甲 + 乙。$ \\alpha$。",
  "计算$2 x$的值$ 甲,乙 \\in S$。",
  "计算$2 x$的值，甲 + 乙。",
  "计算$2 x$的值，甲 \\$5。",
  "计算$2 x$的值 (today) ",
  "计算$2 x$的值，另有$甲 + 乙$。",
  "计算$2 x$的值。$ 甲,乙 \\in S $。",
  "计算$2 x$的值与$$甲,乙 \\in S$$。",
  "计算$2 x$的值与`甲,乙 \\in S$`。",
  "计算$2 x$的值与[[Example|甲,乙 \\in S$]]。",
])(
  "price and protected prefixes stay independent before Han prose in %j",
  (prefix) => {
    expectCompletions(prefix + " ", true);
    expectCompletions(prefix + "$a + b ", false);
    expectCompletions(prefix + "$a + b$ ", true);
  },
);

test("a viewport shrink and flip reveal the keyboard row without cancelling list scrolling", () => {
  const { find, view, insert, key, slash } = editor();
  insert("/");
  const list = find(".olv-slash section");
  list.clientHeight = 230;
  const row = list.lastChild;
  row.offsetTop = 300;
  row.offsetHeight = 28;
  key("ArrowUp");
  expect(list.scrollTop).toBe(98);
  list.scrollTop = 0;
  slash.reposition({ target: list } as Event);
  expect(list.scrollTop).toBe(0);
  view.dom.getBoundingClientRect = () => ({ top: 40, bottom: 250 });
  view.coordsAtPos = () => ({ left: 20, top: 80, bottom: 100 });
  list.clientHeight = 112;
  slash.reposition();
  expect(list.scrollTop).toBe(216);
  expect(find(".olv-slash").style.bottom).toBe("auto");
});

test.each(["button", "panel", "inactive"])(
  "toolbar relocation and removal retain local focus (%s)",
  (mode) => {
    const { doc, w, find, media } = fixture();
    const binding = bindStatus(doc, () => undefined, vi.fn(), vi.fn());
    const b = find(".olv-status"),
      more = find(".end button:last-child");
    let active = b;
    Object.defineProperty(doc, "activeElement", { get: () => active });
    for (const el of [b, more])
      Object.defineProperty(el, "focus", {
        value: () => {
          active = el;
        },
      });
    const start = find(".start"),
      prepend = start.prepend.bind(start);
    start.prepend = (el: any) => {
      active = doc.body;
      prepend(el);
    };
    media.matches = true;
    w.dispatchEvent(new w.Event("resize"));
    expect(active).toBe(b);
    if (mode === "panel") {
      b.click();
      active = find(".olv-status-panel");
    }
    doc.hasFocus = () => mode !== "inactive";
    binding.clean();
    expect(active === more).toBe(mode !== "inactive");
    expect(find(".olv-status")).toBeNull();
  },
);

test.each(["code", "link", "atom"])(
  "a protected %s occupies its own model offsets and cannot reverse later formulas",
  async (kind) => {
    vi.useFakeTimers();
    for (const label of ["$HOME", "[[x", "`$x", "💡$"]) {
      for (const [prefix, allowed] of [
        [" Let ", true],
        [" Let $a + b ", false],
        [" Let $a + b$ ", true],
        [" Let $a + b$ then $x + y ", false],
      ] as const) {
        const e = liveInput();
        const { selection } = e.view.state;
        const start = label.length + prefix.length + 1;
        const runs = [label, ...prefix.split(/(\+)/)].map((text, i) => ({
          text,
          nodeSize: text.length,
          isText: i !== 0 || kind !== "atom",
          marks:
            i === 0
              ? [{ type: { name: kind } }]
              : text === "+"
                ? [{ type: { name: "strong" } }]
                : [],
        }));
        Object.assign(selection.$from.parent, {
          childCount: runs.length,
          child: (i: number) => runs[i],
        });
        const before = label + prefix;
        e.setText(before);
        e.emit("beforeinput", { inputType: "insertText", data: "/" });
        e.setText(before + "/");
        e.view.state.doc.textBetween = () => "/";
        e.emit("input");
        expect(!!e.menu()).toBe(allowed);
        e.emit("focusout");
        const query = "[[Evid";
        runs.at(-1)!.text += query;
        runs.at(-1)!.nodeSize += query.length;
        e.setText(before + query);
        const marked = vi.fn(() => false);
        e.view.state.doc.rangeHasMark = marked;
        e.emit("input");
        await vi.runAllTimersAsync();
        expect(e.catalog.entries).toHaveBeenCalledTimes(allowed ? 1 : 0);
        if (allowed)
          expect(marked).toHaveBeenCalledWith(
            start,
            start + query.length,
            e.view.state.schema.marks.link,
          );
        e.unbind();
      }
    }
  },
);

function liveInput(latex: Parameters<typeof bindInput>[3] = () => undefined) {
  const e = editor();
  const { doc, view, find } = e;
  const w = doc.defaultView;
  w.wrappedJSObject = { _currentEditorInstance: { _editorCore: { view } } };
  Object.defineProperty(doc, "activeElement", { value: view.dom });
  const selection = { focusNode: view.dom, focusOffset: 2 };
  doc.getSelection = () => selection;
  const frames: Function[] = [];
  w.requestAnimationFrame = (fn: Function) => frames.push(fn);
  const log = vi.fn();
  const catalog = {
    configured: () => true,
    entries: vi.fn(async (): Promise<unknown[]> => []),
  };
  const unbind = bindInput(doc, catalog as any, () => true, latex, log);
  function emit(type: string, properties = {}) {
    const event = new w.Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, properties);
    view.dom.dispatchEvent(event);
    expect(log).not.toHaveBeenCalled();
    return event.defaultPrevented;
  }
  return {
    ...e,
    selection,
    emit,
    catalog,
    unbind,
    frame: () => frames.splice(0).forEach((fn) => fn()),
    menu: () => find(".olv-slash"),
  };
}

test("the first Unicode letter after a slash bypasses automatic snippets", () => {
  const trigger = "公";
  const e = liveInput(() => ({
    rules: [{ trigger, replacement: "expanded", options: "tA", priority: 0 }],
    options: {},
    identity: false,
  }));
  const { doc, selection, tr } = e.view.state;
  doc.textBetween = (from = 1, to = 1) =>
    selection.$from.parent.textBetween(from - 1, to - 1);
  Object.assign(selection, { constructor: { create: () => ({}) } });
  tr.insertText.mockReturnValue(tr);
  Object.assign(tr, { setSelection: () => tr });
  const type = (data: string) =>
    e.emit("beforeinput", { inputType: "insertText", data });
  expect(type("/")).toBe(false);
  e.setText("/");
  e.emit("input");
  expect(e.menu()).toBeTruthy();
  expect(type(trigger)).toBe(false);
  e.setText("/" + trigger);
  e.emit("input");
  expect(e.menu()).toBeNull();
  expect(e.view.dispatch).not.toHaveBeenCalled();
  expect(type(trigger)).toBe(true);
  expect(tr.insertText).toHaveBeenCalledWith("expanded", 3, 3);
  e.unbind();
});

test.each([
  ["frame", "wiki"],
  ["input", "wiki"],
  ["focusout", "wiki"],
  ["movement", "wiki"],
  ["unbind", "wiki"],
  ["frame", "笔记"],
  ["input", "笔记"],
])(
  "a delayed composition commit respects %s with %s",
  async (outcome, query) => {
    const e = liveInput();
    e.emit("beforeinput", { inputType: "insertText", data: "/" });
    e.setText("/");
    e.emit("input");
    expect(e.menu()).toBeTruthy();
    e.view.composing = true;
    e.emit("compositionstart");
    expect(e.emit("keydown", { key: "Enter", isComposing: true })).toBe(false);
    e.setText("/" + query);
    e.emit("compositionend");
    await Promise.resolve();
    expect(e.menu()).toBeNull();
    if (outcome === "focusout") e.emit("focusout");
    if (outcome === "movement") e.selection.focusOffset--;
    if (outcome === "unbind") e.unbind();
    e.view.composing = false;
    if (outcome === "input") e.emit("input");
    e.frame();
    if (query === "wiki" && (outcome === "frame" || outcome === "input"))
      expect(e.menu()?.textContent).toContain("Vault link");
    else {
      expect(e.menu()?.textContent).toBeUndefined();
      expect(e.emit("keydown", { key: "Enter" })).toBe(false);
    }
    expect(e.view.dispatch).not.toHaveBeenCalled();
    e.unbind();
  },
);

test.each([
  ["ence]] then [[Hill]]", "Ridge|Peak", 9],
  ["ence|Old name]] tail", "Ridge", 9],
  ["|Old name]]", "Ridge", 5],
  ["]] tail", "Ridge|Peak", 5],
  ["] tail", "[[Ridge|Peak]]", 6],
  [" tail", "[[Ridge|Peak]]", 5],
  [" [[Hill]]", "[[Ridge|Peak]]", 5],
  ["\uFFFC]]", "[[Ridge|Peak]]", 5],
] as const)(
  "wiki completion respects the suffix %j",
  async (after, value, end) => {
    vi.useFakeTimers();
    const e = liveInput();
    e.setText("[[Pe");
    const { doc, tr, selection } = e.view.state;
    selection.$from.parent.textBetween = (a, b) => ("[[Pe" + after).slice(a, b);
    doc.textBetween = (a = 5, b = 5) => after.slice(a - 5, b - 5);
    e.catalog.entries.mockResolvedValue([
      { name: "Ridge", aliases: ["Peak"], rel: "Ridge", search: "ridge peak" },
    ]);
    e.doc.defaultView.Element.prototype.scrollIntoView = vi.fn();
    tr.insertText.mockReturnValue(tr);
    const create = vi.fn();
    Object.assign(selection, { constructor: { create } });
    Object.assign(tr, { doc, setSelection: vi.fn() });
    e.emit("input");
    await vi.runAllTimersAsync();
    expect(e.emit("keydown", { key: "Tab" })).toBe(true);
    expect(tr.insertText).toHaveBeenCalledWith(
      value,
      value.startsWith("[[") ? 1 : 3,
      end,
    );
    expect(tr.setMeta).toHaveBeenCalledWith("closeHistory$", true);
    const result = after.includes("Old name")
      ? "[[Ridge|Old name]]"
      : "[[Ridge|Peak]]";
    expect(create).toHaveBeenCalledWith(
      doc,
      result.length + 1,
      result.length + 1,
    );
    expect(e.view.dispatch).toHaveBeenCalledTimes(1);
    e.unbind();
  },
);

test.each(["code", "link"] as const)(
  "a wiki replacement cannot consume closing brackets marked as %s",
  async (kind) => {
    vi.useFakeTimers();
    const e = liveInput();
    e.setText("[[Evid");
    const { doc, schema, selection } = e.view.state;
    selection.$from.parent.textBetween = (a, b) => "[[Evid]]".slice(a, b);
    doc.textBetween = () => "]]";
    doc.rangeHasMark = vi.fn(
      (...args: any[]) => args[2] === schema.marks[kind] && args[1] === 9,
    );
    e.emit("input");
    await vi.runAllTimersAsync();
    expect(e.catalog.entries).not.toHaveBeenCalled();
    expect(e.emit("keydown", { key: "Enter" })).toBe(false);
    e.unbind();
  },
);

test.each([
  "$2 ",
  "$2.50, ",
  "Cost $25 ",
  "总计 $300 服务费 + 运费。",
  "Cost $25/ea. Let ",
  "Cost $25 each + tax. Let ",
  "价格$25 每件",
  "Cost $25 [[Evidence|Value \\$5]] ",
])(
  "unescaped amounts open source exactly like other dollars in %j",
  (prefix) => {
    expectCompletions(prefix + " ", false);
    expectCompletions(prefix + "$ ", true);
  },
);
test.each([0, 1, 2, 3, 4])(
  "backslash parity across %i backslashes",
  (count) => {
    const prefix = "\\".repeat(count) + "$x";
    expectCompletions(prefix + " ", count % 2 === 1);
    expectCompletions(prefix + "$ ", count % 2 === 0);
  },
);
test("adjacent inline spans close and reopen", () => {
  expectCompletions("$a$$b ", false);
  expectCompletions("$a$$b$ ", true);
});

test("literal task quote and star survive native input rules without affecting prose", () => {
  vi.useFakeTimers();
  const e = liveInput();
  const { selection, tr } = e.view.state;
  Object.assign(selection.$from, {
    depth: 3,
    node: (depth: number) => ({
      type: { name: depth === -1 ? "listItem" : "bulletList" },
    }),
  });
  Object.assign(selection, { constructor: { create: () => ({}) } });
  tr.insertText.mockReturnValue(tr);
  Object.assign(tr, { setSelection: () => tr });
  const quote = () =>
    e.emit("beforeinput", { inputType: "insertText", data: '"' });
  e.setText("[");
  expect(quote()).toBe(true);
  expect(tr.insertText).toHaveBeenCalledWith('"', 2, 2);
  e.setText("[*] Read ");
  expect(e.emit("beforeinput", { inputType: "insertText", data: "*" })).toBe(
    true,
  );
  expect(tr.insertText).toHaveBeenCalledWith("*", 10, 10);
  e.setText("Prose [");
  expect(quote()).toBe(false);
  e.unbind();
});

test("one Callout beside Quote, keyboard submenu, cancel and independent preference", () => {
  const { insert, key, find, view } = editor();
  insert("/");
  const command = (find: any) =>
    Array.from<any>(find(".olv-slash section").children).find(
      (row) => row.dataset?.command === "callout",
    );
  const row = command(find);
  expect(row.previousSibling.dataset.command).toBe("blockquote");
  expect(row.nextSibling.dataset.command).not.toBe("callout");
  expect(row.textContent).toContain("Callout");
  expect(row.firstChild.getAttribute("data-olv-color")).toBe("blue");
  for (let r = row.previousSibling; r; r = r.previousSibling) key("ArrowDown");
  expect(key("ArrowRight")).toBe(true);
  expect(find(".olv-slash section").children.length).toBe(13);
  expect(find('[aria-selected="true"]').textContent).toBe("Note");
  key("ArrowDown");
  expect(find('[aria-selected="true"]').textContent).toBe("Abstract");
  expect(key("ArrowLeft")).toBe(true);
  expect(find('[aria-selected="true"]').dataset.command).toBe("callout");
  expect(key("Escape")).toBe(true);
  expect(view.dispatch).not.toHaveBeenCalled();
  const off = editor(false, false);
  off.insert("/");
  expect(command(off.find)).toBeUndefined();
  off.insert("tip");
  expect(command(off.find)).toBeUndefined();
});

test("English callout names and aliases route to the requested marker", () => {
  for (const name of "note abstract info todo tip success question warning failure danger bug example summary tldr hint important check done help faq caution attention fail missing error cite".split(
    " ",
  )) {
    expect(filterCommands(name.toUpperCase())[0][4]).toBe(name);
  }
  expect(filterCommands("quote").map((row) => row[0])).toEqual([
    "blockquote",
    "callout",
  ]);
  expect(filterCommands("callout").map((row) => row[0])).toEqual(["callout"]);
});

test("localized menu labels do not become command aliases", () => {
  const msg = vi
    .spyOn(locale, "msg")
    .mockImplementation((label) => (label === "Warning" ? "警告" : label));
  try {
    expect(filterCommands("warn")[0][1]).toBe("警告");
    for (const q of ["公式", "论文", "笔记", "标注块", "提示", "警告", "概要"])
      expect(filterCommands(q)).toEqual([]);
  } finally {
    msg.mockRestore();
  }
});

test("a plain quote choice identifies a marker that would hide literal text", async () => {
  const { wouldBeCallout } = await import("../src/native/callout");
  const paragraph = (text: string) => ({
    type: { name: "paragraph" },
    firstChild: { isText: true, marks: [], text },
    childCount: 1,
    child: () => ({ type: { name: "text" }, nodeSize: text.length }),
    textBetween: () => text,
  });
  expect(wouldBeCallout(paragraph("[!tip] Literal"))).toBe(true);
  expect(wouldBeCallout(paragraph("[!tip]- Folded"))).toBe(true);
  expect(wouldBeCallout(paragraph("ordinary"))).toBe(false);
  expect(wouldBeCallout(paragraph("[!tip]Literal"))).toBe(false);
});

test.each(["Plain ", "[b]word ", "[z] Text ", "[b] "])(
  "ordinary non-bullet links remain native after %j",
  (prefix) => {
    const e = liveInput();
    e.setText(prefix + "[paper](https://example.org");
    expect(e.emit("beforeinput", { inputType: "insertText", data: ")" })).toBe(
      false,
    );
    expect(e.view.dispatch).not.toHaveBeenCalled();
    e.unbind();
  },
);

test("protect ambiguous link tails, retain balanced target delimiters and select the rightmost label", async () => {
  const { trailingLink } = await import("../src/native/slash-commands");
  for (const url of [
    "https://a.example/x_(one)",
    "https://a.example/x_(a(b)c)",
    "https://b.example/?v=[a]",
  ]) {
    const suffix = "[paper](" + url;
    expect(trailingLink("[old](a)" + suffix)).toEqual({
      label: "paper",
      href: url,
      length: suffix.length,
    });
  }
  for (const source of [
    "[a](x(b",
    "[a](x)tail",
    "[a](x[",
    "[a](x[inner](y",
    "\\[a](url",
    "![a](img",
    "[a](url)[b](",
    "[a](url\nnext",
    "[a\0](url",
    "[a](url\uFFFCtail",
    "[[a](url",
    "[a](url\\",
  ]) {
    expect(trailingLink(source)).toBeUndefined();
  }
});

test.each([0, 1, 2, 3, 4])(
  "wiki completion honors %i backslashes before the opener",
  (count) => {
    const prefix = "Read " + "\\".repeat(count);
    expect(wikiQuery(prefix + "[[Pe")?.[1]).toBe(count % 2 ? undefined : "Pe");
  },
);

test("a resumed label needs an unescaped closing bracket", async () => {
  const { trailingLink } = await import("../src/native/slash-commands");
  for (const count of [1, 2, 3, 4]) {
    const label = "paper" + "\\".repeat(count);
    const suffix = "[" + label + "](https://b.example";
    const link = trailingLink("[old](https://a.example)" + suffix);
    if (count % 2) expect(link).toBeUndefined();
    else
      expect(link).toEqual({
        label,
        href: "https://b.example",
        length: suffix.length,
      });
  }
});

test("opaque runs bound formatting but retain destination depth until a close or hard break", async () => {
  const { markdownTail } = await import("../src/native/slash-commands");
  const url = "[old](https://a.example/";
  expect(markdownTail(url + "\0/==tag/x=")).toBe("");
  expect(markdownTail(url + "(\0\0)/==tag/x=")).toBe("");
  expect(markdownTail(url + "\0\\)/==tag/x=")).toBe("");
  expect(markdownTail(url + "\0) ==tag=")).toBe(" ==tag=");
  expect(markdownTail(url + "\0\uFFFC==tag=")).toBe("==tag=");
  expect(markdownTail("==Read \0 now=")).toBe(" now=");
});

const markedWiki = "[[Evidence|\0\0\0\0\0 $5]] ";
const markedURL = "[o\0d](https://a.example/($filter/\0/x)) ";

test.each([
  "[[Evidence|Value $5]] ",
  markedWiki,
  "[[Evi\0ence|Val\0e $5]] ",
  "[[\0|$5 \0 $6 $7]] ",
  "[[Evidence|$5 \0]] ",
  "[[Evidence|\0 $5]](https://a.example/$filter/\0) ",
  markedWiki + markedURL,
  markedURL + markedWiki,
  "\\$ " + markedWiki + "$done$ ",
  "[old](https://a.example/$filter) \0 ",
  "[old](https://a.example/($filter(a(b)c))) ",
  "[old](https://a.example/$filter/\0/x) ",
  "[old](https://a.example/\\)/$filter) ",
  "[old](https://a.example/\\$filter) ",
  "[old](https://a.example/$filter$) ",
  "[[old]](https://a.example/$filter) ",
])(
  "a completed wikilink or destination cannot open or close later math in %j",
  async (prefix) => {
    const { markdownTail, trailingLink } =
      await import("../src/native/slash-commands");
    expect.soft(trailingLink(prefix + "$[A](t")).toBeUndefined();
    expect(markdownTail(prefix + "$a_i+b")).toBe("");
    expect(trailingLink("$x " + prefix + "[A](t")).toBeUndefined();
    expect(markdownTail("$x " + prefix + "a_i+b")).toBe("");
    for (const prose of ["", "\\$", "$done$ ", "$$done$$ "]) {
      expect(trailingLink(prefix + prose + "[A](t")).toEqual({
        label: "A",
        href: "t",
        length: 5,
      });
      expect(markdownTail(prefix + prose + "_ok")).toMatch(/_ok$/);
    }
    expectCompletions(prefix, true);
    expectCompletions(prefix + "$x ", false);
  },
);

test("wikilinks bound formatting even when they enclose a native run", async () => {
  const { markdownTail, trailingLink } =
    await import("../src/native/slash-commands");
  for (const prefix of [
    "_left " + markedWiki,
    "[[Evidence|\0 _inside]] ",
    "[[Evidence|_inside]] ",
    "_left " + markedURL,
    "_left \uFFFC ",
  ]) {
    expect(markdownTail(prefix + "outside")).toBe(" outside");
  }
  expect(markdownTail(markedWiki + "\\\\$a_i+b")).toBe("");
  expect(markdownTail("`$literal` " + markedWiki + "$a_i+b")).toBe("");
  expect(markdownTail(markedWiki + "$x\uFFFC_ok")).toBe("_ok");
  expect(trailingLink(markedWiki + "[A\0](t")).toBeUndefined();
  expect(trailingLink(markedWiki + "[A](t\0x")).toBeUndefined();
});

test.each(["[old]", "[[Evidence|\0 $5]]"])(
  "an unfinished destination spans opaque runs and nested parentheses after %j",
  async (label) => {
    const { markdownTail, trailingLink } =
      await import("../src/native/slash-commands");
    const open = label + "(https://a.example/($filter/\0/x) ";
    expect(trailingLink(open + "[A](t")).toBeUndefined();
    expect(markdownTail(open + "a_i+b")).toBe("");
    expectCompletions(open, false);
    for (const boundary of [") ", "\uFFFC "]) {
      expectCompletions(open + boundary, true);
      expect(markdownTail(open + boundary + "_ok")).toBe(" _ok");
    }
  },
);

test.each(["image", "citation", "math_inline"])(
  "an inline %s keeps a raw destination on the same line",
  async (name) => {
    const { markdownTail } = await import("../src/native/slash-commands");
    const text = "[old](https://a.example/";
    const nodes = [
      { isText: true, text, marks: [], nodeSize: text.length },
      { type: { name }, nodeSize: 1 },
    ];
    const masked = completionPrefix({
      parentOffset: text.length + 1,
      parent: { childCount: 2, child: (i: number) => nodes[i] },
    });
    expect(markdownTail(masked + "/==tag/x=")).toBe("");
    expect(markdownTail(masked + ") ==tag=")).toBe(" ==tag=");
  },
);

test("the focused editor identifies slash options and the type submenu only while open", () => {
  const { insert, key, find, view, slash } = editor();
  const dom = view.dom;
  insert("/");
  insert("callout");
  const active = () => find('[aria-selected="true"]');
  const list = find(".olv-slash section");
  expect(list.id).toBeTruthy();
  expect(dom.getAttribute("aria-controls")).toBe(list.id);
  expect(dom.getAttribute("aria-activedescendant")).toBe(active().id);
  expect(active().getAttribute("aria-haspopup")).toBe("listbox");
  expect(active().getAttribute("aria-keyshortcuts")).toBe("ArrowRight");
  key("ArrowRight");
  key("ArrowDown");
  expect(dom.getAttribute("aria-activedescendant")).toBe(active().id);
  expect(list.getAttribute("aria-label")).toContain("Choose type");
  key("ArrowLeft");
  expect(list.getAttribute("aria-label")).toBe("Note commands");
  slash.suspend();
  expect(dom.hasAttribute("aria-controls")).toBe(false);
  expect(dom.hasAttribute("aria-activedescendant")).toBe(false);
  slash.close();
  dom.setAttribute("aria-controls", "host");
  dom.setAttribute("aria-activedescendant", "host-option");
  insert(" ");
  insert("/");
  key("Escape");
  expect(dom.getAttribute("aria-controls")).toBe("host");
  expect(dom.getAttribute("aria-activedescendant")).toBe("host-option");
});

test.each(["verified", "exported", "paused", "failed"] as const)(
  "the %s status opens one matched note only on explicit activation",
  async (kind) => {
    vi.useFakeTimers();
    const { doc, find } = fixture();
    const filename = "@long filename #1 中文.md";
    const target = {
      path: "/vault/notes/" + filename,
      options: "opts",
      identity: "library/ABC",
    };
    const state = {
      kind,
      text:
        kind === "verified"
          ? "Verified · " + filename
          : kind === "exported"
            ? "Exported · " + filename
            : "Conflict",
      filename,
      target,
    };
    let finish!: () => void;
    const launch = vi.fn(
      () =>
        new Promise<void>((ok) => {
          finish = ok;
        }),
    );
    const toolbar = bindStatus(doc, () => state, vi.fn(), vi.fn(), launch);
    const b = find(".olv-status");
    b.onmouseenter();
    vi.advanceTimersByTime(270);
    expect(find('[role="tooltip"] button')).toBeNull();
    expect(launch).not.toHaveBeenCalled();
    b.click();
    const panel = find('[role="dialog"]');
    const action = find(".olv-open-note");
    expect(action.type).toBe("button");
    expect(action.textContent).toContain("Open in Obsidian");
    expect(action.textContent).toContain(filename);
    expect(panel.textContent.split(filename)).toHaveLength(2);
    expect(panel.textContent).not.toContain("/vault/");
    expect(launch).not.toHaveBeenCalled();
    action.click();
    action.click();
    expect(launch).toHaveBeenCalledOnce();
    expect(launch).toHaveBeenCalledWith(target, expect.any(Function));
    expect(find(".olv-open-note").disabled).toBe(true);
    finish();
    await Promise.resolve();
    expect(find('[role="dialog"]')).toBeNull();
    toolbar.clean();
  },
);
test("the open shortcut guards stale UI, retains recovery actions and reports failed navigation inline", async () => {
  const { w, doc, find } = fixture();
  const target = { path: "/vault/n.md", options: "a", identity: "library/key" };
  let state: Status = { kind: "pending", text: "Checking…", filename: "n.md" };
  const recheck = vi.fn(),
    copy = vi.fn();
  const launch = vi.fn(async (_target: unknown, _current: () => boolean) => {
    throw Error("private path");
  });
  const toolbar = bindStatus(doc, () => state, recheck, copy, launch);
  const b = find(".olv-status");
  b.click();
  expect(find(".olv-open-note")).toBeNull();
  state = { kind: "paused", text: "Paused · No match" };
  toolbar.paint();
  expect(find(".olv-open-note")).toBeNull();
  b.click();
  state = {
    kind: "paused",
    text: "Paused · Conflict",
    filename: "n.md",
    target,
    preview: "copy me",
  };
  toolbar.paint();
  b.onclick({ ctrlKey: true, metaKey: true });
  expect(launch).toHaveBeenCalledOnce();
  await Promise.resolve();
  const panel = find('[role="dialog"]');
  expect(panel.textContent).toMatch(/could not open/i);
  expect(panel.textContent).not.toContain("private path");
  expect(panel.textContent).toContain("Conflict");
  expect(panel.textContent).toContain("Copy proposed text");
  expect(panel.textContent).toContain("Recheck");
  expect(recheck).not.toHaveBeenCalled();
  const esc = new w.Event("keydown", { bubbles: true, cancelable: true });
  Object.assign(esc, { key: "Escape" });
  doc.dispatchEvent(esc);
  expect(launch.mock.calls[0][1]()).toBe(false);
  expect(find('[role="dialog"]')).toBeNull();
  toolbar.clean();
});

test("No match status offers Create Obsidian Note… before Recheck and guards stale clicks", () => {
  const { doc, find } = fixture();
  let state: Status = {
    kind: "paused",
    text: "Paused · No match. Check Open in Zotero and MarkDB.",
    missing: true,
  };
  const recheck = vi.fn(),
    copy = vi.fn(),
    create = vi.fn();
  const toolbar = bindStatus(
    doc,
    () => state,
    recheck,
    copy,
    undefined,
    create,
  );
  const b = find(".olv-status");
  b.click();
  const panel = find('[role="dialog"]');
  const labels = Array.from(panel.querySelectorAll("button")).map(
    (el: any) => el.textContent,
  );
  expect(labels).toEqual(["Create Obsidian Note…", "Recheck"]);

  // Stale snapshot must not run create.
  const createBtn = panel.querySelector("button");
  state = { kind: "verified", text: "Verified · paper.md" };
  createBtn.click();
  expect(create).not.toHaveBeenCalled();

  // Active No match closes the dialog and triggers create once.
  state = {
    kind: "paused",
    text: "Paused · No match. Check Open in Zotero and MarkDB.",
    missing: true,
  };
  toolbar.paint();
  const freshBtn = find('[role="dialog"]').querySelector("button");
  freshBtn.click();
  expect(create).toHaveBeenCalledOnce();
  expect(find('[role="dialog"]')).toBeNull();

  // Other paused or failed states must not offer Create.
  state = { kind: "paused", text: "Paused · Conflict" };
  toolbar.paint();
  b.click();
  expect(find('[role="dialog"]').textContent).not.toContain(
    "Create Obsidian Note…",
  );
  expect(find('[role="dialog"]').textContent).toContain("Recheck");
  toolbar.clean();
});

test("PendingSave status offers Export now without conflict copy prompt and guards stale clicks", () => {
  const { doc, find } = fixture();
  let state: Status = {
    kind: "paused",
    text: "Paused · Changes pending the next native save.",
    exportable: true,
  };
  const recheck = vi.fn(),
    copy = vi.fn(),
    exportNow = vi.fn();
  const toolbar = bindStatus(
    doc,
    () => state,
    recheck,
    copy,
    undefined,
    undefined,
    exportNow,
  );
  const b = find(".olv-status");
  b.click();
  const panel = find('[role="dialog"]');
  const labels = Array.from(panel.querySelectorAll("button")).map(
    (el: any) => el.textContent,
  );
  expect(labels).toEqual(["Export now", "Recheck"]);
  expect(panel.textContent).not.toContain("Copy proposed text");
  expect(panel.textContent).not.toContain("Back up edits");

  const staleBtn = panel.querySelector("button");
  state = { kind: "exported", text: "Exported · paper.md" };
  staleBtn.click();
  expect(exportNow).not.toHaveBeenCalled();

  state = {
    kind: "paused",
    text: "Paused · Changes pending the next native save.",
    exportable: true,
  };
  toolbar.paint();
  find('[role="dialog"]').querySelector("button").click();
  expect(exportNow).toHaveBeenCalledOnce();
  expect(find('[role="dialog"]')).toBeNull();
  toolbar.clean();
});

test("unconfigured vault skips wikilink completion and leaves Escape to Zotero", async () => {
  const e = liveInput();
  e.catalog.configured = () => false;
  e.setText("[[abc");
  e.emit("input");
  await new Promise((ok) => setTimeout(ok, 0));
  expect(e.catalog.entries).not.toHaveBeenCalled();
  expect(e.emit("keydown", { key: "Escape" })).toBe(false);
  e.unbind();
});

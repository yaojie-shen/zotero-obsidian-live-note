// Only accept literal fields. In particular, the suite also accepts JS callbacks,
// which are not safe to run in the privileged Zotero process.
export type Snippet = {
  trigger: string | RegExp;
  replacement: string;
  options: string;
  priority: number;
};
export function snippets(input: string, variables = "{}") {
  const vars = JSON.parse(variables),
    rules: Snippet[] = [];
  const rows = input
    .replace(/^\s*\/\/.*$/gm, "")
    .split(/^\s*\{\s*"?trigger"?\s*:\s*/m)
    .slice(1);
  for (const row of rows) {
    const m =
      /^("(?:\\.|[^"\\])*"|\/(?:\\.|[^/\\])+\/)\s*,\s*"?replacement"?\s*:\s*("(?:\\.|[^"\\])*")\s*,\s*"?options"?\s*:\s*"([mMntArw]+)"/.exec(
        row,
      );
    if (!m) continue;
    try {
      const raw = m[1][0] === "/" ? m[1].slice(1, -1) : JSON.parse(m[1]);
      let trigger = raw;
      if (m[3].includes("r") || m[1][0] === "/") {
        const pattern = raw.replace(
          /\$\{\w+\}/g,
          (key: string) => vars[key] ?? "",
        );
        // Bound work on each keystroke. The supported expressions use captures,
        // literal alternatives and character classes, never unbounded repetition.
        if (pattern.length > 2400 || /[+*?]|\\[1-9]|\{\d|\(\?/.test(pattern))
          continue;
        trigger = new RegExp("(?:" + pattern + ")$");
      }
      if (trigger)
        rules.push({
          trigger,
          replacement: JSON.parse(m[2]),
          options: m[3],
          priority: Number(/"?priority"?\s*:\s*(-?\d+)/.exec(row)?.[1] || 0),
        });
    } catch {
      /* Skip unsupported syntax without rejecting the other entries. */
    }
  }
  rules.sort(
    (a, b) =>
      b.priority - a.priority ||
      String(b.trigger).length - String(a.trigger).length,
  );
  return {
    rules,
    total: rows.length,
    identity: rows.some(
      (r) => r.startsWith(String.raw`/iden(\d)/`) && r.includes("=>"),
    ),
  };
}
export const fallback = snippets(String.raw`[
{trigger:"mk",replacement:"$$0$",options:"tA"},
{trigger:"dm",replacement:"$$\n$0\n$$",options:"tAw"},
{trigger:"@a",replacement:"\\alpha",options:"mA"},
{trigger:"sq",replacement:"\\sqrt{$0}$1",options:"mA"},
{trigger:"//",replacement:"\\frac{$0}{$1}$2",options:"mA"},
{trigger:"pmat",replacement:"\\begin{pmatrix}$0\\end{pmatrix}",options:"mA"},
{trigger:"(",replacement:"($0)$1",options:"mA"},
{trigger:"[",replacement:"[$0]$1",options:"mA"},
{trigger:"{",replacement:"{$0}$1",options:"mA"}
]`);
export type Stop = { start: number; end: number; index: number };
export function fill(source: string, groups: string[] = [], visual = "") {
  const stops: Stop[] = [];
  let text = "",
    pos = 0;
  for (const m of source.matchAll(
    /\$(?:(\d+)|\{(\d+):([^}]*)\}|\{VISUAL\})|\[\[(\d+)\]\]/g,
  )) {
    text += source.slice(pos, m.index);
    if (m[4]) text += groups[Number(m[4])] ?? "";
    else if (!m[1] && !m[2]) text += visual;
    else {
      const start = text.length;
      text += m[3] || "";
      stops.push({ start, end: text.length, index: Number(m[1] || m[2]) });
    }
    pos = m.index! + m[0].length;
  }
  return {
    text: text + source.slice(pos),
    stops: stops.sort((a, b) => a.index - b.index),
  };
}
export function expansion(
  rules: Snippet[],
  input: string,
  mode: "t" | "M" | "n",
  manual = false,
  visual = "",
) {
  const sample = input.slice(-100);
  for (const { options, trigger, replacement } of rules) {
    if (
      options.includes("A") === manual ||
      !(options.includes(mode) || (mode !== "t" && options.includes("m"))) ||
      replacement.includes("${VISUAL}") !== !!visual
    )
      continue;
    const m =
      typeof trigger === "string"
        ? sample.endsWith(trigger)
          ? [trigger]
          : null
        : trigger.exec(sample);
    if (
      !m?.[0] ||
      (options.includes("w") &&
        /[\w]/.test(sample[sample.length - m[0].length - 1] || ""))
    )
      continue;
    return { length: m[0].length, ...fill(replacement, m.slice(1), visual) };
  }
}
// Standalone implementation for the shipped function-valued iden shortcut.
export function identityMatrix(n: number) {
  return (
    "\\begin{pmatrix}\n" +
    Array.from({ length: n }, (_, i) =>
      Array.from({ length: n }, (_, j) => (i === j ? "1" : "0")).join(" & "),
    ).join(" \\\\\n") +
    "\n\\end{pmatrix}"
  );
}
export function fraction(input: string, breaks = "+-=\t", symbol = "\\frac") {
  if (!input || /[\s/({[]$/.test(input)) return;
  let depth = 0,
    i = input.length;
  for (; i > 0; i--) {
    const ch = input[i - 1];
    if (")]}".includes(ch)) depth++;
    else if ("([{".includes(ch)) {
      if (!depth) break;
      depth--;
    } else if (!depth && (breaks.includes(ch) || /\s|[&,/]/.test(ch))) break;
  }
  if (
    i === input.length ||
    depth ||
    input.slice(0, i).endsWith("^{") ||
    input.slice(0, i).endsWith("\\pu{")
  )
    return;
  const num = input.slice(i);
  const start =
    symbol + "{" + (/^\([^()]+\)$/.test(num) ? num.slice(1, -1) : num) + "}{";
  return {
    length: num.length + 1,
    text: start + "}",
    stops: [
      { index: 0, start: start.length, end: start.length },
      { index: 1, start: start.length + 1, end: start.length + 1 },
    ],
  };
}

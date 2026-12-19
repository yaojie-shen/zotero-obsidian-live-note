import nunjucks from "nunjucks";
import moment from "moment";
import { multipartDate } from "./date";
import type { Child, Image } from "./zotero-data";
import { persistPattern, retained } from "./persist";

export type Request = {
  source: string;
  data: Record<string, unknown>;
  previous?: string;
  strict?: boolean;
  probe?: boolean;
  participation?: "select" | "verify";
  annotationOwners?: Record<string, number[]>;
};
function filterby(
  arr: unknown[],
  attr: string,
  mode: string,
  ...values: unknown[]
) {
  if (!values.length) return arr;
  return (arr || []).filter((entry: any) => {
    const value =
      typeof entry === "string"
        ? entry
        : attr.split(".").reduce((obj, key) => obj?.[key], entry);
    if (value == null) return false;
    return values.some((target) => {
      const a = String(value).toLowerCase(),
        b = String(target).toLowerCase();
      switch (mode) {
        case "contains":
          return a.includes(b);
        case "endswith":
          return a.endsWith(b);
        case "startswith":
          return a.startsWith(b);
        default:
          return value === target;
      }
    });
  });
}
function format(value: string, pattern: string) {
  if (!value) return "";
  const raw = String(value).trim();
  const date = moment.utc(
    multipartDate(raw) ?? raw,
    [
      moment.ISO_8601,
      "YYYY-M-D",
      "YYYY/M/D",
      "YYYY-M",
      "YYYY",
      "MMMM YYYY",
      "MMM YYYY",
      "MMMM D, YYYY",
      "MMMM Do, YYYY",
      "MMM. D, YYYY",
      "D MMMM YYYY",
      "MMM D, YYYY",
      "D MMM YYYY",
    ],
    true,
  );
  return date.isValid() ? date.format(pattern) : "";
}
class PersistExtension implements nunjucks.Extension {
  tags = ["persist"];
  marker = "";
  constructor(private saved: Map<string, string>) {}
  parse(parser: nunjucks.parser.Parser, nodes: typeof nunjucks.nodes) {
    const token = parser.nextToken()!;
    const args = parser.parseSignature(null, true);
    parser.advanceAfterBlockEnd(String(token.value));
    const body = parser.parseUntilBlocks("endpersist");
    parser.advanceAfterBlockEnd();
    return new nodes.CallExtension(this, "run", args, [body]);
  }
  run(_ctx: unknown, name: string, body: () => string) {
    const existing = this.saved.get(name) || "";
    const generated = body();
    return new nunjucks.runtime.SafeString(
      this.marker +
        "%% begin " +
        name +
        " %%" +
        existing +
        (existing ? generated.trimStart() : generated) +
        this.marker +
        "%% end " +
        name +
        " %%",
    );
  }
}
// Only serialized data crosses the Gecko sandbox boundary. No file or web
// loaders. Built-in replace uses RegExp.replace for r/.../ and all string hits.
export function render(json: string) {
  const {
    source,
    data,
    previous,
    strict,
    probe,
    participation,
    annotationOwners = {},
  }: Request = JSON.parse(json);
  const env = new nunjucks.Environment([], {
    autoescape: false,
    throwOnUndefined: strict,
  });
  env.addFilter("filterby", filterby);
  env.addFilter("format", format);
  const persist = new PersistExtension(retained(previous || ""));
  env.addExtension("PersistExtension", persist);
  if (probe) {
    // Even "ignore missing" or a conditional include would require a
    // loader unavailable in the null-principal sandbox.
    const tree = nunjucks.parser.parse(source, [persist]);
    // Node.findAll skips plain arrays such as CallExtension.contentArgs
    // (the body of a persist block). Walk every field, even inactive arms.
    const { Node, Include, Extends, Import, FromImport, Filter } =
      nunjucks.nodes;
    function inspect(value: unknown) {
      if (Array.isArray(value)) return value.forEach(inspect);
      if (!(value instanceof Node)) return;
      if (
        value instanceof Include ||
        value instanceof Extends ||
        value instanceof Import ||
        value instanceof FromImport
      )
        throw Error("Use a single-file template.");
      if (value instanceof Filter) env.getFilter(value.name?.value ?? "");
      value.iterFields(inspect);
    }
    inspect(tree);
  }
  if (!participation) return env.renderString(source, data);

  // Let Nunjucks itself evaluate filters, assignments and conditionals.
  // Record reads out of band. No markup or synthetic keys enter the output.
  const template = nunjucks.compile(source, env);
  const notes = data.notes as Child[];
  const reads = new Set<number>();
  const tracked = notes.map((child) => ({
    ...child,
    get note() {
      reads.add(child.id);
      return child.note;
    },
  }));
  const rendered = template.render({ ...data, notes: tracked });
  const selected = notes.filter((child) => reads.has(child.id));
  if (participation === "verify") {
    // Child text is never allowed to supply protection boundaries,
    // including literal examples in code or Markdown.
    if (selected.some((child) => /%%\s*(?:begin|end)\s+/i.test(child.note)))
      return "null";
    const names = [...retained(rendered).keys()];
    const nonce = Math.random().toFixed(16).slice(2);
    if (rendered.includes(nonce)) return "null";
    // Trace executed persist tags separately. Literal examples, metadata
    // and filtered child text cannot stand in for template boundaries.
    persist.marker = nonce;
    const marked = template.render(data);
    persist.marker = "";
    const boundary = new RegExp(nonce + "(?=%% (?:begin|end) )", "g");
    if (
      (marked.match(boundary)?.length ?? 0) !== 2 * names.length ||
      marked.replace(boundary, "") !== rendered
    )
      return "null";
    const generated = (text: string) =>
      names.length === 2
        ? (text
            .split("%% end " + names[0] + " %%")[1]
            ?.split("%% begin " + names[1] + " %%")[0] ?? "")
        : text.replace(persistPattern, "\n");

    // A conditional read is not an output slot. Test both ends because a
    // filter may trim whitespace left behind by a redaction. Never return a
    // probe render. Empty children also need a verified slot for first save.
    function slots(prefix: boolean) {
      const tokens: string[] = [];
      const marked = notes.map((child, i) => {
        if (!reads.has(child.id)) return child;
        const token = nonce + i + nonce;
        tokens.push(token);
        const at = prefix
          ? child.note.length - child.note.trimStart().length
          : child.note.trimEnd().length;
        return {
          ...child,
          note: child.note.slice(0, at) + token + child.note.slice(at),
        };
      });
      const trial = template.render({ ...data, notes: marked });
      const area = generated(trial);
      let stripped = trial;
      for (const token of tokens) {
        if (!area.includes(token)) return false;
        stripped = stripped.replaceAll(token, "");
      }
      return stripped === rendered;
    }
    if (!slots(false) && !slots(true)) return "null";

    // A trace outside a removed range can survive the filter by itself.
    // Compare each actual contribution against the same render with only
    // that body blanked. Neither whitespace nor a separate annotation loop
    // establishes participation. A shared image needs one visible owner.
    const annotations = Object.entries(annotationOwners);
    const outstanding = new Set(Object.keys(annotationOwners));
    const embeds = new Set(
      ((data.annotations as Image[] | undefined) ?? []).map(
        (image) => image.imageRelativePath,
      ),
    );
    function visible(text: string) {
      return generated(text)
        .replace(/!\[\[([^\]]+)\]\]/g, (raw, path) =>
          embeds.has(path) ? "" : raw,
        )
        .replace(/\s/g, "");
    }
    const actual = visible(rendered);
    // A template can replace a native annotation link in place with its
    // embed. For a single owner, require that replacing just that link
    // removes exactly that one embed and leaves every other byte intact.
    function inlineOwner(child: Child, id: string) {
      if (notes.length !== 1 || annotationOwners[id].length !== 1) return false;
      const image = (data.annotations as Image[]).find(
        (image) => image.id === id,
      );
      if (!image) return false;
      const embed = "![[" + image.imageRelativePath + "]]";
      const links = [
        ...child.note.matchAll(
          /\[Go to annotation\]\(zotero:\/\/open-pdf\/(?:library|groups\/\d+)\/items\/[A-Z0-9]{8}\?page=[^\s&()]+&annotation=([A-Z0-9]{8})\)/g,
        ),
      ].filter((link) => link[1] === id);
      if (
        links.length !== 1 ||
        !generated(rendered).includes(embed) ||
        rendered.split(embed).length !== 2
      )
        return false;
      const note = child.note.replace(links[0][0], nonce);
      const trial = template.render({ ...data, notes: [{ ...child, note }] });
      return trial === rendered.replace(embed, nonce);
    }
    for (const child of selected) {
      if (!child.note.trim()) continue;
      const substitute = (note: string) =>
        visible(
          template.render({
            ...data,
            notes: notes.map((n) => (n === child ? { ...n, note } : n)),
          }),
        );
      const without = substitute("");
      // Keep truthy conditions active as a second control. A heading
      // conditioned on a nonempty body cannot by itself establish content.
      if (
        actual === without ||
        actual === substitute(nonce).replaceAll(nonce, "")
      )
        return "null";
      for (const [id, owners] of annotations) {
        if (!outstanding.has(id) || !owners.includes(child.id)) continue;
        const ref = "&annotation=" + id + ")";
        if (
          actual.split(ref).length > without.split(ref).length ||
          inlineOwner(child, id)
        )
          outstanding.delete(id);
      }
    }
    if (outstanding.size) return "null";
    // Preserve loop whitespace exactly while ruling out other output
    // (including keys and tags) from children whose text was skipped.
    if (
      selected.length !== notes.length &&
      template.render({ ...data, notes: selected }).replace(/\s/g, "") !==
        rendered.replace(/\s/g, "")
    )
      return "null";
  }
  return JSON.stringify({ rendered, ids: selected.map((n) => n.id) });
}

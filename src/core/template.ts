import nunjucks from "nunjucks";
import moment from "moment";
import { multipartDate } from "./date";
import { retained } from "./persist";

export type Request = {
  source: string;
  strictPath?: boolean;
  data: Record<string, unknown>;
  previous?: string;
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
      "%% begin " +
        name +
        " %%" +
        existing +
        (existing ? generated.trimStart() : generated) +
        "%% end " +
        name +
        " %%",
    );
  }
}
// Only serialized data crosses the Gecko sandbox boundary. No file or web
// loaders. Built-in replace uses RegExp.replace for r/.../ and all string hits.
export function render(json: string) {
  const { source, data, previous, strictPath }: Request = JSON.parse(json);
  const env = new nunjucks.Environment([], {
    autoescape: false,
    throwOnUndefined: !!strictPath,
  });
  env.addFilter("filterby", filterby);
  env.addFilter("format", format);
  env.addExtension(
    "PersistExtension",
    new PersistExtension(retained(previous || "")),
  );
  return env.renderString(source, data);
}

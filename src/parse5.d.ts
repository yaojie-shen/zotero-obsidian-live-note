// The fragment parser returns inert data, with no browser document.
declare module "parse5" {
  interface Node {
    nodeName: string;
    value?: string;
    sourceCodeLocation?: {
      attrs?: Record<string, { startOffset: number; endOffset: number }>;
    } | null;
    childNodes?: Node[];
    attrs?: { name: string; value: string }[];
  }
  export function parseFragment(
    source: string,
    options?: { sourceCodeLocationInfo: boolean },
  ): Node;
}

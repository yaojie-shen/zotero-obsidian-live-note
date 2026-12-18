// The fragment parser returns inert data, with no browser document.
declare module "parse5" {
  interface Node {
    nodeName: string;
    childNodes?: Node[];
    attrs?: { name: string; value: string }[];
  }
  export function parseFragment(source: string): Node;
}

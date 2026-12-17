export const channel = "obsidianlivenote";

// Gecko 140 hides event.source for privileged senders. For those messages,
// require the exact observed origin and a random token unique to this frame.
export function fromPeer(
  event: MessageEvent,
  peer: Window | null,
  token: string,
  geckoOrigin: string,
) {
  return (
    event.data?.channel === channel &&
    event.data.token === token &&
    ((peer !== null && event.source === peer) ||
      (event.source === null &&
        event.isTrusted &&
        !!token &&
        event.origin === geckoOrigin))
  );
}

// IDs belong to one iframe. A delayed action for a previous document must
// never be applied to the item that replaced it in the same sidebar.
export type ToEditor =
  | { type: "ping" | "tab" | "writeHere" }
  | { type: "theme"; value: string }
  | { type: "busy" | "badge"; value: boolean }
  | { type: "status"; message: string; conflict?: boolean }
  | { type: "notice"; message: string; canUndo?: boolean }
  | { type: "empty"; key: string; root: string; summary: string }
  | { type: "load"; docID: number; paths: string[]; file: string; text: string }
  | { type: "apply"; text: string }
  | { type: "rpc"; id: number; method: "markdown"; html: string }
  | { type: "rpc"; id: number; method: "text" }
  | { type: "assetResult"; id: number; src: string };

export type ToHost =
  | { type: "ready" }
  | { type: "loaded"; docID: number }
  | { type: "action"; docID: number; name: string; value?: string }
  | { type: "asset"; docID: number; id: number; ref: string }
  | { type: "rpcResult"; id: number; result: string; error?: string }
  | { type: "error"; message: string };

// Match only the first text of the corresponding list item or quote.
// The marker itself is part of the note and must round-trip verbatim.
export function taskMarker(text: string) {
  return /^\[([ /xX><?!*"lbiSIpcfkwud-])\](?=\s|$)/.exec(text);
}

export function calloutMarker(text: string) {
  return /^\[!([a-z][\w-]*)\]([+-]?)(?=\s|$)/i.exec(text);
}

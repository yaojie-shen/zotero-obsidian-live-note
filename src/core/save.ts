interface Disk {
  readUTF8(path: string): Promise<string>;
  stat(path: string): Promise<{ lastModified: number }>;
  writeUTF8(
    path: string,
    text: string,
    opts: { tmpPath: string },
  ): Promise<void>;
}
export class Note {
  text = "";
  base = "";
  mtime = 0;
  conflict = false;
  constructor(
    public path: string,
    private io: Disk,
  ) {}
  private historyPair: string[] = [];
  // CodeMirror normalizes line breaks to LF. Restore the original sync
  // snapshots on undo/redo, including files containing mixed line endings.
  refreshed(before: string, after: string) {
    this.historyPair = [before, after].filter((t) => t.includes("\r\n"));
    this.text = after;
  }
  edit(value: string) {
    for (const snapshot of this.historyPair) {
      if (snapshot.replace(/\r\n/g, "\n") === value) {
        this.text = snapshot;
        return;
      }
    }
    if (!this.text.includes("\r\n")) {
      this.text = value;
      return;
    }
    if (!/(?<!\r)\n/.test(this.text)) {
      this.text = value.replace(/\n/g, "\r\n");
      return;
    }
    const old = this.text.split("\n"),
      next = value.split("\n");
    // Preserve the prefix and suffix (including their original separators)
    // around the edited lines. New lines use the first line's convention.
    let start = 0,
      end = 0;
    const same = (a: string, b: string) => a.replace(/\r$/, "") === b;
    while (
      start < old.length - 1 &&
      start < next.length - 1 &&
      same(old[start], next[start])
    )
      start++;
    while (
      end < Math.min(old.length, next.length) - start &&
      same(old[old.length - 1 - end], next[next.length - 1 - end])
    )
      end++;
    const crlf = old[0].endsWith("\r");
    this.text = next
      .map((line, i) => {
        if (i < start) return old[i];
        if (i >= next.length - end) return old[i + old.length - next.length];
        if (i === next.length - 1) return line;
        const original =
          i === next.length - end - 1 ? old[old.length - end - 1] : undefined;
        return line + ((original?.endsWith("\r") ?? crlf) ? "\r" : "");
      })
      .join("\n");
  }
  get dirty() {
    return this.text !== this.base;
  }
  async sync(action: "poll" | "save" | "reload" | "overwrite" = "poll") {
    const disk = await this.io.readUTF8(this.path);
    this.mtime = (await this.io.stat(this.path)).lastModified;
    if (action === "reload" || !this.dirty) {
      if (action === "reload" || disk !== this.text) this.historyPair = [];
      this.base = this.text = disk;
      this.conflict = false;
      return;
    }
    if (disk === this.text) {
      this.base = disk;
      this.conflict = false;
      return;
    }
    this.conflict = disk !== this.base;
    if ((this.conflict && action !== "overwrite") || action === "poll") return;
    const snapshot = this.text;
    await this.io.writeUTF8(this.path, snapshot, {
      tmpPath: this.path + ".zon-tmp-" + Date.now(),
    });
    this.base = snapshot;
    this.conflict = false;
    this.mtime = (await this.io.stat(this.path)).lastModified;
  }
}

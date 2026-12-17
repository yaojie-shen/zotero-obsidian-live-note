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
  get dirty() {
    return this.text !== this.base;
  }
  async sync(action: "poll" | "save" | "reload" | "overwrite" = "poll") {
    const disk = await this.io.readUTF8(this.path);
    this.mtime = (await this.io.stat(this.path)).lastModified;
    if (action === "reload" || !this.dirty) {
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

import { describe, expect, it } from "vitest";
import { createFileRegistry, type KeyValue } from "./files.js";

/** In-memory folders and files with the parts of the File System Access API the registry uses. */
class FakeFile {
  readonly kind = "file" as const;
  constructor(
    readonly name: string,
    readonly body = "x",
  ) {}
  async getFile(): Promise<File> {
    return new File([this.body], this.name, { lastModified: 1_700_000_000_000 });
  }
  async isSameEntry(other: unknown): Promise<boolean> {
    return other === this;
  }
}

class FakeDir {
  readonly kind = "directory" as const;
  constructor(
    readonly name: string,
    readonly children: Array<FakeDir | FakeFile> = [],
  ) {}
  async *values(): AsyncGenerator<FakeDir | FakeFile> {
    yield* this.children;
  }
  async getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<FakeDir> {
    const found = this.children.find((c): c is FakeDir => c.kind === "directory" && c.name === name);
    if (found) return found;
    if (!options?.create) throw new DOMException(`${name} not found`, "NotFoundError");
    const made = new FakeDir(name);
    this.children.push(made);
    return made;
  }
  async getFileHandle(name: string): Promise<FakeFile> {
    const found = this.children.find((c): c is FakeFile => c.kind === "file" && c.name === name);
    if (!found) throw new DOMException(`${name} not found`, "NotFoundError");
    return found;
  }
  async isSameEntry(other: unknown): Promise<boolean> {
    return other === this;
  }
}

/** As IndexedDB: every get and set is a copy (handles themselves are shared, as clones of one entry). */
function memory(): KeyValue {
  const data = new Map<string, unknown>();
  const copy = (v: unknown): unknown => (v instanceof Map ? new Map(v) : v);
  return { get: async (k) => copy(data.get(k)), set: async (k, v) => void data.set(k, copy(v)) };
}

const handle = <T>(fake: FakeDir | FakeFile): T => fake as unknown as T;

describe("file registry: library paths for browser handles", () => {
  it("LIB-02: a picked folder adds every video inside, recursively, except our own split/ output", async () => {
    const dvr = new FakeDir("DVR", [
      new FakeFile("a.avi"),
      new FakeFile("notes.txt"),
      new FakeDir("day2", [new FakeFile("b.MP4")]),
      new FakeDir("split", [new FakeFile("flight 1 a.avi")]),
    ]);
    const files = createFileRegistry(memory());

    expect(await files.addFolder(handle(dvr))).toEqual(["DVR/a.avi", "DVR/day2/b.MP4"]);
  });

  it("LIB-03: the same folder picked again keeps its name; another folder with that name gets its own", async () => {
    const files = createFileRegistry(memory());
    const first = new FakeDir("DVR", [new FakeFile("a.avi")]);
    const other = new FakeDir("DVR", [new FakeFile("c.avi")]);

    await files.addFolder(handle(first));
    expect(await files.addFolder(handle(first))).toEqual(["DVR/a.avi"]);
    expect(await files.addFolder(handle(other))).toEqual(["DVR (2)/c.avi"]);
  });

  it("LIB-15: finds a file by its path, after a reload too", async () => {
    const store = memory();
    const dvr = new FakeDir("DVR", [new FakeDir("day2", [new FakeFile("b.mp4", "bytes")])]);
    await createFileRegistry(store).addFolder(handle(dvr));

    const file = await createFileRegistry(store).file("DVR/day2/b.mp4");
    expect(await file.text()).toBe("bytes");
  });

  it("LIB-01: a dropped video is added on its own, under its name", async () => {
    const files = createFileRegistry(memory());
    const clip = new FakeFile("clip.avi");

    expect(await files.addFile(handle(clip))).toBe("clip.avi");
    expect(await (await files.file("clip.avi")).text()).toBe("x");
  });

  it("OUT-03: a folder under a picked one is made on demand, for split/", async () => {
    const dvr = new FakeDir("DVR");
    const files = createFileRegistry(memory());
    await files.addFolder(handle(dvr));

    await files.folder("DVR/split", { create: true });
    expect(dvr.children.map((c) => c.name)).toEqual(["split"]);
  });

  it("LIB-01: a video dropped after the engine started is found by the engine", async () => {
    // the page and the engine's worker each have a registry over the same IndexedDB
    const store = memory();
    const page = createFileRegistry(store);
    const worker = createFileRegistry(store);
    await page.addFolder(handle(new FakeDir("DVR")));
    await worker.roots(); // the worker has read the roots once

    const path = await page.addFile(handle(new FakeFile("PICT0463.mp4", "flight")));
    expect(await (await worker.file(path)).text()).toBe("flight");
  });

  it("LIB-09: names a path whose folder is not in the library", async () => {
    await expect(createFileRegistry(memory()).file("Elsewhere/a.avi")).rejects.toThrow(/Elsewhere/);
  });
});

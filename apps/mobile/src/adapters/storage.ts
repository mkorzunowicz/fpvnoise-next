/** Where the phone keeps the library (LIB-11, APP-07), and what the store learns about a video file (LIB-09). */
import type { FileStat, StoreDeps } from "@fpvnoise/library-store";
import { File, Paths } from "expo-file-system";
import { fromLibraryPath } from "./libraryPath";

export function createPersist(): StoreDeps["persist"] {
  const file = new File(Paths.document, "library.json");
  return {
    async load() {
      return file.exists ? (JSON.parse(await file.text()) as unknown) : null;
    },
    async save(data) {
      const temp = new File(Paths.document, "library.json.tmp");
      await temp.write(JSON.stringify(data));
      await temp.move(file, { overwrite: true });
    },
  };
}

export const files: StoreDeps["files"] = {
  async stat(path): Promise<FileStat | null> {
    const file = new File(fromLibraryPath(path));
    if (!file.exists) return null;
    return { sizeBytes: file.size, modifiedAt: new Date(file.modificationTime ?? 0).toISOString() };
  },
};

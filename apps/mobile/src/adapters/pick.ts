/** LIB-01, LIB-02: the system pickers. A picked folder adds its videos; Android keeps the folder readable across restarts. */
import { isVideoPath } from "@fpvnoise/core";
import { Directory, File } from "expo-file-system";
import { toLibraryPath } from "./libraryPath";

/** LIB-02: every video in the folder, recursively. `split/` holds our own output, so it is left out. */
function videosIn(dir: Directory): string[] {
  const found: string[] = [];
  for (const entry of dir.list()) {
    if (entry instanceof Directory) {
      if (entry.name.toLowerCase() !== "split") found.push(...videosIn(entry));
    } else if (isVideoPath(entry.name)) found.push(toLibraryPath(entry.uri));
  }
  return found;
}

/** Null when the user backed out. */
export async function pickFolder(): Promise<string[] | null> {
  try {
    return videosIn(await Directory.pickDirectoryAsync());
  } catch (e) {
    if (e instanceof Error && /cancel/i.test(e.message)) return null;
    throw e;
  }
}

export async function pickVideos(): Promise<string[] | null> {
  const result = await File.pickFileAsync({ multipleFiles: true, mimeTypes: ["video/*"] });
  if (result.canceled) return null;
  // LIB-03: only video files, by the same extensions as a folder
  return result.result.filter((f) => isVideoPath(f.name)).map((f) => toLibraryPath(f.uri, f.name));
}

/**
 * The Cutter port in the browser: libav.js runs the desktop's stream-copy and concat arguments
 * (`@fpvnoise/ffmpeg/recipes`; packet-identical output, tools/libav-build/verify.mjs), writing
 * straight into the target folder through a temporary file that is probed before it is renamed
 * (OUT-05…OUT-11). Source videos are only ever read (OUT-10). Re-encoding (OUT-15) is not built here.
 */
import type { CancelSignal, Cutter, OutputFile, OutputPart } from "@fpvnoise/core";
import { checkDuration, concatArgs, concatList, copyArgs, durationArgs, FfmpegError, KEYFRAME_SEARCH_MS, keyframeStart, parseDuration } from "@fpvnoise/ffmpeg/recipes";
import type { FileRegistry } from "../files.js";
import type { LibavMedia } from "./libav.js";

/** `scratchRoot` holds the pieces of a joined flight (OUT-11): the origin's private storage in the browser. */
export function createBrowserCutter(media: LibavMedia, files: FileRegistry, scratchRoot: () => Promise<FileSystemDirectoryHandle> = () => navigator.storage.getDirectory()): Cutter {
  /** Runs ffmpeg with its output written into `target` as it comes. */
  const runInto = async (args: string[], inputs: ReadonlyMap<string, Blob>, out: string, target: FileSystemFileHandle, texts?: ReadonlyMap<string, string>): Promise<void> => {
    const writable = await target.createWritable();
    let writes: Promise<void> = Promise.resolve();
    let failed: unknown = null;
    const write = (position: number, data: Uint8Array<ArrayBuffer>): void => {
      writes = writes.then(() => writable.write({ type: "write", position, data })).catch((e: unknown) => void (failed ??= e));
    };
    try {
      await media.ffmpeg(args, { inputs, ...(texts ? { texts } : {}), output: { name: out, write } });
      await writes;
      if (failed) throw failed;
      await writable.close();
    } catch (e) {
      await writable.abort().catch(() => undefined);
      throw e;
    }
  };

  const keyframeAt = async (part: OutputPart, signal?: CancelSignal): Promise<number> =>
    keyframeStart(await media.source.keyframes(part.source, Math.max(0, part.startMs - KEYFRAME_SEARCH_MS), part.startMs, signal), part.startMs);

  const durationOf = async (file: File, ext: string): Promise<number> => parseDuration(await media.ffprobeBlob(durationArgs(`verify${ext}`), `verify${ext}`, file));

  return {
    async write(file: OutputFile, options, signal) {
      const target = file.path;
      if (file.parts.length === 0) throw new FfmpegError(`${target}: an output file needs at least one part`);
      if (file.parts.some((p) => p.source === target)) throw new FfmpegError(`${target} is one of its own source videos; sources are never written (OUT-10)`);
      if (options.encode) throw new FfmpegError("Re-encoding is not built in the web app yet: turn Re-encode off, or save with the desktop app (OUT-15).");
      if (signal?.aborted) throw cancelled(target);

      const slash = target.lastIndexOf("/");
      const dir = await files.folder(target.slice(0, slash), { create: true });
      const name = target.slice(slash + 1);
      const exists = await dir.getFileHandle(name).then(() => true, () => false);
      if (!options.overwrite && exists) throw new FfmpegError(`${target} exists; not overwritten (OUT-05)`);
      const ext = extensionOf(name) || ".mp4";
      const stem = name.slice(0, name.length - extensionOf(name).length);
      const tempName = `${stem}.fpvnoise-tmp-${crypto.randomUUID().slice(0, 8)}${ext}`;

      // everything that can fail before writing does, so a failure leaves the folder as it was
      const sources = new Map<string, Blob>();
      for (const [i, part] of file.parts.entries()) sources.set(`src${i}${extensionOf(part.source)}`, await files.file(part.source));
      const sourceNames = [...sources.keys()];
      const temp = (await dir.getFileHandle(tempName, { create: true })) as MovableHandle;
      if (!temp.move) {
        await dir.removeEntry(tempName).catch(() => undefined);
        throw new FfmpegError("this browser cannot rename files, so it cannot save safely; use Chrome or Edge 111 or later");
      }

      const totalMs = file.parts.reduce((sum, p) => sum + p.endMs - p.startMs, 0);
      let doneMs = 0;
      let pieceDir: FileSystemDirectoryHandle | null = null;
      const pieceDirName = `concat-${crypto.randomUUID()}`;
      try {
        const starts = await Promise.all(file.parts.map((p) => keyframeAt(p, signal)));
        const expectedMs = file.parts.reduce((sum, p, i) => sum + p.endMs - (starts[i] as number), 0);
        const copyPart = async (i: number, into: FileSystemFileHandle): Promise<void> => {
          const part = file.parts[i] as OutputPart;
          const input = sourceNames[i] as string;
          await runInto(copyArgs(input, starts[i] as number, part.endMs, `out${ext}`, file.parts.length > 1), new Map([[input, sources.get(input) as Blob]]), `out${ext}`, into);
          doneMs += part.endMs - part.startMs;
          options.onProgress?.({ file, doneMs, totalMs });
        };

        if (file.parts.length === 1) {
          await copyPart(0, temp);
        } else {
          // OUT-11: the pieces live in the origin's private storage, always removed
          pieceDir = await (await scratchRoot()).getDirectoryHandle(pieceDirName, { create: true });
          const pieces = new Map<string, Blob>();
          for (const i of file.parts.keys()) {
            if (signal?.aborted) throw cancelled(target);
            const piece = await pieceDir.getFileHandle(`p${i}${ext}`, { create: true });
            await copyPart(i, piece);
            pieces.set(`p${i}${ext}`, await piece.getFile());
          }
          await runInto(concatArgs("list.txt", `out${ext}`), pieces, `out${ext}`, temp, new Map([["list.txt", concatList([...pieces.keys()])]]));
        }

        // OUT-09: rename only a file whose length is what the plan asked for
        const written = await temp.getFile();
        const gotMs = await durationOf(written, ext);
        checkDuration(target, gotMs, expectedMs);
        if (signal?.aborted) throw cancelled(target);
        await replace(dir, temp, name, exists ? `${stem}.fpvnoise-old-${crypto.randomUUID().slice(0, 8)}${ext}` : null);
        return { path: target, sizeBytes: written.size, durationMs: gotMs };
      } catch (e) {
        await dir.removeEntry(tempName).catch(() => undefined);
        if (signal?.aborted) throw cancelled(target);
        throw e;
      } finally {
        if (pieceDir) await (await scratchRoot()).removeEntry(pieceDirName, { recursive: true }).catch(() => undefined);
      }
    },
    encoders: async () => ({}),
  };
}

type MovableHandle = FileSystemFileHandle & { move?: (name: string) => Promise<void> };

const extensionOf = (name: string): string => /\.[^./]+$/.exec(name)?.[0] ?? "";

const cancelled = (target: string): FfmpegError => new FfmpegError(`cutting ${target} was cancelled`);

/**
 * Puts `temp` in `name`'s place. An existing file is moved aside first and put back if the new
 * one cannot take its place, so a failure leaves the old flight where it was (OUT-09).
 */
async function replace(dir: FileSystemDirectoryHandle, temp: MovableHandle, name: string, asideName: string | null): Promise<void> {
  const move = (h: MovableHandle, to: string): Promise<void> => (h.move as (to: string) => Promise<void>).call(h, to);
  if (!asideName) return move(temp, name);
  const old = (await dir.getFileHandle(name)) as MovableHandle;
  await move(old, asideName);
  try {
    await move(temp, name);
  } catch (e) {
    await move(old, name).catch(() => undefined);
    throw e;
  }
  await dir.removeEntry(asideName).catch(() => undefined);
}

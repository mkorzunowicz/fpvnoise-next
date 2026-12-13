/** Running FFmpeg tools as child processes: argument arrays, both pipes read, cancel kills (docs/agents/media.md). */
import { spawn } from "node:child_process";
import path from "node:path";
import type { CancelSignal } from "@fpvnoise/core";

export class FfmpegError extends Error {
  override name = "FfmpegError";
}

export interface RunResult {
  stdout: Buffer;
  stderr: string;
}

/** `onStdout` sees output as it comes (FFmpeg's -progress lines), besides the full result at the end. */
export function run(bin: string, args: string[], uri: string, signal?: CancelSignal, onStdout?: (chunk: Buffer) => void): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new FfmpegError(`${path.basename(bin)} cancelled for ${uri}`));
      return;
    }
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    const onAbort = (): void => {
      child.kill();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    // read both pipes at once: a full stderr pipe would block FFmpeg forever
    child.stdout.on("data", (chunk: Buffer) => {
      out.push(chunk);
      onStdout?.(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => err.push(chunk));
    child.on("error", (e) => {
      signal?.removeEventListener("abort", onAbort);
      reject(new FfmpegError(`could not start ${bin} for ${uri}: ${e.message}`));
    });
    child.on("close", (code) => {
      signal?.removeEventListener("abort", onAbort);
      const stderr = Buffer.concat(err).toString("utf8");
      if (signal?.aborted) {
        reject(new FfmpegError(`${path.basename(bin)} cancelled for ${uri}`));
      } else if (code !== 0) {
        const last = stderr.trim().split(/\r?\n/).at(-1) ?? "";
        reject(new FfmpegError(`${path.basename(bin)} failed for ${uri} (exit ${code}): ${last}`));
      } else {
        resolve({ stdout: Buffer.concat(out), stderr });
      }
    });
  });
}

/** Milliseconds as FFmpeg's seconds, to the millisecond (OUT-07). */
export const seconds = (ms: number): string => (ms / 1000).toFixed(3);

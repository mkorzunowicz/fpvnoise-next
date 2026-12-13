/** What a library list shows besides the store's own state, shared by every UI. */

/** Above this a DVR file is barely compressed, and a re-encoded output would be much smaller. */
export const HIGH_BITRATE_MBPS = 15;

/** LIB-07: videos whose name contains the text, case-insensitively; an empty filter returns the list itself. */
export function filterVideos<T extends { name: string }>(videos: readonly T[], query: string): readonly T[] {
  const q = query.trim().toLowerCase();
  if (!q) return videos;
  return videos.filter((v) => v.name.toLowerCase().includes(q));
}

/** The file's average bitrate in Mbit/s (container included), or undefined when the length is unknown. */
export function bitrateMbps(sizeBytes: number, durationMs: number): number | undefined {
  return durationMs > 0 ? (sizeBytes * 8) / (durationMs * 1000) : undefined;
}

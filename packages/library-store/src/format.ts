/** Units for the save report (OUT-13), shared by every UI. */

const UNITS = ["B", "KB", "MB", "GB", "TB"] as const;

/** 900 B, 1.50 KB, 12.3 MB, 820 MB, 1.42 GB: binary units, as file managers show them. */
export function formatBytes(bytes: number): string {
  const sign = bytes < 0 ? "-" : "";
  let n = Math.abs(bytes);
  let unit = 0;
  while (n >= 1024 && unit < UNITS.length - 1) {
    n /= 1024;
    unit++;
  }
  if (unit === 0) return `${sign}${Math.round(n)} B`;
  const digits = n < 10 ? 2 : n < 100 ? 1 : 0;
  return `${sign}${n.toFixed(digits)} ${UNITS[unit]}`;
}

/** 4.3 s, 42 s, 3 min 12 s, 1 h 04 min. */
export function formatSpan(ms: number): string {
  const s = Math.max(0, ms) / 1000;
  if (s < 10) return `${s === 0 ? 0 : s.toFixed(1)} s`;
  const total = Math.round(s);
  if (total < 60) return `${total} s`;
  if (total < 3600) return `${Math.floor(total / 60)} min ${total % 60} s`;
  const minutes = Math.round(total / 60);
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
}

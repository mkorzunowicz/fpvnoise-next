/** Times and units shown by every UI: the clock, and the save report's sizes and spans (OUT-13). */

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

/** 3:42.200, 2:35.0, 2:38 or 1:02:03.004: `decimals` digits of the second, cut, not rounded. */
export function clock(ms: number, decimals: 0 | 1 | 3 = 3): string {
  const unit = 10 ** (3 - decimals);
  const total = Math.floor(Math.max(0, Math.round(ms)) / unit) * unit;
  const h = Math.floor(total / 3_600_000);
  const m = Math.floor((total % 3_600_000) / 60_000);
  const s = Math.floor((total % 60_000) / 1000);
  const rest = decimals > 0 ? `.${String((total % 1000) / unit).padStart(decimals, "0")}` : "";
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}${rest}` : `${m}:${String(s).padStart(2, "0")}${rest}`;
}

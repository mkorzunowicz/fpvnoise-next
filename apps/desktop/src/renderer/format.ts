/** 3:42.200 or 1:02:03.004; times are integer milliseconds everywhere else. */
export function clock(ms: number, withMs = true): string {
  const total = Math.max(0, Math.round(ms));
  const h = Math.floor(total / 3_600_000);
  const m = Math.floor((total % 3_600_000) / 60_000);
  const s = Math.floor((total % 60_000) / 1000);
  const rest = withMs ? `.${String(total % 1000).padStart(3, "0")}` : "";
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}${rest}` : `${m}:${String(s).padStart(2, "0")}${rest}`;
}

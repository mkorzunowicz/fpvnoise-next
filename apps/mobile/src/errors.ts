/** What a caught value says, for a banner or an alert. */
export const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** A failure of the phone's own media code, naming the video and, where there is one, the time. */
export class PhoneMediaError extends Error {
  override name = "PhoneMediaError";
}

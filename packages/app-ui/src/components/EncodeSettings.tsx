/** OUT-15: the opt-in re-encode choice, in its own side panel opened from the top bar. */
import { VIDEO_CODECS, type VideoCodec } from "@fpvnoise/core";
import { formatBytes } from "@fpvnoise/library-store";
import { useEffect, useState } from "react";
import { useApi, useLibrary, useStore } from "../useLibrary.js";

const CODEC_LABEL: Record<VideoCodec, string> = { h264: "H.264", hevc: "HEVC", av1: "AV1" };
const CODEC_HINT: Record<VideoCodec, string> = {
  h264: "Plays everywhere.",
  hevc: "Smaller than H.264 at the same bitrate; most newer players.",
  av1: "Smallest at the same bitrate; newer players only.",
};
const HEIGHTS: (number | null)[] = [null, 1080, 720, 480];

/** "NVIDIA (h264_nvenc)", "OpenH264, software (libopenh264)". */
function encoderName(encoder: string): string {
  const family: [RegExp, string][] = [
    [/_nvenc$/, "NVIDIA"], [/_qsv$/, "Intel Quick Sync"], [/_amf$/, "AMD"], [/_mf$/, "Windows Media Foundation"],
    [/_videotoolbox$/, "Apple VideoToolbox"], [/_vaapi$/, "VA-API"], [/^libopenh264$/, "OpenH264, software"], [/^libsvtav1$/, "SVT-AV1, software"],
  ];
  return `${family.find(([re]) => re.test(encoder))?.[1] ?? encoder} (${encoder})`;
}

/** Mbit/s in a text box; commits on Enter or leaving the box, refuses values out of range. */
function MbpsField({ kbps, onChange }: { kbps: number; onChange: (kbps: number) => void }) {
  const shown = (kbps / 1000).toString();
  const [text, setText] = useState(shown);
  const [error, setError] = useState(false);
  useEffect(() => {
    setText(shown);
  }, [shown]);
  const commit = (): void => {
    const mbps = Number(text.replace(",", "."));
    if (text.trim() === "" || !Number.isFinite(mbps) || mbps < 0.5 || mbps > 100) {
      setError(true);
      return;
    }
    setError(false);
    const next = Math.round(mbps * 1000);
    if (next !== kbps) onChange(next);
  };
  return (
    <label className="field">
      <span className="lab">
        Video bitrate
        {error ? <small className="err">0.5 to 100 Mbit/s</small> : <small>About {formatBytes(((kbps + 128) * 1000 * 60) / 8)} per minute, with audio</small>}
      </span>
      <input
        className="num"
        inputMode="decimal"
        value={text}
        aria-invalid={error}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "Escape") {
            setText(shown);
            setError(false);
          }
        }}
      />
      <span className="unit">Mbit/s</span>
    </label>
  );
}

export function EncodeSettings() {
  const store = useStore();
  const api = useApi();
  const { encode } = useLibrary().settings;
  const [encoders, setEncoders] = useState<Partial<Record<VideoCodec, string>> | "checking" | "failed">("checking");
  const set = (change: Partial<typeof encode>): void => store.updateSettings({ encode: { ...encode, ...change } });

  // the first call tries each encoder on a few frames (a second or so); main's worker remembers the answer
  useEffect(() => {
    if (!encode.enabled) return;
    let live = true;
    api.encoders().then((found) => live && setEncoders(found), () => live && setEncoders("failed"));
    return () => {
      live = false;
    };
  }, [encode.enabled]);

  const known = typeof encoders === "object" ? encoders : null;
  const chosen = known?.[encode.codec];
  return (
    <div className="settings">
      <div className="group">
        <h3>Re-encode</h3>
        <label className="field check">
          <input type="checkbox" checked={encode.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
          <span className="lab">
            Re-encode to save space
            <small>Slower, and loses a little quality. Off, flights are copied exactly as recorded.</small>
          </span>
        </label>
        {encode.enabled ? (
          <div className="encode">
            <div className="field">
              <span className="lab">Codec</span>
              <div className="segmented" role="group" aria-label="Codec">
                {VIDEO_CODECS.map((c) => (
                  <button
                    type="button"
                    key={c}
                    aria-pressed={encode.codec === c}
                    disabled={known !== null && known[c] === undefined}
                    title={known !== null && known[c] === undefined ? `No ${CODEC_LABEL[c]} encoder works on this machine` : CODEC_HINT[c]}
                    onClick={() => set({ codec: c })}
                  >
                    {CODEC_LABEL[c]}
                  </button>
                ))}
              </div>
            </div>
            <p className={`hint${known !== null && !chosen ? " err" : ""}`}>
              {encoders === "checking"
                ? "Checking which encoders work on this machine…"
                : encoders === "failed"
                  ? "Could not check the encoders; saving will say if the codec cannot be used."
                  : chosen
                    ? `${CODEC_HINT[encode.codec]} Encoder: ${encoderName(chosen)}.`
                    : `No ${CODEC_LABEL[encode.codec]} encoder works on this machine; choose another codec.`}
            </p>
            <div className="field">
              <span className="lab">Height, at most</span>
              <div className="segmented" role="group" aria-label="Height, at most">
                {HEIGHTS.map((h) => (
                  <button type="button" key={h ?? "source"} aria-pressed={encode.maxHeight === h} onClick={() => set({ maxHeight: h })}>
                    {h === null ? "Source" : `${h}p`}
                  </button>
                ))}
              </div>
            </div>
            <MbpsField kbps={encode.videoKbps} onChange={(videoKbps) => set({ videoKbps })} />
            <p className="hint">Saved as MP4 with AAC audio. Never scaled up; cuts start on the exact frame.</p>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** What the top bar's button says: "Re-encode: off" or "Re-encode: AV1 · 480p". */
export function encodeSummary(e: { enabled: boolean; codec: VideoCodec; maxHeight: number | null }): string {
  return e.enabled ? `Re-encode: ${CODEC_LABEL[e.codec]}${e.maxHeight !== null ? ` · ${e.maxHeight}p` : ""}` : "Re-encode: off";
}

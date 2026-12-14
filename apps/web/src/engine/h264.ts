/**
 * What WebCodecs needs to know about an H.264 or HEVC stream and cannot be trusted to find itself:
 * the codec string, and (H.264) the colour range and matrix from the SPS. Chrome's
 * VideoFrame.colorSpace said "limited BT.709" for a full-range BT.601 stream (docs/agents/media.md).
 */
import type { ColorInfo } from "./color.js";

/** The first SPS in an avcC record (MP4's H.264 extradata). */
export function spsFromAvcC(avcC: Uint8Array): Uint8Array {
  if (avcC[0] !== 1 || avcC.length < 8) throw new Error("not an avcC record");
  const count = (avcC[5] as number) & 0x1f;
  if (count === 0) throw new Error("the avcC record has no SPS");
  const length = ((avcC[6] as number) << 8) | (avcC[7] as number);
  return avcC.subarray(8, 8 + length);
}

/** The first SPS NAL unit in Annex B data (start codes): AVI and MPEG-TS keyframes carry it in band. */
export function spsFromAnnexB(data: Uint8Array): Uint8Array | null {
  for (const nal of annexBUnits(data)) if (((nal[0] as number) & 0x1f) === 7) return nal;
  return null;
}

/** True when `extradata` is an avcC/hvcC record (MP4) rather than Annex B (start codes). */
export const isLengthPrefixed = (extradata: Uint8Array | undefined): extradata is Uint8Array => extradata !== undefined && extradata.length > 0 && extradata[0] === 1;

function* annexBUnits(data: Uint8Array): Generator<Uint8Array> {
  let start = -1;
  for (let i = 0; i + 2 < data.length; i++) {
    if (data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 1) {
      if (start >= 0) yield data.subarray(start, i > 0 && data[i - 1] === 0 ? i - 1 : i);
      start = i + 3;
      i += 2;
    }
  }
  if (start >= 0 && start < data.length) yield data.subarray(start);
}

/** `avc1.PPCCLL`: profile, constraint flags and level, from the SPS's first three bytes. */
export function avcCodecString(sps: Uint8Array): string {
  const hex = (b: number | undefined): string => (b ?? 0).toString(16).padStart(2, "0");
  return `avc1.${hex(sps[1])}${hex(sps[2])}${hex(sps[3])}`;
}

/** `hvc1.…` from an hvcC record (ISO/IEC 14496-15, annex E). */
export function hevcCodecString(hvcC: Uint8Array): string {
  const b1 = hvcC[1] ?? 0;
  const space = ["", "A", "B", "C"][b1 >> 6] ?? "";
  const tier = (b1 & 0x20) !== 0 ? "H" : "L";
  const profile = b1 & 0x1f;
  let compat = 0;
  for (let i = 0; i < 4; i++) compat = (compat << 8) | (hvcC[2 + i] ?? 0);
  // the compatibility flags in reverse bit order
  let reversed = 0;
  for (let i = 0; i < 32; i++) if ((compat >>> i) & 1) reversed |= 1 << (31 - i);
  const constraints = [...hvcC.subarray(6, 12)];
  while (constraints.length > 0 && constraints.at(-1) === 0) constraints.pop();
  const level = hvcC[12] ?? 0;
  return [`hvc1`, `${space}${profile}`, (reversed >>> 0).toString(16).toUpperCase(), `${tier}${level}`, ...constraints.map((c) => c.toString(16).toUpperCase())].join(".");
}

/**
 * The colour range and matrix the SPS's VUI declares; without them, limited range and BT.601, which
 * is what FFmpeg's scaler assumes too. Only BT.709 (matrix 1) changes the matrix.
 */
export function h264Color(sps: Uint8Array): ColorInfo {
  const r = new Bits(unescape(sps.subarray(1)));
  const profile = r.u(8);
  r.u(16); // constraint flags, level
  r.ue(); // seq_parameter_set_id
  if ([100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135].includes(profile)) {
    const chroma = r.ue();
    if (chroma === 3) r.u(1);
    r.ue(); // bit depth luma
    r.ue(); // bit depth chroma
    r.u(1);
    if (r.u(1)) for (let i = 0; i < (chroma === 3 ? 12 : 8); i++) if (r.u(1)) skipScalingList(r, i < 6 ? 16 : 64);
  }
  r.ue(); // log2_max_frame_num
  const pocType = r.ue();
  if (pocType === 0) r.ue();
  else if (pocType === 1) {
    r.u(1);
    r.se();
    r.se();
    const cycle = r.ue();
    for (let i = 0; i < cycle; i++) r.se();
  }
  r.ue(); // max_num_ref_frames
  r.u(1);
  r.ue(); // width in macroblocks
  r.ue(); // height in map units
  if (!r.u(1)) r.u(1); // frame_mbs_only, then mb_adaptive_frame_field
  r.u(1); // direct_8x8_inference
  if (r.u(1)) for (let i = 0; i < 4; i++) r.ue(); // cropping
  const plain: ColorInfo = { fullRange: false, matrix: "bt601" };
  if (!r.u(1)) return plain; // no VUI
  if (r.u(1) && r.u(8) === 255) r.u(32); // aspect ratio, extended SAR
  if (r.u(1)) r.u(1); // overscan
  if (!r.u(1)) return plain; // no video signal type
  r.u(3); // video_format
  const fullRange = r.u(1) === 1;
  if (!r.u(1)) return { fullRange, matrix: "bt601" };
  r.u(16); // primaries, transfer
  return { fullRange, matrix: r.u(8) === 1 ? "bt709" : "bt601" };
}

function skipScalingList(r: Bits, size: number): void {
  let last = 8;
  let next = 8;
  for (let j = 0; j < size; j++) {
    if (next !== 0) next = (last + r.se() + 256) % 256;
    last = next === 0 ? last : next;
  }
}

/** The RBSP: emulation prevention bytes (00 00 03) removed. */
function unescape(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < data.length; i++) {
    if (i >= 2 && data[i] === 3 && data[i - 1] === 0 && data[i - 2] === 0) continue;
    out.push(data[i] as number);
  }
  return Uint8Array.from(out);
}

class Bits {
  private pos = 0;
  constructor(private readonly data: Uint8Array) {}
  u(n: number): number {
    let v = 0;
    for (let i = 0; i < n; i++) {
      const byte = this.data[this.pos >> 3];
      if (byte === undefined) throw new Error("the SPS ended early");
      v = v * 2 + ((byte >> (7 - (this.pos & 7))) & 1);
      this.pos++;
    }
    return v;
  }
  ue(): number {
    let zeros = 0;
    while (this.u(1) === 0) if (++zeros > 31) throw new Error("bad Exp-Golomb code in the SPS");
    return 2 ** zeros - 1 + this.u(zeros);
  }
  se(): number {
    const k = this.ue();
    return k % 2 === 1 ? (k + 1) / 2 : -k / 2;
  }
}

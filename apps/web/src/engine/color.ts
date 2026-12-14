/**
 * Decoded YUV to the RGB24 frames the core wants (CLS-01), in our own code: the browser's canvas
 * conversion was up to 20 levels off FFmpeg's (docs/agents/media.md). The desktop asks FFmpeg for
 * `scale=-2:H:flags=area -pix_fmt rgb24`; at the source's own size this gives the same pixels as
 * FFmpeg on x86, and close to them when it shrinks a larger source (color.test.ts says how close).
 */

/** How the stream says its YUV maps to RGB; read from the stream, never from VideoFrame.colorSpace. */
export interface ColorInfo {
  fullRange: boolean;
  matrix: "bt601" | "bt709";
}

export interface PlaneLayout {
  offset: number;
  stride: number;
}

/** Planar or semi-planar YUV, as VideoFrame.copyTo lays it out. */
export interface YuvImage {
  format: "I420" | "I422" | "I444" | "NV12";
  width: number;
  height: number;
  data: Uint8Array;
  /** One entry per plane: Y, U, V (NV12: Y, then interleaved UV). */
  layout: readonly PlaneLayout[];
}

export interface RgbImage {
  width: number;
  height: number;
  data: Uint8Array;
}

/** FFmpeg's `scale=-2:H`: the height asked for, the width keeping the aspect ratio, rounded to even. */
export function outputSize(width: number, height: number, toHeight: number): { width: number; height: number } {
  // av_rescale(H, W, h * 2) * 2: to nearest, then even
  return { width: Math.round((toHeight * width) / (height * 2)) * 2, height: toHeight };
}

/** RGB24 at `toHeight` (width per `outputSize`), from one decoded frame. */
export function toRgb(image: YuvImage, color: ColorInfo, toHeight: number): RgbImage {
  const planes = densePlanes(image);
  const size = outputSize(image.width, image.height, toHeight);
  if (size.width === image.width && size.height === image.height) return { ...size, data: convert(planes, size.width, size.height, color) };
  // swscale's order: luma to the output size, chroma to half its width at full height, then convert
  const half = size.width / 2;
  return {
    ...size,
    data: convert(
      {
        y: scaleArea(planes.y, image.width, image.height, size.width, size.height),
        u: scaleArea(planes.u, planes.cw, planes.ch, half, size.height),
        v: scaleArea(planes.v, planes.cw, planes.ch, half, size.height),
        cw: half,
        ch: size.height,
      },
      size.width,
      size.height,
      color,
    ),
  };
}

interface Planes {
  y: Uint8Array;
  u: Uint8Array;
  v: Uint8Array;
  /** Chroma plane size. */
  cw: number;
  ch: number;
}

/** The three planes without row padding, NV12's interleaved chroma split. */
function densePlanes(image: YuvImage): Planes {
  const { width, height, data, format, layout } = image;
  const cw = format === "I444" ? width : Math.ceil(width / 2);
  const ch = format === "I420" || format === "NV12" ? Math.ceil(height / 2) : height;
  const [py, pu, pv] = layout;
  if (!py || !pu || (format !== "NV12" && !pv)) throw new Error(`a ${format} frame needs ${format === "NV12" ? 2 : 3} planes`);
  const plane = (p: PlaneLayout, w: number, h: number): Uint8Array => {
    if (p.stride === w) return data.subarray(p.offset, p.offset + w * h);
    const out = new Uint8Array(w * h);
    for (let r = 0; r < h; r++) out.set(data.subarray(p.offset + r * p.stride, p.offset + r * p.stride + w), r * w);
    return out;
  };
  if (format !== "NV12") return { y: plane(py, width, height), u: plane(pu, cw, ch), v: plane(pv as PlaneLayout, cw, ch), cw, ch };
  const u = new Uint8Array(cw * ch);
  const v = new Uint8Array(cw * ch);
  for (let r = 0; r < ch; r++) {
    for (let c = 0; c < cw; c++) {
      u[r * cw + c] = data[pu.offset + r * pu.stride + c * 2] as number;
      v[r * cw + c] = data[pu.offset + r * pu.stride + c * 2 + 1] as number;
    }
  }
  return { y: plane(py, width, height), u, v, cw, ch };
}

/** FFmpeg's ff_yuv2rgb_coeffs: crv, cbu, cgu, cgv in 16.16 fixed point (limited range). */
const COEFFS = { bt601: [104597, 132201, 25675, 53279], bt709: [117489, 138438, 13975, 34925] } as const;

/**
 * swscale's x86 yuv2rgb: 13-bit coefficients, pmulhw (16x16 bits, high half, floor), saturating
 * pack. Matched pixel for pixel in color.test.ts; the textbook float formula was up to 3 levels off.
 */
function coefficients(color: ColorInfo): { y: number; yOffset: number; vr: number; ub: number; ug: number; vg: number } {
  const [r, b, gu, gv] = COEFFS[color.matrix];
  let crv: number = r;
  let cbu: number = b;
  let cgu: number = -gu;
  let cgv: number = -gv;
  let cy = 1 << 16;
  let oy = 0;
  if (color.fullRange) {
    crv = Math.trunc((crv * 224) / 255);
    cbu = Math.trunc((cbu * 224) / 255);
    cgu = Math.trunc((cgu * 224) / 255);
    cgv = Math.trunc((cgv * 224) / 255);
  } else {
    cy = Math.floor((cy * 255) / 219);
    oy = 16 << 16;
  }
  // roundToInt16 of a 16.16 value: coefficients times 1 << 13, the offset times 1 << 3
  const q = (x: number, scale: number): number => Math.floor((x * scale + 32768) / 65536);
  return { y: q(cy, 8192), yOffset: q(oy, 8), vr: q(crv, 8192), ub: q(cbu, 8192), ug: q(cgu, 8192), vg: q(cgv, 8192) };
}

/** Chroma is used as is for each pair of pixels (and, for 4:2:0, pair of rows): no interpolation, as swscale. */
function convert(p: Planes, width: number, height: number, color: ColorInfo): Uint8Array {
  const k = coefficients(color);
  const out = new Uint8Array(width * height * 3);
  const rowShift = p.ch < height ? 1 : 0;
  const colShift = p.cw < width ? 1 : 0;
  for (let y = 0; y < height; y++) {
    const crow = (y >> rowShift) * p.cw;
    for (let x = 0; x < width; x++) {
      const c = crow + (x >> colShift);
      const l = (((p.y[y * width + x] as number) * 8 - k.yOffset) * k.y) >> 16;
      const u = (p.u[c] as number) * 8 - 1024;
      const v = (p.v[c] as number) * 8 - 1024;
      const o = (y * width + x) * 3;
      out[o] = sat(l + ((v * k.vr) >> 16));
      out[o + 1] = sat(l + ((u * k.ug) >> 16) + ((v * k.vg) >> 16));
      out[o + 2] = sat(l + ((u * k.ub) >> 16));
    }
  }
  return out;
}

const sat = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : v);

/** `flags=area` when shrinking one plane: each output sample is the area-weighted mean of the input it covers. */
function scaleArea(src: Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8Array {
  // a scan converts hundreds of frames of one size: flat typed arrays, made once per size
  const xs = weights(sw, dw);
  const ys = weights(sh, dh);
  const out = new Uint8Array(dw * dh);
  const row = new Float64Array(dw);
  const { first: xFirst, count: xCount, share: xShare, span: xSpan } = xs;
  for (let dy = 0; dy < dh; dy++) {
    row.fill(0);
    const yEnd = (ys.count[dy] as number) + dy * ys.span;
    for (let j = dy * ys.span; j < yEnd; j++) {
      const base = ((ys.first[dy] as number) + j - dy * ys.span) * sw;
      const wy = ys.share[j] as number;
      for (let dx = 0; dx < dw; dx++) {
        // the same sums in the same order as the plain area mean, so the same pixels
        let sum = 0;
        const at = base + (xFirst[dx] as number);
        const k0 = dx * xSpan;
        const n = xCount[dx] as number;
        for (let k = 0; k < n; k++) sum += (xShare[k0 + k] as number) * (src[at + k] as number);
        row[dx] = (row[dx] as number) + wy * sum;
      }
    }
    for (let dx = 0; dx < dw; dx++) out[dy * dw + dx] = sat(Math.round(row[dx] as number));
  }
  return out;
}

/** For each output index `d`: inputs `first[d]` … `first[d] + count[d] - 1`, their shares at `share[d * span + k]` (summing to 1). */
interface AreaWeights {
  first: Int32Array;
  count: Int32Array;
  share: Float64Array;
  span: number;
}

const weightCache = new Map<string, AreaWeights>();

function weights(from: number, to: number): AreaWeights {
  const key = `${from}>${to}`;
  const known = weightCache.get(key);
  if (known) return known;
  const scale = from / to;
  const span = Math.ceil(scale) + 1;
  const made: AreaWeights = { first: new Int32Array(to), count: new Int32Array(to), share: new Float64Array(to * span), span };
  for (let d = 0; d < to; d++) {
    const start = d * scale;
    const end = start + scale;
    let n = 0;
    for (let s = Math.floor(start); s < Math.min(from, Math.ceil(end)); s++) {
      const cover = Math.min(end, s + 1) - Math.max(start, s);
      if (cover <= 0) continue;
      if (n === 0) made.first[d] = s;
      made.share[d * span + n] = cover / scale;
      n++;
    }
    made.count[d] = n;
  }
  weightCache.set(key, made);
  return made;
}

/** RGBX or BGRX (a decoder that gives no YUV) to RGB24 at `toHeight`, shrunk by area like `toRgb`. */
export function rgbxToRgb(data: Uint8Array, width: number, height: number, order: "RGBX" | "BGRX", toHeight: number): RgbImage {
  const size = outputSize(width, height, toHeight);
  const channels = [new Uint8Array(width * height), new Uint8Array(width * height), new Uint8Array(width * height)] as const;
  const [r, g, b] = order === "RGBX" ? [0, 1, 2] : [2, 1, 0];
  for (let i = 0; i < width * height; i++) {
    channels[0][i] = data[i * 4 + r] as number;
    channels[1][i] = data[i * 4 + g] as number;
    channels[2][i] = data[i * 4 + b] as number;
  }
  const same = size.width === width && size.height === height;
  const scaled = channels.map((c) => (same ? c : scaleArea(c, width, height, size.width, size.height)));
  const out = new Uint8Array(size.width * size.height * 3);
  for (let i = 0; i < size.width * size.height; i++) {
    out[i * 3] = scaled[0]?.[i] as number;
    out[i * 3 + 1] = scaled[1]?.[i] as number;
    out[i * 3 + 2] = scaled[2]?.[i] as number;
  }
  return { ...size, data: out };
}

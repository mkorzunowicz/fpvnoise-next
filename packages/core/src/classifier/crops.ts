/**
 * Stage 2 input (CLS-03, CLS-04): three 224x224 crops of the 480 px high frame, left, centre and
 * right, vertically centred, native pixels (no resize), ImageNet-normalised, NCHW.
 * tools/training/fpvtrain/crops.py is the same rule; crops-golden.json keeps the two equal (CLS-12).
 */
import type { RgbFrame, Tensor } from "../ports.js";

export const CROP_SIZE = 224;
export const CROP_FRAME_HEIGHT = 480;
const MEAN = [0.485, 0.456, 0.406] as const;
const STD = [0.229, 0.224, 0.225] as const;

/** Left edges of the three crops. */
function cropLefts(width: number): [number, number, number] {
  return [0, Math.floor((width - CROP_SIZE) / 2), width - CROP_SIZE];
}

export function cropTensor(frame: RgbFrame): Tensor {
  const { width, height, data } = frame;
  if (height !== CROP_FRAME_HEIGHT || width < CROP_SIZE) {
    throw new RangeError(`stage 2 needs a frame ${CROP_FRAME_HEIGHT} px high and at least ${CROP_SIZE} wide, got ${width}x${height}`);
  }
  if (data.length !== width * height * 3) {
    throw new RangeError(`frame at ${frame.timeMs} ms is ${width}x${height} but has ${data.length} bytes`);
  }
  const top = Math.floor((height - CROP_SIZE) / 2);
  const plane = CROP_SIZE * CROP_SIZE;
  const out = new Float32Array(3 * 3 * plane);
  cropLefts(width).forEach((left, k) => {
    for (let c = 0; c < 3; c++) {
      // float32 steps, as numpy does: x / 255, then (x - mean) / std
      const mean = Math.fround(MEAN[c] as number);
      const std = Math.fround(STD[c] as number);
      const base = (k * 3 + c) * plane;
      for (let y = 0; y < CROP_SIZE; y++) {
        const row = ((top + y) * width + left) * 3 + c;
        for (let x = 0; x < CROP_SIZE; x++) {
          const v = Math.fround((data[row + x * 3] as number) / 255);
          out[base + y * CROP_SIZE + x] = Math.fround(Math.fround(v - mean) / std);
        }
      }
    }
  });
  return { dims: [3, 3, CROP_SIZE, CROP_SIZE], data: out };
}

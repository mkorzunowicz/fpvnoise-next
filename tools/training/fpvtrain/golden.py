"""Golden stage 1 verdicts (CLS-12): a bundle plus feature vectors and the verdict fpvtrain gives each.

The TypeScript core's test reads the same file, so the two evaluations cannot drift apart.
The features are made-up values in the ranges measured on real DVR frames, not taken from a video.
"""

import json
from pathlib import Path

import numpy as np
from PIL import Image

from . import crops, stage1

_BASE = {"lumaMean": 100.0, "lumaStd": 40.0, "lumaEntropy": 7.0}

CASES = [
    ("footage", {**_BASE, "laplacianRatio": 0.06, "temporalCorrelation": 0.95}),
    ("bright static", {**_BASE, "lumaStd": 56.1, "laplacianRatio": 1.68, "temporalCorrelation": 0.013}),
    # Orqa goggles repeat a frame of static under a cyan block when the signal is lost; the core
    # gives a frame whose next one repeats it exactly no correlation, so stage 2 decides
    ("frozen static under a no-signal band, for stage 2",
     {**_BASE, "lumaMean": 148.5, "lumaStd": 68.8, "lumaEntropy": 3.85, "laplacianRatio": 0.42,
      "temporalCorrelation": None}),
    ("flat screen", {**_BASE, "lumaStd": 0.0, "lumaEntropy": 0.0, "laplacianRatio": 0.0, "temporalCorrelation": 1.0}),
    ("dark screen with faint grain",
     {**_BASE, "lumaMean": 3.0, "lumaStd": 0.05, "lumaEntropy": 0.3, "laplacianRatio": 0.4, "temporalCorrelation": 0.1}),
    ("fast motion, for stage 2", {**_BASE, "laplacianRatio": 0.4, "temporalCorrelation": 0.2}),
    ("no next frame, for stage 2", {**_BASE, "laplacianRatio": 0.06, "temporalCorrelation": None}),
]


def write(bundle_file, out):
    bundle = json.loads(Path(bundle_file).read_text())
    cases = []
    for name, features in CASES:
        label, p = stage1.verdict(bundle, features)
        cases.append({"name": name, "features": features, "label": label, "pNoise": p})
    fixture = {
        "note": "Written by `python -m fpvtrain golden-stage1` (tools/training). The core and fpvtrain "
                "must both reproduce these verdicts (CLS-12).",
        "bundle": bundle,
        "cases": cases,
    }
    Path(out).write_text(json.dumps(fixture, indent=2) + "\n")


#: A frame both sides can rebuild from a formula, so the fixture holds no pixels.
CROP_FRAME = {"width": 640, "height": 480, "formula": "(x * 7 + y * 13 + c * 61) % 256"}
#: Positions (crop, channel, row, column) whose values the fixture records exactly.
CROP_PROBES = [(0, 0, 0, 0), (0, 2, 223, 223), (1, 1, 100, 7), (2, 0, 0, 223), (2, 2, 223, 0), (1, 0, 112, 112)]


def _crop_frame():
    w, h = CROP_FRAME["width"], CROP_FRAME["height"]
    y, x, c = np.meshgrid(np.arange(h), np.arange(w), np.arange(3), indexing="ij")
    return Image.fromarray(((x * 7 + y * 13 + c * 61) % 256).astype(np.uint8))


def crops_fixture():
    """CLS-03: the crops of CROP_FRAME, as sums per crop and channel plus exact probe values."""
    t = crops.tensor(_crop_frame()).astype(np.float64)
    return {
        "note": "Written by `python -m fpvtrain golden-crops` (tools/training). The core's cropTensor must "
                "reproduce it (CLS-03, CLS-12).",
        "frame": CROP_FRAME,
        "shape": list(t.shape),
        "sums": [[round(float(t[k, ch].sum()), 3) for ch in range(3)] for k in range(3)],
        "probes": [{"at": list(p), "value": round(float(t[p]), 6)} for p in CROP_PROBES],
    }


def write_crops(out):
    Path(out).write_text(json.dumps(crops_fixture(), indent=2) + "\n")


def runner_fixture(out_dir):
    """A tiny model with stage 2's input and output (crops in, softmax over 4 classes out), and the
    probabilities Python's onnxruntime gives for the CROP_FRAME crops. Each CnnRunner must match them."""
    import onnx
    import onnxruntime as ort
    from onnx import TensorProto, helper

    rng = np.random.default_rng(0)
    weights = rng.normal(0, 1, (3, 4)).astype(np.float32)
    bias = np.array([0.1, -0.2, 0.3, 0.0], dtype=np.float32)
    graph = helper.make_graph(
        [
            helper.make_node("GlobalAveragePool", ["crops"], ["pooled"]),
            helper.make_node("Flatten", ["pooled"], ["flat"]),
            helper.make_node("Gemm", ["flat", "w", "b"], ["logits"]),
            helper.make_node("Softmax", ["logits"], ["probs"], axis=1),
        ],
        "runner-golden",
        [helper.make_tensor_value_info("crops", TensorProto.FLOAT, ["n", 3, crops.SIZE, crops.SIZE])],
        [helper.make_tensor_value_info("probs", TensorProto.FLOAT, ["n", 4])],
        [helper.make_tensor("w", TensorProto.FLOAT, [3, 4], weights.flatten()), helper.make_tensor("b", TensorProto.FLOAT, [4], bias)],
    )
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 18)], ir_version=8)
    onnx.checker.check_model(model)
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "runner-golden.onnx").write_bytes(model.SerializeToString())
    probs = ort.InferenceSession(str(out_dir / "runner-golden.onnx")).run(None, {"crops": crops.tensor(_crop_frame())})[0]
    fixture = {
        "note": "Written by `python -m fpvtrain golden-runner` (tools/training): runner-golden.onnx and what "
                "Python's onnxruntime returns for the crops of the crops-golden frame (CLS-12).",
        "frame": CROP_FRAME,
        "probs": [[round(float(v), 7) for v in row] for row in probs],
    }
    (out_dir / "runner-golden.json").write_text(json.dumps(fixture, indent=2) + "\n")

"""Golden stage 1 verdicts (CLS-12): a bundle plus feature vectors and the verdict fpvtrain gives each.

The TypeScript core's test reads the same file, so the two evaluations cannot drift apart.
The features are made-up values in the ranges measured on real DVR frames, not taken from a video.
"""

import json
from pathlib import Path

from . import stage1

_BASE = {"lumaMean": 100.0, "lumaStd": 40.0, "lumaEntropy": 7.0}

CASES = [
    ("footage", {**_BASE, "laplacianRatio": 0.06, "temporalCorrelation": 0.95}),
    ("bright static", {**_BASE, "lumaStd": 56.1, "laplacianRatio": 1.68, "temporalCorrelation": 0.013}),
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

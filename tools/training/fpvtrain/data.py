"""Reads a reviewed dataset written by tools/dataset (samples.jsonl) and turns it into arrays.

The stage 1 features were computed by the TypeScript core at extract time, so they are read here,
not recomputed: one definition of each feature (CLS-04; the golden fixtures check it, CLS-12).
"""

import json
from pathlib import Path

import numpy as np

#: Feature order and transform; the bundle records both so the core can apply them (CLS-05).
#: Detail and brightness spread span two orders of magnitude, so they are compared on a log scale.
FEATURES = {
    "lumaMean": "identity",
    "lumaStd": "log",
    "lumaEntropy": "identity",
    "laplacianRatio": "log",
    "temporalCorrelation": "identity",
}
LOG_EPS = 1e-3

CUT = ("noise", "blank")
#: DS-06: the label is uncertain this close to a boundary, so training skips those frames.
BOUNDARY_MS = 5_000


def load(dataset):
    lines = (Path(dataset) / "samples.jsonl").read_text(encoding="utf-8").splitlines()
    return [json.loads(line) for line in lines if line.strip()]


def split(rows, name):
    return [r for r in rows if r["split"] == name]


def for_training(rows):
    """DS-06: drop unreviewed frames within 5 s of a label boundary, where a range label may be wrong.

    A reviewed frame's label was checked by a person, so it stays: most noise runs in DVR footage
    are shorter than 10 s, and the margin would otherwise drop nearly every noise and blank frame.
    """
    return [
        r for r in rows
        if r.get("reviewed") or r["boundaryMs"] is None or r["boundaryMs"] >= BOUNDARY_MS
    ]


def targets(rows):
    """1 = cut (noise, blank), 0 = kept (clean, breakup)."""
    return np.array([1 if r["label"] in CUT else 0 for r in rows], dtype=int)


def transform(features):
    """One feature dict -> the model's input vector, before scaling. None if a feature is missing."""
    values = []
    for name, kind in FEATURES.items():
        x = features.get(name)
        if x is None:
            return None
        values.append(np.log(x + LOG_EPS) if kind == "log" else float(x))
    return np.array(values)


def matrix(rows):
    vectors = [transform(r["features"]) for r in rows]
    missing = [r["id"] for r, v in zip(rows, vectors) if v is None]
    if missing:
        raise ValueError(f"{len(missing)} samples miss a stage 1 feature, e.g. {missing[0]}")
    return np.vstack(vectors)

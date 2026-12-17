"""Stage 1: logistic regression over the frame features, exported as JSON (DS-07, CLS-05, CLS-06).

pNoise above highThreshold is cut (blank if the luma spread is below blankLumaStd, else noise),
below lowThreshold is clean, anything between goes to stage 2. The thresholds come from
out-of-fold predictions grouped by video, so they are set on frames the model did not train on.
"""

import math

import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import GroupKFold

from . import data

FOLDS = 5
#: Share of cut frames stage 1 may call clean; DS-10 puts lost flight time first, so the high
#: threshold allows no kept frame to be cut on the out-of-fold predictions.
MAX_KEPT_NOISE = 0.01


def _fit(x, y):
    mean = x.mean(axis=0)
    scale = x.std(axis=0)
    scale[scale == 0] = 1.0
    model = LogisticRegression(C=1.0, max_iter=1000).fit((x - mean) / scale, y)
    return mean, scale, model


def _predict(fitted, x):
    mean, scale, model = fitted
    return model.predict_proba((x - mean) / scale)[:, 1]


def out_of_fold(rows):
    """pNoise for each row from a model that never saw the row's video (DS-04)."""
    x, y = data.matrix(rows), data.targets(rows)
    groups = [r["videoId"] for r in rows]
    folds = min(FOLDS, len(set(groups)))
    p = np.zeros(len(rows))
    for train, held in GroupKFold(n_splits=folds).split(x, y, groups):
        p[held] = _predict(_fit(x[train], y[train]), x[held])
    return p


def choose_thresholds(p, y, max_kept_noise=MAX_KEPT_NOISE):
    """highThreshold: above every kept frame (DS-10). lowThreshold: at most max_kept_noise of cut frames below it."""
    p, y = np.asarray(p, dtype=float), np.asarray(y)
    kept, cut = np.sort(p[y == 0]), np.sort(p[y == 1])
    high = float(kept[-1]) if len(kept) else 0.5
    low = float(cut[int(math.floor(max_kept_noise * len(cut)))]) if len(cut) else 0.5
    if low > high:  # the classes separate: one threshold halfway
        low = high = (low + high) / 2
    return low, high


def choose_blank_std(rows):
    """CLS-06: among cut frames, the luma spread that best tells blank from noise."""
    cut = [r for r in rows if r["label"] in data.CUT]
    std = np.array([r["features"]["lumaStd"] for r in cut])
    blank = np.array([r["label"] == "blank" for r in cut])
    if not blank.any():
        return 0.0
    values = np.unique(std)
    candidates = (values[:-1] + values[1:]) / 2 if len(values) > 1 else values
    accuracy = [((std < t) == blank).mean() for t in candidates]
    return float(candidates[int(np.argmax(accuracy))])


def train(rows, version, max_kept_noise=MAX_KEPT_NOISE):
    """Fits on the given (train + val) rows and returns the bundle as a JSON-ready dict."""
    # a frame missing a feature (no next frame, or a frozen one) is never decided by stage 1: stage 2's
    rows = [r for r in data.for_training(rows) if data.transform(r["features"]) is not None]
    y = data.targets(rows)
    low, high = choose_thresholds(out_of_fold(rows), y, max_kept_noise)
    mean, scale, model = _fit(data.matrix(rows), y)
    return {
        "version": version,
        "kind": "logistic-regression",
        "features": [
            {"name": name, "transform": kind, "mean": float(m), "scale": float(s), "weight": float(w)}
            for (name, kind), m, s, w in zip(data.FEATURES.items(), mean, scale, model.coef_[0])
        ],
        "logEpsilon": data.LOG_EPS,
        "intercept": float(model.intercept_[0]),
        "lowThreshold": low,
        "highThreshold": high,
        "blankLumaStd": choose_blank_std(rows),
        "onMissingFeature": "unsure",
        "training": {
            "samples": len(rows),
            "videos": len({r["videoId"] for r in rows}),
            "folds": FOLDS,
            "maxKeptNoise": max_kept_noise,
            "boundaryMs": data.BOUNDARY_MS,
        },
    }


def verdict(bundle, features):
    """(label, pNoise) from the bundle alone: what the TypeScript core will compute (CLS-05, CLS-06)."""
    z = bundle["intercept"]
    for f in bundle["features"]:
        x = features.get(f["name"])
        if x is None:
            return "unsure", None
        if f["transform"] == "log":
            x = math.log(x + bundle["logEpsilon"])
        z += f["weight"] * (x - f["mean"]) / f["scale"]
    p = 1 / (1 + math.exp(-z))
    if p > bundle["highThreshold"]:
        return ("blank" if features["lumaStd"] < bundle["blankLumaStd"] else "noise"), p
    if p < bundle["lowThreshold"]:
        return "clean", p
    return "unsure", p

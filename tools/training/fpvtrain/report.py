"""Per-device scores on the test set (DS-09, DS-10), stage 1 against the pre-label heuristic.

Counts are frames, not seconds: lost flight time in seconds needs reviewed time ranges per test
video, and the review page reviews sampled frames. Read "wronglyCut" as the lost-flight-time proxy
and "keptNoise" as the kept-noise proxy.
"""

from . import data, stage1


def _score(rows, verdicts):
    kept = [r["label"] not in data.CUT for r in rows]
    cut_by_stage1 = [v in data.CUT for v in verdicts]
    return {
        "frames": len(rows),
        "kept": sum(kept),
        "cut": len(rows) - sum(kept),
        "wronglyCut": sum(k and c for k, c in zip(kept, cut_by_stage1)),
        "keptNoise": sum((not k) and v == "clean" for k, v in zip(kept, verdicts)),
        "unsure": sum(v == "unsure" for v in verdicts),
        # with no stage 2 (CLS-14) unsure frames are kept
        "keptNoiseStage1Only": sum((not k) and v in ("clean", "unsure") for k, v in zip(kept, verdicts)),
    }


def _heuristic(rows):
    return _score(rows, [r["prelabel"] for r in rows])


def _stage1(bundle, rows):
    return _score(rows, [stage1.verdict(bundle, r["features"])[0] for r in rows])


def build(bundle, rows):
    test = data.split(rows, "test")
    devices = sorted({r["device"] for r in test})

    def both(subset):
        return {"stage1": _stage1(bundle, subset), "heuristic": _heuristic(subset)}

    return {
        "version": bundle["version"],
        "test": {
            "all": both(test),
            "byDevice": {d: both([r for r in test if r["device"] == d]) for d in devices},
        },
    }


def markdown(report):
    lines = [
        f"# Stage 1 report: {report['version']}",
        "",
        "Test set, frames. Wrongly cut = kept footage (clean, breakup) the detector would cut: the "
        "lost-flight-time proxy, which matters most (DS-10). Kept noise = noise or blank called clean. "
        "Unsure frames go to stage 2; \"stage 1 only\" counts unsure noise as kept (CLS-14).",
        "",
        "| device | frames | kept / cut | wrongly cut | kept noise | unsure | kept noise, stage 1 only | heuristic: wrongly cut | heuristic: kept noise |",
        "|---|---|---|---|---|---|---|---|---|",
    ]
    rows = {**report["test"]["byDevice"], "**all**": report["test"]["all"]}
    for device, s in rows.items():
        a, h = s["stage1"], s["heuristic"]
        lines.append(
            f"| {device} | {a['frames']} | {a['kept']} / {a['cut']} | {a['wronglyCut']} | {a['keptNoise']} | "
            f"{a['unsure']} | {a['keptNoiseStage1Only']} | {h['wronglyCut']} | {h['keptNoise']} |"
        )
    return "\n".join(lines) + "\n"

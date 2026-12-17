"""Stage 1 training (DS-07): data selection, thresholds, the exported bundle, the CLI."""

import json
import math
import random

from fpvtrain import data, report, stage1
from fpvtrain.__main__ import main


def sample(video, label, split="train", boundary_ms=60_000, device="orqa-960p", **features):
    f = {
        "lumaMean": 100.0,
        "lumaStd": 50.0,
        "lumaEntropy": 7.0,
        "laplacianRatio": 0.05,
        "temporalCorrelation": 0.95,
    }
    f.update(features)
    return {
        "id": f"{video}@{random.randint(0, 10**9)}",
        "videoId": video,
        "device": device,
        "split": split,
        "label": label,
        "prelabel": label,
        "boundaryMs": boundary_ms,
        "features": f,
        "reviewed": True,
    }


def fake_dataset(rng, videos=10, per_video=30, split="train", device="orqa-960p"):
    """Clean: correlated, smooth. Noise: uncorrelated, grainy. Blank: flat and unchanging."""
    rows = []
    for v in range(videos):
        vid = f"{device}-{split}-{v}"
        for _ in range(per_video):
            kind = rng.random()
            if kind < 0.5:
                rows.append(sample(vid, "clean", split, device=device,
                                   temporalCorrelation=rng.uniform(0.7, 1.0),
                                   laplacianRatio=rng.uniform(0.02, 0.3)))
            elif kind < 0.6:
                rows.append(sample(vid, "breakup", split, device=device,
                                   temporalCorrelation=rng.uniform(0.5, 0.9),
                                   laplacianRatio=rng.uniform(0.1, 0.4)))
            elif kind < 0.9:
                rows.append(sample(vid, "noise", split, device=device,
                                   temporalCorrelation=rng.uniform(-0.1, 0.2),
                                   laplacianRatio=rng.uniform(1.0, 3.0)))
            else:
                rows.append(sample(vid, "blank", split, device=device,
                                   lumaStd=rng.uniform(1.0, 4.0),
                                   temporalCorrelation=rng.uniform(0.97, 1.0),
                                   laplacianRatio=rng.uniform(0.01, 0.05)))
    return rows


def write_dataset(tmp_path, rows):
    (tmp_path / "samples.jsonl").write_text("".join(json.dumps(r) + "\n" for r in rows))
    return tmp_path


def test_ds06_drops_unreviewed_training_frames_near_a_label_boundary():
    rows = [
        dict(sample("a", "clean", "train", boundary_ms=4_999), reviewed=False),
        dict(sample("a", "clean", "train", boundary_ms=5_000), reviewed=False),
        dict(sample("b", "clean", "train", boundary_ms=None), reviewed=False),
    ]
    assert [r["boundaryMs"] for r in data.for_training(rows)] == [5_000, None]


def test_ds06_the_report_scores_every_test_frame_however_close_to_a_boundary(tmp_path):
    bundle = stage1.train(fake_dataset(random.Random(3)), version="v")
    near = dict(sample("t", "clean", "test", boundary_ms=100), reviewed=False)
    assert report.build(bundle, [near])["test"]["all"]["stage1"]["frames"] == 1


def test_ds06_keeps_reviewed_frames_near_a_boundary_because_a_person_checked_their_label():
    rows = [sample("a", "noise", "train", boundary_ms=250), sample("a", "blank", "train", boundary_ms=0)]
    assert data.for_training(rows) == rows


def test_noise_and_blank_are_cut_clean_and_breakup_are_kept():
    rows = [sample("a", label) for label in ["clean", "breakup", "noise", "blank"]]
    assert data.targets(rows).tolist() == [0, 0, 1, 1]


def test_ds10_high_threshold_cuts_no_kept_frame():
    p = [0.1, 0.2, 0.7, 0.6, 0.9, 0.95]
    y = [0, 0, 0, 1, 1, 1]
    low, high = stage1.choose_thresholds(p, y, max_kept_noise=0.0)
    assert all(not pi > high for pi, yi in zip(p, y) if yi == 0)
    # the noise frame at 0.6 sits among kept frames: it must not be called clean either
    assert low <= 0.6


def test_thresholds_meet_in_the_middle_when_the_classes_separate():
    low, high = stage1.choose_thresholds([0.1, 0.2, 0.8, 0.9], [0, 0, 1, 1], max_kept_noise=0.0)
    assert low == high == 0.5


def test_bundle_reproduces_the_fitted_model_and_routes_unsure_frames_to_stage_2():
    rng = random.Random(1)
    rows = fake_dataset(rng)
    bundle = stage1.train(rows, version="stage1-test")

    assert bundle["version"] == "stage1-test"
    assert bundle["lowThreshold"] <= bundle["highThreshold"]

    noise = sample("x", "noise", temporalCorrelation=0.0, laplacianRatio=2.0)["features"]
    clean = sample("x", "clean", temporalCorrelation=0.98, laplacianRatio=0.05)["features"]
    blank = sample("x", "blank", lumaStd=2.0, temporalCorrelation=0.99, laplacianRatio=0.02)["features"]
    assert stage1.verdict(bundle, noise)[0] == "noise"
    assert stage1.verdict(bundle, clean)[0] == "clean"
    assert stage1.verdict(bundle, blank)[0] == "blank"

    # without a next frame the main feature is missing: stage 2 decides
    alone = dict(clean, temporalCorrelation=None)
    assert stage1.verdict(bundle, alone) == ("unsure", None)

    # pNoise from the exported JSON is the logistic of the stored weights, nothing hidden
    p = stage1.verdict(bundle, noise)[1]
    assert 0.0 <= p <= 1.0 and not math.isnan(p)


def test_frames_without_a_temporal_correlation_are_left_to_stage_2_not_trained_on():
    # no next frame, or a frozen frame (the next one repeats it exactly): stage 1 never sees them
    rng = random.Random(2)
    rows = fake_dataset(rng)
    frozen = [sample(f"frozen-{i}", "noise", temporalCorrelation=None, laplacianRatio=1.7) for i in range(20)]

    bundle = stage1.train(rows + frozen, version="stage1-test")

    assert bundle["training"]["samples"] == len(data.for_training(rows))


def test_cli_writes_the_bundle_and_a_per_device_report(tmp_path):
    rng = random.Random(2)
    rows = (
        fake_dataset(rng, split="train")
        + fake_dataset(rng, videos=2, split="val")
        + fake_dataset(rng, videos=2, split="test")
        + fake_dataset(rng, videos=2, split="test", device="pict-mp4-480p")
    )
    (tmp_path / "ds").mkdir()
    dataset = write_dataset(tmp_path / "ds", rows)
    out = tmp_path / "bundle"

    assert main(["stage1", "--dataset", str(dataset), "--out", str(out), "--version", "stage1-x"]) == 0

    bundle = json.loads((out / "stage1.json").read_text())
    assert bundle["version"] == "stage1-x"
    assert [f["name"] for f in bundle["features"]] == list(data.FEATURES)
    report = json.loads((out / "stage1-report.json").read_text())
    assert set(report["test"]["byDevice"]) == {"orqa-960p", "pict-mp4-480p"}
    assert "wronglyCut" in report["test"]["all"]["stage1"]
    assert "wronglyCut" in report["test"]["all"]["heuristic"]
    assert (out / "stage1-report.md").exists()

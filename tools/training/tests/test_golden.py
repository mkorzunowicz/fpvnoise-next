"""CLS-12: the stage 1 verdicts shared with the TypeScript core (packages/core/src/classifier/fixtures)."""

import json
import math
from pathlib import Path

from fpvtrain import golden, stage1
from fpvtrain.__main__ import main

FIXTURE = Path(__file__).parents[3] / "packages/core/src/classifier/fixtures/stage1-golden.json"


def test_cls12_fpvtrain_reproduces_the_checked_in_stage1_verdicts():
    fixture = json.loads(FIXTURE.read_text())
    assert {c["label"] for c in fixture["cases"]} == {"clean", "unsure", "noise", "blank"}
    for case in fixture["cases"]:
        label, p = stage1.verdict(fixture["bundle"], case["features"])
        assert label == case["label"], case["name"]
        assert (p is None and case["pNoise"] is None) or math.isclose(p, case["pNoise"], rel_tol=1e-12)


def test_golden_stage1_writes_every_case_with_its_verdict(tmp_path):
    bundle = json.loads(FIXTURE.read_text())["bundle"]
    (tmp_path / "stage1.json").write_text(json.dumps(bundle))
    out = tmp_path / "golden.json"

    assert main(["golden-stage1", "--bundle", str(tmp_path / "stage1.json"), "--out", str(out)]) == 0

    written = json.loads(out.read_text())
    assert written["bundle"] == bundle
    assert [c["name"] for c in written["cases"]] == [name for name, _ in golden.CASES]


CROPS_FIXTURE = Path(__file__).parents[3] / "packages/core/src/classifier/fixtures/crops-golden.json"


def test_cls12_fpvtrain_reproduces_the_checked_in_crops():
    fixture = json.loads(CROPS_FIXTURE.read_text())
    assert golden.crops_fixture() == fixture

"""python -m fpvtrain stage1 --dataset <dir> --out <dir> --version <v>
   python -m fpvtrain stage2 --dataset <dir> --stage1 <stage1.json> --out <dir> --version <v>
   python -m fpvtrain golden-stage1 --bundle <stage1.json> --out <fixture.json>
   python -m fpvtrain golden-crops --out <fixture.json>
   python -m fpvtrain golden-runner --out <dir>
"""

import argparse
import json
import sys
from pathlib import Path

from . import data, golden, report, stage1


def run_stage1(args):
    rows = data.load(args.dataset)
    unreviewed = sum(not r.get("reviewed") for r in rows)
    if unreviewed:
        print(f"{unreviewed} samples are not reviewed yet; their labels are the heuristic's guesses", file=sys.stderr)
    fit_rows = [r for r in rows if r["split"] in ("train", "val")]
    bundle = stage1.train(fit_rows, version=args.version, max_kept_noise=args.max_kept_noise)
    scores = report.build(bundle, rows)

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    (out / "stage1.json").write_text(json.dumps(bundle, indent=2) + "\n")
    (out / "stage1-report.json").write_text(json.dumps(scores, indent=2) + "\n")
    (out / "stage1-report.md").write_text(report.markdown(scores))
    print(report.markdown(scores))
    return 0


def run_stage2(args):
    from . import stage2  # needs torch, which stage 1 does not

    stage2.run(args.dataset, args.stage1, args.out, args.version)
    return 0


def run_golden(args):
    golden.write(args.bundle, args.out)
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(prog="fpvtrain")
    commands = parser.add_subparsers(dest="command", required=True)
    s1 = commands.add_parser("stage1", help="fit stage 1 and export stage1.json (DS-07)")
    s1.add_argument("--dataset", required=True, help="a dataset folder written by tools/dataset")
    s1.add_argument("--out", required=True, help="the bundle folder to write")
    s1.add_argument("--version", required=True, help="detectorVersion part for stage 1 (CLS-11)")
    s1.add_argument("--max-kept-noise", type=float, default=stage1.MAX_KEPT_NOISE,
                    help="share of cut frames stage 1 may call clean")
    s2 = commands.add_parser("stage2", help="fine-tune the stage 2 CNN and export ONNX (DS-08)")
    s2.add_argument("--dataset", required=True, help="a dataset folder written by tools/dataset")
    s2.add_argument("--stage1", required=True, help="the stage1.json the detector pairs it with, for the report")
    s2.add_argument("--out", required=True, help="the bundle folder to write")
    s2.add_argument("--version", required=True, help="detectorVersion part for stage 2 (CLS-11)")
    g = commands.add_parser("golden-stage1", help="write the stage 1 verdicts the core must match (CLS-12)")
    g.add_argument("--bundle", required=True, help="a stage1.json")
    g.add_argument("--out", required=True, help="the fixture to write")
    gc = commands.add_parser("golden-crops", help="write the stage 2 crops the core must match (CLS-03, CLS-12)")
    gc.add_argument("--out", required=True, help="the fixture to write")
    gr = commands.add_parser("golden-runner", help="write a tiny ONNX model and the output every CnnRunner must match (CLS-12)")
    gr.add_argument("--out", required=True, help="the folder to write runner-golden.onnx and .json to")
    args = parser.parse_args(argv)
    return {"stage1": run_stage1, "stage2": run_stage2, "golden-stage1": run_golden,
            "golden-crops": lambda a: golden.write_crops(a.out) or 0,
            "golden-runner": lambda a: golden.runner_fixture(a.out) or 0}[args.command](args)


if __name__ == "__main__":
    raise SystemExit(main())

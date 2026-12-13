"""Stage 2: MobileNetV3-small fine-tuned on the reviewed frames, exported as ONNX (DS-08, CLS-07).

Inference averages the softmax over the three CLS-03 crops. A frame is cut when p(noise) + p(blank)
is above `cutThreshold`, chosen on val so that no kept frame is cut (DS-10), and never below 0.5.
"""

import hashlib
import json
import math
import time
from pathlib import Path

import numpy as np
import torch
from PIL import Image
from torch import nn
from torch.utils.data import DataLoader, Dataset
from torchvision.models import MobileNet_V3_Small_Weights, mobilenet_v3_small

from . import augment, crops, data, stage1

CLASSES = ("clean", "breakup", "noise", "blank")
CUT_INDEX = [CLASSES.index("noise"), CLASSES.index("blank")]
KEEP_INDEX = [CLASSES.index("clean"), CLASSES.index("breakup")]
WEIGHTS = MobileNet_V3_Small_Weights.IMAGENET1K_V1
SETTINGS = {"seed": 7, "epochs": 30, "batchSize": 64, "learningRate": 5e-4, "weightDecay": 1e-4, "labelSmoothing": 0.05}


def build_model(pretrained=True):
    model = mobilenet_v3_small(weights=WEIGHTS if pretrained else None)
    head = model.classifier[-1]
    model.classifier[-1] = nn.Linear(head.in_features, len(CLASSES))
    return model


class _Probs(nn.Module):
    """The exported graph: crops in, softmax out."""

    def __init__(self, model):
        super().__init__()
        self.model = model

    def forward(self, x):
        return torch.softmax(self.model(x), dim=1)


OPSET = 18


def export_onnx(model, path):
    """The torch.export-based exporter: the legacy TorchScript one (dynamo=False) produced graphs whose
    output did not depend on the input under torch 2.14, which only the parity check caught."""
    probs = _Probs(model.eval().cpu()).eval()
    dummy = torch.zeros(3, 3, crops.SIZE, crops.SIZE)
    torch.onnx.export(
        probs, (dummy,), str(path),
        input_names=["crops"], output_names=["probs"],
        dynamic_shapes={"x": {0: torch.export.Dim("n", min=1, max=1024)}},
        opset_version=OPSET, dynamo=True, external_data=False, verbose=False,
    )


def choose_cut_threshold(p_cut, kept):
    """DS-10: above every kept frame's p(cut), so stage 2 cuts no footage on val; at least 0.5."""
    p_cut, kept = np.asarray(p_cut), np.asarray(kept, dtype=bool)
    return float(max(0.5, p_cut[kept].max())) if kept.any() else 0.5


def decide(probs, cut_threshold):
    """Averaged class probabilities (n, 4) -> labels."""
    labels = []
    for p in np.asarray(probs):
        group = CUT_INDEX if p[CUT_INDEX].sum() > cut_threshold else KEEP_INDEX
        labels.append(CLASSES[max(group, key=lambda i: p[i])])
    return labels


class _Frames(Dataset):
    def __init__(self, dataset, rows, train, seed):
        self.dataset, self.rows, self.train, self.seed, self.epoch = Path(dataset), rows, train, seed, 0

    def __len__(self):
        return len(self.rows)

    def __getitem__(self, i):
        row = self.rows[i]
        image = Image.open(self.dataset / row["frames"][0]).convert("RGB")
        y = CLASSES.index(row["label"])
        if self.train:
            rng = np.random.default_rng((self.seed, self.epoch, i))
            return crops.normalise(np.asarray(augment.training_crop(image, rng))), y
        return crops.tensor(image), y


def _loader(ds, batch, shuffle, seed=0):
    g = torch.Generator().manual_seed(seed)
    return DataLoader(ds, batch_size=batch, shuffle=shuffle, generator=g, num_workers=4, persistent_workers=False)


@torch.no_grad()
def predict(model, dataset, rows, device):
    """Averaged softmax over the three crops, (n, 4)."""
    model.eval()
    out = []
    for x, _ in _loader(_Frames(dataset, rows, train=False, seed=0), 16, shuffle=False):
        n = x.shape[0]
        p = torch.softmax(model(x.reshape(n * 3, 3, crops.SIZE, crops.SIZE).to(device)), dim=1)
        out.append(p.reshape(n, 3, len(CLASSES)).mean(dim=1).cpu().numpy())
    return np.concatenate(out) if out else np.zeros((0, len(CLASSES)))


def _class_weights(rows):
    counts = np.array([sum(r["label"] == c for r in rows) for c in CLASSES], dtype=np.float64)
    w = counts.sum() / (len(CLASSES) * np.maximum(counts, 1))
    return torch.tensor(w, dtype=torch.float32), dict(zip(CLASSES, counts.astype(int).tolist()))


def train(dataset, train_rows, val_rows, log=print, settings=SETTINGS, pretrained=True):
    torch.manual_seed(settings["seed"])
    device = "cuda" if torch.cuda.is_available() else "cpu"
    model = build_model(pretrained).to(device)
    weights, counts = _class_weights(train_rows)
    loss_fn = nn.CrossEntropyLoss(weight=weights.to(device), label_smoothing=settings["labelSmoothing"])
    opt = torch.optim.AdamW(model.parameters(), lr=settings["learningRate"], weight_decay=settings["weightDecay"])
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=settings["epochs"])
    frames = _Frames(dataset, train_rows, train=True, seed=settings["seed"])
    y_val = np.array([CLASSES.index(r["label"]) for r in val_rows])

    best = (math.inf, -1, None)
    for epoch in range(settings["epochs"]):
        started = time.time()
        frames.epoch = epoch
        model.train()
        total = 0.0
        for x, y in _loader(frames, settings["batchSize"], shuffle=True, seed=settings["seed"] + epoch):
            opt.zero_grad()
            loss = loss_fn(model(x.to(device)), y.to(device))
            loss.backward()
            opt.step()
            total += loss.item() * len(y)
        sched.step()
        p_val = predict(model, dataset, val_rows, device)
        val_loss = float(-np.log(np.clip(p_val[np.arange(len(y_val)), y_val], 1e-7, 1)).mean())
        val_acc = float((p_val.argmax(1) == y_val).mean())
        log(f"epoch {epoch + 1:2d}: train loss {total / len(train_rows):.3f}, val loss {val_loss:.3f}, "
            f"val acc {val_acc:.3f} ({time.time() - started:.0f} s)")
        if val_loss < best[0]:
            best = (val_loss, epoch + 1, {k: v.detach().cpu().clone() for k, v in model.state_dict().items()})
    model.load_state_dict(best[2])
    return model, {"bestEpoch": best[1], "valLoss": best[0], "trainCounts": counts, "device": device}


def _scores(rows, labels):
    kept = [r["label"] not in data.CUT for r in rows]
    return {
        "frames": len(rows),
        "wronglyCut": sum(k and l in data.CUT for k, l in zip(kept, labels)),
        "keptNoise": sum((not k) and l not in data.CUT for k, l in zip(kept, labels)),
        "correct": sum(r["label"] == l for r, l in zip(rows, labels)),
    }


def report(rows, stage2_labels, stage1_bundle):
    """Test scores per device: stage 2 alone, and the two stages together (the shipped detector)."""
    combined = []
    for r, s2 in zip(rows, stage2_labels):
        v = stage1.verdict(stage1_bundle, r["features"])[0]
        combined.append(s2 if v == "unsure" else v)
    confusion = {t: {p: sum(r["label"] == t and l == p for r, l in zip(rows, combined)) for p in CLASSES} for t in CLASSES}

    def both(idx):
        sub = [rows[i] for i in idx]
        return {"stage2": _scores(sub, [stage2_labels[i] for i in idx]), "detector": _scores(sub, [combined[i] for i in idx])}

    devices = sorted({r["device"] for r in rows})
    return {
        "all": both(range(len(rows))),
        "byDevice": {d: both([i for i, r in enumerate(rows) if r["device"] == d]) for d in devices},
        "confusion": confusion,
    }


def markdown(version, scores):
    lines = [
        f"# Stage 2 report: {version}",
        "",
        "Test set, frames. Detector = stage 1 where it decides, stage 2 for the rest. Wrongly cut = kept "
        "footage (clean, breakup) that would be cut (DS-10); kept noise = noise or blank that would stay.",
        "",
        "| device | frames | detector: wrongly cut | detector: kept noise | detector: correct label | stage 2 alone: wrongly cut | stage 2 alone: kept noise |",
        "|---|---|---|---|---|---|---|",
    ]
    for device, s in {**scores["byDevice"], "**all**": scores["all"]}.items():
        d, a = s["detector"], s["stage2"]
        lines.append(f"| {device} | {d['frames']} | {d['wronglyCut']} | {d['keptNoise']} | {d['correct']} | "
                     f"{a['wronglyCut']} | {a['keptNoise']} |")
    lines += ["", "Detector confusion (rows: reviewed label, columns: detector):", "",
              "| | " + " | ".join(CLASSES) + " |", "|---" * (len(CLASSES) + 1) + "|"]
    for t in CLASSES:
        lines.append(f"| {t} | " + " | ".join(str(scores["confusion"][t][p]) for p in CLASSES) + " |")
    return "\n".join(lines) + "\n"


def run(dataset, stage1_file, out, version, log=print):
    rows = data.load(dataset)
    train_rows = data.for_training(data.split(rows, "train"))
    val_rows = data.for_training(data.split(rows, "val"))
    test_rows = data.split(rows, "test")
    model, info = train(dataset, train_rows, val_rows, log)
    device = info["device"]

    p_val = predict(model, dataset, val_rows, device)
    cut_threshold = choose_cut_threshold(p_val[:, CUT_INDEX].sum(1), [r["label"] not in data.CUT for r in val_rows])
    p_test = predict(model, dataset, test_rows, device)
    bundle1 = json.loads(Path(stage1_file).read_text())
    scores = report(test_rows, decide(p_test, cut_threshold), bundle1)

    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    onnx_path = out / "stage2.onnx"
    export_onnx(model, onnx_path)
    import onnxruntime as ort  # checked here so a broken export never ships

    x = np.concatenate([crops.tensor(Image.open(Path(dataset) / r["frames"][0]).convert("RGB")) for r in test_rows[:4]])
    with torch.no_grad():
        expected = torch.softmax(model.cpu()(torch.from_numpy(x)), dim=1).numpy()
    got = ort.InferenceSession(str(onnx_path)).run(None, {"crops": x})[0]
    max_diff = float(np.abs(got - expected).max())
    if max_diff > 1e-4:
        raise RuntimeError(f"ONNX output differs from PyTorch by {max_diff}")

    meta = {
        "version": version,
        "kind": "onnx-classifier",
        "classes": list(CLASSES),
        "input": {"name": "crops", "shape": ["n", 3, crops.SIZE, crops.SIZE], "frameHeight": crops.HEIGHT,
                  "crops": "left, centre, right; 224x224; vertically centred; native pixels (CLS-03)",
                  "mean": crops.MEAN.tolist(), "std": crops.STD.tolist()},
        "output": {"name": "probs", "meaning": "softmax per crop; average over a frame's three crops (CLS-07)"},
        "cutThreshold": cut_threshold,
        "onnx": {"file": onnx_path.name, "sha256": hashlib.sha256(onnx_path.read_bytes()).hexdigest(),
                 "opset": OPSET, "maxDiffFromPytorch": max_diff},
        "pretrained": {"model": "torchvision mobilenet_v3_small", "weights": "MobileNet_V3_Small_Weights.IMAGENET1K_V1",
                       "url": WEIGHTS.url, "licence": "BSD-3-Clause (torchvision)"},
        "training": {**SETTINGS, **info, "trainFrames": len(train_rows), "valFrames": len(val_rows),
                     "torch": torch.__version__},
    }
    (out / "stage2.json").write_text(json.dumps(meta, indent=2) + "\n")
    (out / "stage2-report.json").write_text(json.dumps(scores, indent=2) + "\n")
    (out / "stage2-report.md").write_text(markdown(version, scores))
    log(markdown(version, scores))
    return meta

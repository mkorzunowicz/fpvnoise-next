"""Stage 2 (DS-08, CLS-03, CLS-07, CLS-09): crops, augmentation, decision, ONNX export."""

import numpy as np
import pytest
from PIL import Image

torch = pytest.importorskip("torch")

from fpvtrain import augment, crops, stage2  # noqa: E402


def frame(width, height=480, seed=0):
    rng = np.random.default_rng(seed)
    return Image.fromarray(rng.integers(0, 256, (height, width, 3), dtype=np.uint8))


def test_cls03_three_crops_left_centre_right_vertically_centred():
    assert crops.boxes(640, 480) == [(0, 128, 224, 352), (208, 128, 432, 352), (416, 128, 640, 352)]


def test_cls03_crops_keep_native_pixels_and_normalise_with_imagenet_statistics():
    img = frame(720)
    x = crops.tensor(img)

    assert x.shape == (3, 3, 224, 224) and x.dtype == np.float32
    pixel = np.asarray(img)[128, 0] / 255.0  # top-left of the left crop
    assert np.allclose(x[0, :, 0, 0], (pixel - crops.MEAN) / crops.STD, atol=1e-6)


def test_cls03_refuses_a_frame_that_is_not_480_px_high():
    with pytest.raises(ValueError, match="480"):
        crops.tensor(frame(640, height=360))


def test_cls09_augmented_training_crop_is_224_square_whatever_the_input():
    rng = np.random.default_rng(1)
    for width in (640, 720, 853):
        out = augment.training_crop(frame(width), rng)
        assert out.size == (224, 224)


def test_ds10_cut_threshold_sits_above_every_kept_frame_and_never_below_a_half():
    p_cut = np.array([0.1, 0.62, 0.3, 0.9, 0.95])
    kept = np.array([True, True, True, False, False])
    assert stage2.choose_cut_threshold(p_cut, kept) == 0.62
    assert stage2.choose_cut_threshold(np.array([0.1, 0.9]), np.array([True, False])) == 0.5


def test_decision_cuts_noise_or_blank_only_above_the_threshold():
    probs = np.array([[0.5, 0.1, 0.3, 0.1], [0.1, 0.1, 0.2, 0.6], [0.0, 0.1, 0.6, 0.3]])  # clean, breakup, noise, blank
    labels = stage2.decide(probs, cut_threshold=0.7)
    assert labels == ["clean", "blank", "noise"]
    # pCut 0.4 is below the threshold: kept as the likelier of clean and breakup
    assert stage2.decide(np.array([[0.2, 0.4, 0.3, 0.1]]), 0.7) == ["breakup"]


def test_exported_onnx_matches_pytorch(tmp_path):
    ort = pytest.importorskip("onnxruntime")
    model = stage2.build_model(pretrained=False).eval()
    path = tmp_path / "stage2.onnx"
    stage2.export_onnx(model, path)

    x = crops.tensor(frame(640))
    with torch.no_grad():
        expected = torch.softmax(model(torch.from_numpy(x)), dim=1).numpy()
    got = ort.InferenceSession(str(path)).run(None, {"crops": x})[0]
    assert got.shape == (3, 4)
    assert np.allclose(got, expected, atol=1e-4)

"""CLS-09: training augmentations aimed at v1's failure on unfamiliar resolutions and recorders.

Random rescale (0.5x to 2x, with aspect change) before the crop, so the model meets static at
other scales; colour jitter; blur; JPEG re-compression standing in for other DVR encoders; and
OSD-like text, since goggles burn telemetry into the picture.
"""

import io

import numpy as np
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter

from .crops import SIZE

OSD_SNIPPETS = ["12.4V", "3.81V", "RSSI 67", "00:42", "LQ 98", "ALT 23m", "28km/h", "DISARMED", "CRASH FLIP", "!", "TX 25mW"]


def _rescale(img, rng):
    scale = float(np.exp(rng.uniform(np.log(0.5), np.log(2.0))))
    aspect = float(np.exp(rng.uniform(np.log(0.8), np.log(1.25))))
    w = max(SIZE, round(img.width * scale * aspect))
    h = max(SIZE, round(img.height * scale))
    return img.resize((w, h), Image.Resampling.BILINEAR)


def _osd(img, rng):
    draw = ImageDraw.Draw(img)
    for _ in range(int(rng.integers(1, 5))):
        text = OSD_SNIPPETS[int(rng.integers(len(OSD_SNIPPETS)))]
        xy = (int(rng.integers(0, max(1, img.width - 60))), int(rng.integers(0, max(1, img.height - 15))))
        shade = int(rng.integers(200, 256))
        draw.text(xy, text, fill=(shade, shade, shade), font_size=int(rng.integers(10, 22)))
    return img


def _jpeg(img, rng):
    buffer = io.BytesIO()
    img.save(buffer, "JPEG", quality=int(rng.integers(30, 95)))
    buffer.seek(0)
    return Image.open(buffer).convert("RGB")


def training_crop(image, rng):
    """A PIL RGB frame -> one augmented 224x224 PIL crop."""
    img = _rescale(image.convert("RGB"), rng)
    x = int(rng.integers(0, img.width - SIZE + 1))
    y = int(rng.integers(0, img.height - SIZE + 1))
    img = img.crop((x, y, x + SIZE, y + SIZE))
    if rng.random() < 0.8:
        img = ImageEnhance.Brightness(img).enhance(float(rng.uniform(0.6, 1.4)))
        img = ImageEnhance.Contrast(img).enhance(float(rng.uniform(0.6, 1.4)))
        img = ImageEnhance.Color(img).enhance(float(rng.uniform(0.5, 1.5)))
    if rng.random() < 0.3:
        img = img.filter(ImageFilter.GaussianBlur(float(rng.uniform(0.3, 1.5))))
    if rng.random() < 0.3:
        img = _osd(img, rng)
    if rng.random() < 0.5:
        img = _jpeg(img, rng)
    if rng.random() < 0.5:
        img = img.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
    return img

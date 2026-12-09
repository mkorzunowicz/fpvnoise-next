"""Stage 2 input (CLS-03): three 224x224 crops of the 480 px high RGB frame, ImageNet-normalised.

The crops take native pixels, never a resize: static is a texture whose look depends on scale, and
480 lines is close to what analog video carries whatever the DVR's file size (03-classifier).
The core implements the same rule (CLS-04); the golden fixtures check the two agree (CLS-12).
"""

import numpy as np

HEIGHT = 480
SIZE = 224
MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)


def boxes(width, height=HEIGHT):
    """(left, top, right, bottom) of the left, centre and right crops, vertically centred."""
    top = (height - SIZE) // 2
    lefts = [0, (width - SIZE) // 2, width - SIZE]
    return [(x, top, x + SIZE, top + SIZE) for x in lefts]


def normalise(rgb):
    """HxWx3 uint8 -> 3xHxW float32."""
    return ((rgb.astype(np.float32) / 255.0 - MEAN) / STD).transpose(2, 0, 1)


def tensor(image):
    """A PIL RGB frame 480 px high -> float32 array (3 crops, 3, 224, 224)."""
    width, height = image.size
    if height != HEIGHT or width < SIZE:
        raise ValueError(f"stage 2 needs a frame {HEIGHT} px high and at least {SIZE} wide, got {width}x{height}")
    rgb = np.asarray(image.convert("RGB"))
    return np.stack([normalise(rgb[t:b, l:r]) for l, t, r, b in boxes(width, height)])

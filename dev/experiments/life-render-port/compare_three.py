"""Compare fixed-camera PNGs for the identical stress manifest. Requires Pillow."""
import json
from pathlib import Path
from PIL import Image, ImageChops

ROOT = Path(".tmp/life-render-stress")
BG = (232, 238, 230)


def max_channel(img):
    r, g, b = img.split()
    return ImageChops.lighter(ImageChops.lighter(r, g), b)


def count(mask):
    return mask.histogram()[255]


def mask(img):
    bg = Image.new("RGB", img.size, BG)
    return max_channel(ImageChops.difference(img, bg)).point(lambda x: 255 if x else 0)


def compare(a, b):
    if a.size != b.size:
        raise ValueError("Screenshot size mismatch")
    ma, mb = mask(a), mask(b)
    union = count(ImageChops.lighter(ma, mb))
    inter = count(ImageChops.darker(ma, mb))
    if not union:
        raise ValueError("Blank comparison")
    diff = ImageChops.difference(a, b)
    changed = count(max_channel(diff).point(lambda x: 255 if x > 2 else 0))
    mae = sum((i % 256) * n for i, n in enumerate(diff.histogram())) / (3 * a.width * a.height)
    iou, beyond = inter / union, changed / union
    return {"foregroundIoU": iou, "changedColorFraction": beyond,
            "meanAbsoluteRGB": mae, "passed": iou >= 0.995 and beyond <= 0.005}


if __name__ == "__main__":
    results = []
    for mode in ("global", "tiled"):
        for suffix in ("", "-close"):
            with Image.open(ROOT / f"three-individual{suffix}.png") as a, Image.open(ROOT / f"three-{mode}{suffix}.png") as b:
                results.append({"mode": mode, "camera": "close" if suffix else "wide", **compare(a.convert("RGB"), b.convert("RGB"))})
    print(json.dumps(results, indent=2))
    (ROOT / "three-parity.json").write_text(json.dumps(results, indent=2) + "\n")

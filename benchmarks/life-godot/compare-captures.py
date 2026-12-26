"""Read-only render parity gate on post-timing keyframe PNGs (Pillow required)."""
import argparse
import json
from pathlib import Path
from PIL import Image, ImageChops

BACKGROUND = (232, 238, 230)
TOLERANCE = 2
MIN_COVERAGE_IOU = 0.995
MAX_FOREGROUND_MISMATCH = 0.005

def compare(reference, other):
    left = Image.open(reference).convert("RGB")
    right = Image.open(other).convert("RGB")
    if left.size != right.size or left.size != (1280, 720):
        raise ValueError("Unexpected/different screenshot resolution")
    n = left.width * left.height
    background = Image.new("RGB", left.size, BACKGROUND)
    def max_diff(a,b):
        red,green,blue = ImageChops.difference(a,b).split()
        return ImageChops.lighter(ImageChops.lighter(red,green),blue)
    mask = lambda d: d.point(lambda x:255 if x>TOLERANCE else 0).convert("1")
    count = lambda img: img.histogram()[-1]
    ma,mb = mask(max_diff(left,background)),mask(max_diff(right,background))
    both = ImageChops.logical_and(ma,mb)
    either = ImageChops.logical_or(ma,mb)
    union,intersection = count(either),count(both)
    bg_a,bg_b = n-count(ma),n-count(mb)
    diff = max_diff(left,right)
    exact = diff.histogram()[0]
    mismatch_fg = count(ImageChops.logical_and(either,mask(diff)))
    absolute_error = sum(i*freq for channel in ImageChops.difference(left,right).split() for i,freq in enumerate(channel.histogram()))
    iou = intersection / union if union else 0
    mismatch = mismatch_fg / union if union else 1
    return {"pixels":n,"foreground_reference":n-bg_a,"foreground_candidate":n-bg_b,
            "foreground_union":union,"coverage_iou":iou,"foreground_mismatch_ratio":mismatch,
            "exact_pixel_fraction":exact/n,"mae_rgb":absolute_error/(3*n),
            "passed":iou>=MIN_COVERAGE_IOU and mismatch<=MAX_FOREGROUND_MISMATCH}

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("reference",type=Path)
    parser.add_argument("candidates",nargs="+",type=Path)
    parser.add_argument("--out",type=Path)
    args=parser.parse_args()
    names=set(p.name for p in args.reference.glob("t*.png"))
    if not names:
        raise ValueError("No reference keyframes")
    output={}
    for directory in args.candidates:
        if set(p.name for p in directory.glob("t*.png")) != names:
            raise ValueError("Different keyframes")
        output[str(directory)]={name:compare(args.reference/name,directory/name) for name in sorted(names)}
    result={"passed":all(row["passed"] for rows in output.values() for row in rows.values()),"comparisons":output}
    text=json.dumps(result,indent=2)
    if args.out: args.out.write_text(text,encoding="utf-8")
    print(text)
    return 0 if result["passed"] else 1

if __name__=="__main__":
    raise SystemExit(main())

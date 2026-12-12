# /// script
# requires-python = ">=3.11,<3.14"
# dependencies = ["onnxruntime==1.32.0", "pillow==13.0.0", "numpy==2.5.5", "tokenizers==0.21.4"]
# ///
"""Replay the identical local apartment views through both classifiers."""
import hashlib
import json
import runpy
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(root / "dev"))
service = runpy.run_path(str(root / "dev/semantic-vision.py"))
baseline = json.loads((root / ".tmp/native-room-vision.json").read_text())
if (baseline["hash"] != "e1e2d25701acf123dc38fb77757d6cf80a552053b4e4d8dd74a05a48254fafd1"
        or [r["name"] for r in baseline["results"]] != ["bookshelf", "sofa", "coffee_table", "floor_lamp", "plant", "rug"]):
    raise ValueError("Missing apartment test cases")
rows = []
images = []
for item in baseline["results"]:
    name = item["name"]
    data = (root / ".tmp" / ("room-views-" + name + ".json")).read_bytes()
    images.append(json.loads(data))
    rows.append({"name": name, "labels": item["labels"], "viewsSha256": hashlib.sha256(data).hexdigest()})
for backend in ("mobile", "clip"):
    predict = service["load_classifier"](backend)
    for row, frames in zip(rows, images, strict=True):
        result = predict(frames)
        result["coarseMatch"] = result["category"] in row["labels"]
        result["accepted"] = result["category"] != "unknown" and result["confidence"] >= .7 and result.get("agreement", 4) >= 3
        row[backend] = result
        print(backend, row["name"], result["category"], round(result["confidence"], 3), result.get("agreement"))
    del predict
report = {"assetSha256": baseline["hash"], "results": rows}
(root / ".tmp/room-vision-comparison.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")

# /// script
# requires-python = ">=3.11,<3.14"
# dependencies = ["onnxruntime==1.32.0", "pillow==13.0.0", "numpy==2.5.5", "tokenizers==0.21.4"]
# ///
"""Optional local four-view classifier for the Studio inspector."""
import argparse
import base64
import hashlib
import io
import json
import subprocess
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import urlsplit

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps

CACHE = Path(__file__).resolve().parents[1] / ".tmp"
BASE = "onnx/models/main/validated/vision/classification/"


def asset(name, url, sha):
    path = CACHE / name
    if not path.exists():
        CACHE.mkdir(exist_ok=True)
        data = subprocess.check_output(["curl", "-fsSL", "--retry", "2", "--max-time", "180", url])
    else:
        data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != sha:
        raise ValueError(f"Checksum mismatch: {name}")
    if not path.exists():
        path.write_bytes(data)
    return data


def decode(frames):
    if not isinstance(frames, list) or len(frames) != 4:
        raise ValueError("Expected four views")
    images = []
    for frame in frames:
        if not isinstance(frame, str) or len(frame) > 240000:
            raise ValueError("Invalid frame")
        with Image.open(io.BytesIO(base64.b64decode(frame, validate=True)), formats=["JPEG"]) as image:
            if max(image.size) > 512:
                raise ValueError("Oversized frame")
            images.append(np.asarray(ImageOps.fit(image.convert("RGB"), (224, 224))))
    return np.stack(images)


def load_classifier(model_name="mobile"):
    if model_name == "clip":
        from semantic_clip import load_clip
        return load_clip(asset, decode)
    model = asset("semantic-mobilenet.onnx",
                  "https://media.githubusercontent.com/media/" + BASE + "mobilenet/model/mobilenetv2-12-int8.onnx",
                  "cc028fe6cae7bc11a4ff53cfc9b79c920e8be65ce33a904ec3e2a8f66d77f95f")
    labels = asset("semantic-synset.txt", "https://raw.githubusercontent.com/" + BASE + "synset.txt",
                   "acf75ef0abe89694b19056e0796401068b459c457baa30335f240c7692857355")
    names = [line.split(" ", 1)[1].split(",")[0] for line in labels.decode().splitlines()]
    session = ort.InferenceSession(model, providers=["CPUExecutionProvider"])

    def classify(frames):
        batch = (decode(frames) / 255 - [.485, .456, .406]) / [.229, .224, .225]
        logits = session.run(None, {session.get_inputs()[0].name: batch.transpose(0, 3, 1, 2).astype("float32")})[0]
        weights = np.exp(logits - logits.max(axis=1, keepdims=True))
        scores = (weights / weights.sum(axis=1, keepdims=True)).mean(axis=0)
        best = int(scores.argmax())
        return {"category": names[best], "confidence": float(scores[best]), "model": "mobilenetv2-12-int8"}

    return classify


def serve(origin, limit, model_name):
    parsed = urlsplit(origin)
    if parsed.scheme != "http" or parsed.hostname not in ("localhost", "127.0.0.1") or origin != "http://" + parsed.netloc:
        raise ValueError("Pass the exact local Studio origin")
    classify = load_classifier(model_name)

    class Handler(BaseHTTPRequestHandler):
        def allowed(self):
            return (self.path == "/recognize" and self.headers.get("Origin") == origin
                    and self.headers.get("Host") == "127.0.0.1:4199")

        def reply(self, status, data):
            self.send_response(status)
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Access-Control-Allow-Methods", "POST")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps(data).encode())

        def do_OPTIONS(self):
            if self.allowed():
                self.reply(200, {})
            else:
                self.send_error(403)

        def do_POST(self):
            if not self.allowed() or self.headers.get_content_type() != "application/json":
                return self.send_error(403)
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= 1000000:
                    return self.send_error(413)
                self.connection.settimeout(5)
                result = classify(json.loads(self.rfile.read(size)))
            except (ValueError, TypeError, OSError, Image.DecompressionBombError):
                return self.reply(400, {"error": "Invalid frame set"})
            self.reply(200, result)
            self.server.completed += 1

    class Server(HTTPServer):
        completed = 0

        def handle_timeout(self):
            raise TimeoutError("No request")

    with Server(("127.0.0.1", 4199), Handler) as server:
        print(f"Listening for {origin} on loopback port 4199", flush=True)
        if limit:
            server.timeout = 180
            while server.completed < limit:
                server.handle_request()
        else:
            server.serve_forever()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--origin", default="http://127.0.0.1:5173")
    parser.add_argument("--model", choices=["mobile", "clip"], default="mobile")
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--once", action="store_true", help="Exit after one successful request")
    group.add_argument("--limit", type=int, help="Exit after N successful requests")
    args = parser.parse_args()
    if args.limit is not None and args.limit < 1:
        parser.error("Expected a positive request limit")
    serve(args.origin, 1 if args.once else args.limit, args.model)

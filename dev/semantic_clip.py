"""CPU-only, fixed-vocabulary CLIP backend for the local Studio inspector."""
import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

BASE = "https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/6b7c523703ae26e39be4b03774966f8571c7f523/"
FILES = {
    "tokenizer.json": "f7f3b7af117d467b58374797691a6438d3e6b9e9cef800dfd5dced7f697a90cd",
    "onnx/text_model_quantized.onnx": "73baab855d406190da9faa498cfedf65f15cf309f4cc7385b7b032e6d08e5c3a",
    "onnx/vision_model_quantized.onnx": "583fd1110a514667812fee7d684952aaf82a99b959760c8d7dca7e0ab9839299",
}
NAMES = """chair sofa bed desk table bookshelf cabinet drawer shelf door handle
window blind curtain mirror lamp rug plant clock painting pillow blanket
cup bowl plate bottle apple vase book box backpack keyboard mouse monitor laptop
phone television speaker refrigerator microwave sink toilet bathtub stove
floor wall stairs person car tree unknown""".split()
DESCRIPTIONS = {
    "blind": "window blinds", "plant": "potted plant", "mouse": "computer mouse",
    "monitor": "computer monitor", "handle": "door handle", "lamp": "lamp or light fixture",
    "unknown": "miscellaneous abstract object or unrecognizable shape",
}


def normalize(values):
    return values / np.maximum(np.linalg.norm(values, axis=-1, keepdims=True), 1e-8)


def rank(logits):
    if logits.shape != (4, len(NAMES)) or not np.isfinite(logits).all():
        raise ValueError("Invalid similarity matrix")
    weights = np.exp(logits - logits.max(axis=1, keepdims=True))
    scores = (weights / weights.sum(axis=1, keepdims=True)).mean(axis=0)
    order = scores.argsort()[::-1]
    best = order[0]
    agreement = int((logits.argmax(axis=1) == best).sum())
    return {"model": "clip-vit-b32-int8-indoor-v1", "category": NAMES[best],
            "confidence": float(scores[best]), "agreement": agreement,
            "alternatives": [{"category": NAMES[i], "confidence": float(scores[i])} for i in order[1:3]]}


def load_clip(asset, decode):
    def read(key):
        return asset("semantic-" + key.split("/")[-1], BASE + key, FILES[key])

    def session(name):
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = 4
        return ort.InferenceSession(read("onnx/" + name + "_model_quantized.onnx"),
                                    sess_options=opts, providers=["CPUExecutionProvider"])

    tokenizer = Tokenizer.from_str(read("tokenizer.json").decode())
    tokenizer.enable_padding(pad_id=49407, pad_token="<|endoftext|>")
    templates = ["a photo of a {}", "a 3d rendering of a {}", "a game asset of a {}"]
    prompts = [t.format(DESCRIPTIONS.get(name, name)) for name in NAMES for t in templates]
    encoded = tokenizer.encode_batch(prompts)
    text_model = session("text")
    tokens = np.array([e.ids for e in encoded], dtype=np.int64)
    vectors = np.concatenate([text_model.run(["text_embeds"], {"input_ids": batch})[0]
                              for batch in np.array_split(tokens, 6)])
    text = normalize(normalize(vectors).reshape(len(NAMES), len(templates), -1).mean(axis=1))
    del text_model
    vision = session("vision")

    def classify(frames):
        pixels = (decode(frames) / 255 - [.48145466, .4578275, .40821073]) / [.26862954, .26130258, .27577711]
        inputs = pixels.transpose(0, 3, 1, 2).astype("float32")
        images = vision.run(["image_embeds"], {"pixel_values": inputs})[0]
        return rank(100 * (normalize(images) @ text.T))

    return classify

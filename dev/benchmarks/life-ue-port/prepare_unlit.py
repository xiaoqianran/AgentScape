"""Generate an importer-compatible unlit GLB with exact original geometry and source hash."""
import hashlib, json, struct
from pathlib import Path

def sha(data):
    return hashlib.sha256(data).hexdigest()

def prepare(manifest_path, derived_path):
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    assert manifest["version"] == 1 and manifest["coordinateSystem"] == "gltf-rh-y-up-meters"
    assert manifest["render"]["mode"] == "unlit"
    source = (manifest_path.parent / manifest["scene"]["glb"]).read_bytes()
    assert sha(source) == manifest["scene"]["sha256"], "source hash mismatch"
    magic, version, size, json_len, tag = struct.unpack_from("<5I", source)
    assert magic == 0x46546c67 and version == 2 and size == len(source) and tag == 0x4e4f534a
    model = json.loads(source[20:20+json_len])
    assert len(model["meshes"]) == manifest["scene"]["meshes"]
    # Keep every node / primitive / accessor and BIN chunk unchanged.
    for i, material in enumerate(model["materials"]):
        assert not material.get("extensions", {}).get("KHR_materials_unlit")
        material.setdefault("extensions", {})["KHR_materials_unlit"] = {}
        material["name"] = "LifeColor_%02d" % i
    for i, mesh in enumerate(model["meshes"]):
        mesh["name"] = "LifeMesh_%02d" % i
    model.setdefault("extensionsUsed", []).append("KHR_materials_unlit")
    body = json.dumps(model, separators=(",",":")).encode()
    body += b" " * ((-len(body)) % 4)
    tail = source[20+json_len:]
    output = struct.pack("<5I", magic,version,20+len(body)+len(tail),len(body),tag) + body + tail
    derived_path.write_bytes(output)
    return manifest, {"sourceSha256":sha(source),"derivedSha256":sha(output),"binaryChunkSha256":sha(tail),"sourceMeshes":len(model["meshes"])}

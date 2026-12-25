"""Exercise the real bridge on stdio without credentials, a network, or GPU."""
import base64
import io
import os
import runpy
import sys
import time
import wave
from types import SimpleNamespace


class Cls:
    lookups = 0
    calls = 0

    @classmethod
    def from_name(cls, app, name):
        assert (app, name) == ("020-qwen-audio-jev", "Decision")
        cls.lookups += 1
        return lambda: SimpleNamespace(decide=SimpleNamespace(remote=cls.remote))

    @classmethod
    def remote(cls, items):
        cls.calls += 1
        print("simulated SDK diagnostic; this is not protocol stdout")
        out = []
        for item in items:
            r = item["request"]
            with wave.open(io.BytesIO(base64.b64decode(item["audio"][0], validate=True))) as w:
                assert w.getframerate() == 16000 and w.getnchannels() == 1
            qid = r["question_id"]
            if qid == "wait":
                time.sleep(0.15)
            if qid == "fail":
                raise ValueError("do-not-leak-this-test-token")
            if qid == "malformed":
                return {"results": []}
            if qid == "excess":
                return {"results": [], "junk": "x" * 300000}
            out.append({"model": "fixture", "answers": {qid: {"type": "noul", "noul": 0.8}}})
        return {"results": out, "pid": os.getpid(), "lookups": cls.lookups, "calls": cls.calls}


sys.modules['modal'] = SimpleNamespace(Cls=Cls)
sys.argv = sys.argv[1:]
runpy.run_path(sys.argv[0], run_name="__main__")

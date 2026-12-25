"""No Modal app, credentials, network or untrusted program required."""
import inspect
import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from bridge import execute, validate, serve
from provider import MAX_BYTES, MAX_RUNS, Principal, SandboxProvider, runtime, resident_storage_path, resident_storage_key

OWNER = Principal("house", "alice", "session1")
REQUEST = {"owner": vars(OWNER), "project": {"version": 1, "files": {
    "main.mjs": "/* fixed test */", "check.py": "# fixed test\n"}},
    "run": ["main.mjs", "check.py"], "export": ["result.txt"]}


class Box:
    """In-memory guest; executes no local programs, never passed a host path."""
    def __init__(self):
        self.files = {}
        self.filesystem = SimpleNamespace(write_bytes=lambda data, path: self.files.update({path:data}))
        self.calls = []
        self.closed = False
        self.code = 0

    def exec(self, *args, **kwargs):
        self.calls.append((args, kwargs))
        if "-c" in args:
            data = self.files.get("/workspace/" + args[-2])
            return SimpleNamespace(stdout=iter([data] if data is not None else []),
                                   wait=lambda: 0 if data is not None else 1)
        self.files["/workspace/result.txt"] = b"fixture result"
        return SimpleNamespace(wait=lambda: self.code)

    def terminate(self, *, wait):
        assert wait
        self.closed = True


class Contract(unittest.TestCase):
    def setUp(self):
        self.boxes = []
        def create():
            box = Box()
            self.boxes.append(box)
            return box
        self.provider = SandboxProvider(create, "discard")

    def test_node_python_round_trip(self):
        result = execute(self.provider, validate(REQUEST), REQUEST)
        self.assertEqual(result, {"exitCodes":[0,0],"project":{"version":1,"files":{"result.txt":"fixture result"}}})
        b = self.boxes[0]
        self.assertTrue(b.closed)
        self.assertEqual([args for args, _ in b.calls[:2]], [("node","--","main.mjs"),("python","-E","-s","check.py")])
        self.assertTrue(all(k["workdir"] == "/workspace" and k["timeout"] == 10 and
                            k["stdout"] == k["stderr"] == "discard" for _, k in b.calls[:2]))
        with self.provider.open(OWNER) as next_box:
            next_box.restore(result["project"])
            self.assertEqual(next_box.read_text("result.txt"), "fixture result")

    def test_project_validation_precedes_allocation(self):
        for key, val in (("run", ["missing.py"]), ("run", ["bash"]), ("export", ["one", "one"]),
                         ("export", ["../file"]), ("run", ["main.mjs"]*(MAX_RUNS+1))):
            with self.subTest(key=key, val=val), self.assertRaises(ValueError):
                validate({**REQUEST, key:val})
        for invalid in ({"version":True,"files":{}},{"version":1,"files":{"bad/name":"hi"}},
                        {"version":1,"files":{"x":"水"*(MAX_BYTES//3+1)}}):
            with self.assertRaises(ValueError):
                validate({**REQUEST,"project":invalid})
        self.assertEqual(self.boxes, [])

    def test_different_owner_separate_guest_and_limited_slots(self):
        with self.provider.open(OWNER) as x:
            x.write_text("a", "alice")
            with self.assertRaisesRegex(RuntimeError, "capacity"), self.provider.open(OWNER):
                pass
            with self.provider.open(Principal("house","bob","s")) as y:
                with self.assertRaises(ValueError):
                    y.read_text("a")
                y.write_text("a","bob")
                self.assertEqual(x.read_text("a"), "alice")
                with self.assertRaisesRegex(RuntimeError, "capacity"), self.provider.open(Principal("w","c","s")):
                    pass
        with self.assertRaisesRegex(RuntimeError, "closed"):
            x.run("main.py")

    def test_limits_and_error_cleanup(self):
        with self.assertRaisesRegex(ValueError, "too large"), self.provider.open(OWNER) as w:
            self.boxes[-1].files["/workspace/x"] = b"x"*(MAX_BYTES+1)
            w.read_text("x")
        self.assertTrue(self.boxes[0].closed)
        with self.provider.open(OWNER) as w:
            for _ in range(MAX_RUNS):
                w.run("x.py")
            with self.assertRaisesRegex(RuntimeError, "quota"):
                w.run("x.py")
            with self.assertRaises(ValueError):
                w.restore({"version":1,"files":{"good":"ok", "bad/path":""}})
            self.assertNotIn("/workspace/good", self.boxes[-1].files)

    def test_incomplete_project_never_published(self):
        b = Box()
        b.code = 3
        answer = execute(SandboxProvider(lambda:b, None), OWNER, REQUEST)
        self.assertEqual(answer, {"exitCodes":[3], "project":None})
        self.assertTrue(b.closed)
        self.assertEqual(len(b.calls), 1)

    def test_uncertain_close_reserves_slot(self):
        b = Box()
        b.terminate = MagicMock(side_effect=OSError("internal details"))
        p = SandboxProvider(lambda:b,None)
        with self.assertRaisesRegex(RuntimeError, "^Sandbox termination not confirmed$"), p.open(OWNER):
            pass
        with self.assertRaisesRegex(RuntimeError, "capacity"), p.open(OWNER):
            pass

    def test_known_local_programs_only(self):
        # This is a plain CPU fixture, not a local sandbox or a fallback executor.
        import pathlib, shutil, subprocess, sys, tempfile
        node = shutil.which("node")
        if not node:
            self.skipTest("Local Node not present")
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            (root/"main.mjs").write_text("import {writeFileSync} from 'node:fs';writeFileSync('value.txt','42');")
            (root/"helper.py").write_text("ANSWER='42'\n")
            (root/"check.py").write_text("from pathlib import Path\nfrom helper import ANSWER\nassert Path('value.txt').read_text()==ANSWER\n")
            for name, binary in (("main.mjs",node), ("check.py",sys.executable)):
                _, *args = runtime(name)
                subprocess.run([binary,*args],cwd=tmp,check=True,timeout=10,capture_output=True)

    def test_guest_read_helper_on_linux(self):
        import os, pathlib, subprocess, sys, tempfile
        from provider import _READ
        if not hasattr(os,"O_NOFOLLOW"):
            self.skipTest("Linux guest-only read helper")
        with tempfile.TemporaryDirectory() as tmp:
            target = pathlib.Path(tmp, "answer.txt")
            target.write_bytes(b"123456789")
            cmd = [sys.executable,"-I","-c",_READ]
            result = subprocess.run([*cmd,"answer.txt","4"],cwd=tmp,capture_output=True,timeout=5)
            self.assertEqual((result.returncode,result.stdout),(0,b"12345"))
            pathlib.Path(tmp,"link.txt").symlink_to(target)
            self.assertNotEqual(subprocess.run([*cmd,"link.txt","4"],cwd=tmp,capture_output=True,timeout=5).returncode, 0)

    def test_simple_flat_paths(self):
        for x in ("-flag.js", "/tmp/x.py", "file.py\u0000", "a\\b.js"):
            with self.assertRaises(ValueError):
                runtime(x)

    def test_session_reuses_one_guest_and_eof_closes(self):
        import io, json
        stream=io.BytesIO((json.dumps(REQUEST)+"\n"+json.dumps(REQUEST)+"\n").encode())
        out=io.BytesIO()
        self.assertEqual(serve(lambda:self.provider,stream,out),0)
        self.assertEqual(len(self.boxes),1)
        self.assertTrue(self.boxes[0].closed)
        self.assertEqual(len(out.getvalue().splitlines()),2)
        self.assertEqual(json.loads(out.getvalue().splitlines()[1])["project"]["files"]["result.txt"],"fixture result")

    def test_session_rejects_owner_change_and_invalid_initial_request(self):
        import io, json
        def stream(*requests):
            return io.BytesIO("".join(json.dumps(r)+"\n" for r in requests).encode())
        self.assertEqual(serve(lambda:self.provider,stream({}),io.BytesIO()),2)
        self.assertEqual(self.boxes,[])
        changed={**REQUEST,"owner":{"world":"house","actor":"bob","session":"s"}}
        self.assertEqual(serve(lambda:self.provider,stream(REQUEST,changed),io.BytesIO()),2)
        self.assertEqual(len(self.boxes),1)
        self.assertTrue(self.boxes[0].closed)

    def test_interactive_resource_limits(self):
        import modal
        with patch.object(modal.Sandbox,"create",return_value=Box()) as create:
            with SandboxProvider.modal(modal.App("offline-test"),interactive=True).open(OWNER):
                pass
            opts=create.call_args.kwargs
            inspect.signature(modal.Sandbox.create).bind(*create.call_args.args,**opts)
            self.assertEqual((opts["cpu"],opts["memory"],opts["timeout"],opts["idle_timeout"]),
                             ((0.125,1),(128,512),900,360))
            self.assertTrue(opts["block_network"])
            self.assertEqual(opts["secrets"],[])
            self.assertEqual(opts["volumes"],{})

    def test_volume_scope_stable_across_sessions_and_mount_only_subpath(self):
        import modal
        volume=MagicMock()
        owner2=Principal(OWNER.world,OWNER.actor,"s2")
        bob=Principal(OWNER.world,"bob","s")
        self.assertEqual(resident_storage_path(OWNER),resident_storage_path(owner2))
        self.assertNotEqual(resident_storage_key(OWNER),resident_storage_key(bob))
        self.assertNotEqual(resident_storage_key(OWNER),resident_storage_key(Principal("other",OWNER.actor,"s")))
        with patch.object(modal.Sandbox,"create",return_value=Box()) as create:
            p=SandboxProvider.modal(modal.App("offline-test"),interactive=True,volume=volume)
            with p.open(OWNER) as ws:
                self.assertTrue(ws.persistent)
                with self.assertRaisesRegex(RuntimeError,"capacity"),p.open(owner2):
                    pass
                ws.sync()
                self.assertEqual(ws._sb.calls[-1][0],("/usr/bin/sync","/workspace"))
            opts=create.call_args.kwargs
            self.assertEqual(opts["name"],"resident-"+resident_storage_key(OWNER)[:48])
            self.assertEqual(opts["volumes"],{"/workspace":volume.with_mount_options.return_value})
            volume.with_mount_options.assert_called_once_with(sub_path=resident_storage_path(OWNER))
            self.assertTrue(opts["block_network"])
            self.assertEqual(opts["secrets"],[])
        with self.assertRaises(ValueError):
            SandboxProvider.modal(None,volume=volume)

    def test_existing_program_only_in_volume_mode(self):
        import io,json
        saved={**REQUEST,"project":{"version":1,"files":{}}}
        with self.assertRaises(ValueError):
            validate(saved)
        self.assertEqual(validate(saved,allow_existing=True),OWNER)
        stream=io.BytesIO((json.dumps(saved)+"\n").encode())
        out=io.BytesIO()
        self.assertEqual(serve(lambda:self.provider,stream,out,persistent=True),0)
        self.assertEqual(json.loads(out.getvalue())["exitCodes"],[0,0])

    def test_sync_failure_never_reports_success(self):
        box=Box()
        original=box.exec
        def fail_sync(*args,**kwargs):
            if args[0]=="/usr/bin/sync":
                return SimpleNamespace(wait=lambda:1)
            return original(*args,**kwargs)
        box.exec=fail_sync
        with self.assertRaisesRegex(RuntimeError,"persistence not confirmed"):
            execute(SandboxProvider(lambda:box,None,persistent=True),OWNER,REQUEST)
        self.assertTrue(box.closed)

    def test_real_sdk_offline(self):
        try:
            import modal
        except ImportError:
            self.skipTest("Optional real SDK not installed")
        signature = inspect.signature(modal.Sandbox.create)
        for domains in ((), ("docs.example.org",)):
            with patch.object(modal.Sandbox, "create", return_value=Box()) as create:
                p = SandboxProvider.modal(modal.App("offline-test"), domains=domains)
                with p.open(OWNER):
                    pass
                signature.bind(*create.call_args.args, **create.call_args.kwargs)
                opts = create.call_args.kwargs
                self.assertEqual(opts["secrets"], [])
                self.assertEqual(opts["volumes"], {})
                self.assertFalse(opts["include_oidc_identity_token"])
                self.assertEqual(opts["cpu"], (1,1))
                self.assertEqual(opts["memory"], (512,512))
                self.assertNotIn("gpu",opts)
                self.assertEqual(opts["timeout"],120)
                self.assertEqual(opts["idle_timeout"],45)
                self.assertEqual(opts.get("block_network"), None if domains else True)
                self.assertEqual("outbound_policy" in opts, bool(domains))
        with self.assertRaises(ValueError):
            SandboxProvider.modal(None, domains=["*.example.org"])


if __name__ == "__main__":
    unittest.main()

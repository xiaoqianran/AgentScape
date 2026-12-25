"""Private, single-flight Modal SDK worker. No deployment or warm keepalive."""
import contextlib
import json
import sys


def main(app_name, class_name):
    # Stdout is strictly the protocol; SDK diagnostics must not become replies.
    reader, writer = sys.stdin.buffer, sys.stdout.buffer
    with contextlib.redirect_stdout(sys.stderr):
        import modal

        decide = modal.Cls.from_name(app_name, class_name)().decide
        limit = 8 * 1024 * 1024
        while line := reader.readline(limit + 1):
            if len(line) > limit or not line.endswith(b"\n"):
                return 2
            try:
                items = json.loads(line)
                if not isinstance(items, list) or not 1 <= len(items) <= 2:
                    return 2
                result = decide.remote(items)
                reply = json.dumps({"result": result}, separators=(",", ":"), allow_nan=False)
            except Exception:
                # Provider exceptions may contain account, host, or request details.
                reply = '{"error":"REMOTE_FAILED"}'
            writer.write(reply.encode("utf-8") + b"\n")
            writer.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main(*sys.argv[1:]))

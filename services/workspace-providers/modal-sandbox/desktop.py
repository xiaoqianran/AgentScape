"""Private guest display operations. No public listener or remote desktop credentials."""
import base64

PROFILES = ("linux-desktop", "windows-desktop")
KEYS = {"save": ("ctrl+s", "^s"), "selectAll": ("ctrl+a", "^a"), "enter": ("Return", "{ENTER}"),
        "tab": ("Tab", "{TAB}"), "backspace": ("BackSpace", "{BACKSPACE}")}
WIDTH, HEIGHT, MAX_PNG = 960, 540, 1900000
LINUX = r"""set -eu
umask 077
export DISPLAY=:99
Xvfb :99 -screen 0 960x540x24 -nolisten tcp &
for i in $(seq 1 120); do xdpyinfo >/dev/null 2>&1 && break; sleep .25; done
dbus-launch --exit-with-session startxfce4 >/tmp/xfce.log 2>&1 &
test -e /workspace/desk.txt || printf 'AgentScape private desk\n' > /workspace/desk.txt
sleep 2
exec mousepad /workspace/desk.txt
"""
WIN = r"""$ErrorActionPreference='Stop'
$p='C:\workspace\desk.txt'
if (-not [IO.File]::Exists($p)) {[IO.File]::WriteAllText($p,"AgentScape private desk" + [Environment]::NewLine)}
Start-Process notepad.exe -ArgumentList $p -Wait
"""
PSPRE = "$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Windows.Forms,System.Drawing;"
PSCAP = r"""
$b=New-Object Drawing.Bitmap 1920,1080
$g=[Drawing.Graphics]::FromImage($b); $g.CopyFromScreen(0,0,0,0,$b.Size)
$out=New-Object Drawing.Bitmap $b,960,540
$s=New-Object IO.MemoryStream; $out.Save($s,[Drawing.Imaging.ImageFormat]::Png)
[Console]::Write([Convert]::ToBase64String($s.ToArray()))
"""
PSMOUSE = r"""Add-Type -TypeDefinition 'using System.Runtime.InteropServices;
public class Mouse { [DllImport("user32.dll")] public static extern void mouse_event(uint f,uint x,uint y,uint d,ulong a); }';"""

def ps(script):
    return ("powershell.exe", "-NoProfile", "-NonInteractive", "-STA", "-EncodedCommand",
            base64.b64encode(script.encode("utf-16le")).decode("ascii"))

def profile_config(modal, profile):
    if profile == "windows-desktop":
        return (modal.Image.from_name("modal/base/windows-server:2026-12-17"), ps(WIN), r"C:\workspace", 2048)
    if profile != "linux-desktop":
        raise ValueError("Unknown desktop profile")
    image = modal.Image.debian_slim(python_version="3.12").apt_install(
        "xfce4", "xvfb", "x11-utils", "dbus-x11", "xdotool", "scrot", "mousepad")
    return (image, ("/bin/sh", "-c", LINUX), "/workspace", (512, 1536))

def validate(op):
    if not isinstance(op, dict):
        raise ValueError("Invalid desktop action")
    a = op.get("action")
    keys = {"frame": set(), "click": {"x","y"}, "key": {"key"}, "type": {"text"}}
    if a not in keys or set(op) != {"action"} | keys[a]:
        raise ValueError("Invalid desktop action")
    if a == "click" and any(type(op[k]) is not int or not 0 <= op[k] < n for k,n in (("x", WIDTH),("y", HEIGHT))):
        raise ValueError("Invalid pixel")
    if a == "key" and op["key"] not in KEYS:
        raise ValueError("Invalid key")
    if a == "type" and (not isinstance(op["text"], str) or not 1 <= len(op["text"]) <= 512 or
                        any(ord(c)<32 for c in op["text"])):
        raise ValueError("Invalid text")
    return op

def bounded(ws, argv, maximum, timeout=15):
    proc = ws._sb.exec(*argv, timeout=timeout, text=False, stderr=ws._devnull)
    output = bytearray()
    for chunk in proc.stdout:
        if len(chunk) + len(output) > maximum:
            raise ValueError("Output too large")
        output.extend(chunk)
    if proc.wait() != 0:
        raise ValueError("Desktop not ready")
    return bytes(output)

def request(ws, op):
    validate(op)
    if ws.profile not in PROFILES:
        raise ValueError("Not a desktop")
    win = ws.profile == "windows-desktop"
    a = op["action"]
    with ws._guard():
        if a == "frame":
            argv = ps(PSPRE+PSCAP) if win else ("env","DISPLAY=:99","scrot","-z","-o","-")
            raw = bounded(ws, argv, MAX_PNG*2)
            data = base64.b64decode(raw.strip(), validate=True) if win else raw
            if len(data)>MAX_PNG or data[:8]!=b"\x89PNG\r\n\x1a\n" or data[16:24] != b"\0\0\x03\xc0\0\0\x02\x1c":
                raise ValueError("Invalid desktop frame")
            return {"width":WIDTH,"height":HEIGHT,"png":base64.b64encode(data).decode("ascii")}
        if win:
            if a == "click":
                cmd = PSMOUSE+f"[Windows.Forms.Cursor]::Position=New-Object Drawing.Point({op['x']*2},{op['y']*2});[Mouse]::mouse_event(2,0,0,0,0);[Mouse]::mouse_event(4,0,0,0,0)"
            elif a == "type":
                s = base64.b64encode(op["text"].encode("utf-8")).decode("ascii")
                cmd = f"[Windows.Forms.Clipboard]::SetText([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('{s}')));[Windows.Forms.SendKeys]::SendWait('^v')"
            else:
                cmd = f"[Windows.Forms.SendKeys]::SendWait('{KEYS[op['key']][1]}')"
            argv = ps(PSPRE+cmd)
        else:
            args = (["mousemove",str(op["x"]),str(op["y"]),"click","1"] if a == "click" else
                    ["type","--clearmodifiers","--",op["text"]] if a == "type" else
                    ["key","--clearmodifiers",KEYS[op["key"]][0]])
            argv = ("env","DISPLAY=:99","xdotool",*args)
        bounded(ws, argv, 1024)
        # Dispatch succeeded, not evidence the active application saved or accepted input.
        return {"dispatched":True}

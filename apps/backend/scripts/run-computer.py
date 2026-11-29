#!/usr/bin/python3 -I
import base64
from contextlib import contextmanager
import fcntl
import io
import json
import os
from pathlib import Path
import pwd
import re
import secrets
import signal
import stat
import struct
import subprocess
import sys
import tempfile
import time

from PIL import Image, ImageDraw

ROOT = Path("/tmp/shiba-run-computer")
DISPLAY_SIZES = {
    "1024x768": (1024, 768),
    "1280x800": (1280, 800),
    "1440x900": (1440, 900),
    "1920x1080": (1920, 1080),
}
DEFAULT_WIDTH, DEFAULT_HEIGHT = DISPLAY_SIZES["1280x800"]
MAX_PNG_BYTES = 375_000
MAX_MP4_BYTES = 8_000_000
MAX_STEPS = 12
MAX_LEASE_MS = 600_000
X_DISPLAY = ":0"
X_PATH = "/usr/bin"
CHROME = "/opt/chrome-linux64/chrome"
FFMPEG = "/usr/bin/ffmpeg"
CLOUDFLARE_EGRESS_CA = Path("/etc/cloudflare/certs/cloudflare-containers-ca.crt")
SHOT_ARGV = [["scrot", "-o", "/tmp/shiba-screen.png"], ["base64", "-w0", "/tmp/shiba-screen.png"]]
BUTTONS = {"left": "1", "middle": "2", "right": "3"}
RISKS = {"submit", "buy", "delete"}
KEY = r"(?:[a-z0-9]|F(?:[1-9]|[12][0-9]|3[0-5])|Return|Escape|Tab|space|BackSpace|Delete|Insert|Home|End|Page_Up|Page_Down|Left|Right|Up|Down|Print|plus|minus|Shift|Alt|Ctrl|Meta|Super)"
CHORD = re.compile(rf"{KEY}(?:\+{KEY}){{0,7}}", re.ASCII | re.IGNORECASE)
UNAVAILABLE = "Computer desktop unavailable."
PAUSED = "Computer paused while a human controls it."
NO_HUMAN_LEASE = "Human control lease is not active."
RISKY_NEEDS_CONFIRM = "A submit, buy, or delete click requires confirm:true."


class ComputerError(Exception):
    def __init__(self, code, message):
        self.code = code
        super().__init__(message)


def require(condition):
    if not condition:
        raise ComputerError(64, "Invalid computer request.")


def now_ms():
    return time.time_ns() // 1_000_000


def valid_display(width, height):
    return (width, height) in DISPLAY_SIZES.values()


def write_display(width, height):
    (ROOT / "display.json").write_text(json.dumps({"width": width, "height": height}, separators=(",", ":")))


def display_size():
    try:
        data = json.loads((ROOT / "display.json").read_text())
        width, height = data.get("width"), data.get("height")
        if type(width) is int and type(height) is int and valid_display(width, height):
            return width, height
    except (OSError, ValueError, TypeError):
        pass
    return DEFAULT_WIDTH, DEFAULT_HEIGHT


@contextmanager
def desktop_lock(start=False):
    if start:
        try:
            ROOT.mkdir(mode=0o700)
        except FileExistsError:
            pass
        else:
            ROOT.chmod(0o711)
    info = ROOT.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.geteuid() or info.st_mode & 0o022:
        raise ComputerError(69, UNAVAILABLE)
    with os.fdopen(os.open(ROOT / "lock", os.O_CREAT | os.O_NOFOLLOW | os.O_RDWR, 0o600), "r+") as lock:
        deadline = time.monotonic() + 4
        while True:
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                if time.monotonic() >= deadline:
                    raise ComputerError(69, UNAVAILABLE) from None
                time.sleep(0.05)
        yield


def x_env(home=None):
    return {
        "PATH": "/usr/bin:/bin",
        "LANG": "C.UTF-8",
        "DISPLAY": X_DISPLAY,
        "HOME": str(home or ROOT),
        "XAUTHORITY": str((home or ROOT) / "Xauthority"),
    }


def x_command(argv, stdin=None, timeout=9):
    return subprocess.run(
        [f"{X_PATH}/{argv[0]}", *argv[1:]],
        env=x_env(), cwd=ROOT, input=stdin, stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL, timeout=timeout,
    ).returncode


def desktop_ready():
    return (ROOT / "ready").is_file() and x_command(["xdpyinfo"], timeout=2) == 0


def start_desktop(width, height):
    if (ROOT / "ready").exists():
        if not desktop_ready():
            raise ComputerError(69, UNAVAILABLE)
        if display_size() != (width, height):
            raise ComputerError(64, "Computer display size cannot change after start.")
        return
    desktop = pwd.getpwnam("shiba-desktop")
    home = Path(tempfile.mkdtemp(prefix="browser-", dir=ROOT))
    runtime = home / "runtime"
    runtime.mkdir(mode=0o700)
    cookie = struct.pack(">H", 0xffff) + b"".join(
        struct.pack(">H", len(field)) + field
        for field in (b"", b"0", b"MIT-MAGIC-COOKIE-1", secrets.token_bytes(16))
    )
    for path in (ROOT / "Xauthority", home / "Xauthority"):
        path.write_bytes(cookie)
        path.chmod(0o600)
    for path in (home, runtime, home / "Xauthority"):
        os.chown(path, desktop.pw_uid, desktop.pw_gid)
    browser_env = {**x_env(home), "XDG_RUNTIME_DIR": str(runtime)}
    browser_user = {"user": desktop.pw_uid, "group": desktop.pw_gid, "extra_groups": []}
    if CLOUDFLARE_EGRESS_CA.is_file():
        nssdb = home / ".local/share/pki/nssdb"
        commands = [
            (["/usr/bin/mkdir", "-p", str(nssdb)], None),
            (["/usr/bin/certutil", "-N", "-d", f"sql:{nssdb}", "--empty-password"], None),
            (["/usr/bin/certutil", "-A", "-d", f"sql:{nssdb}", "-t", "C,,", "-n",
              "Cloudflare Containers egress"], CLOUDFLARE_EGRESS_CA.read_bytes()),
        ]
        for argv, stdin in commands:
            subprocess.run(argv, input=stdin, cwd=home, env=browser_env, stdout=subprocess.DEVNULL,
                           stderr=subprocess.DEVNULL, check=True, timeout=2, **browser_user)
    processes = []

    def launch(argv, env, cwd=ROOT, **identity):
        proc = subprocess.Popen(
            argv, cwd=cwd, env=env, stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            start_new_session=True, **identity,
        )
        processes.append(proc)
        return proc

    def wait_for(command, deadline):
        while time.monotonic() < deadline and all(proc.poll() is None for proc in processes):
            if x_command(command, timeout=1) == 0:
                return True
            time.sleep(0.1)
        return False

    try:
        deadline = time.monotonic() + 16
        write_display(width, height)
        launch([f"{X_PATH}/Xvfb", X_DISPLAY, "-screen", "0", f"{width}x{height}x24",
                "-nolisten", "tcp", "-noreset", "-auth", str(ROOT / "Xauthority")], x_env())
        if not wait_for(["xdpyinfo"], deadline):
            raise ComputerError(69, UNAVAILABLE)
        launch([f"{X_PATH}/openbox", "--sm-disable"], x_env())
        raw_recording = ROOT / "recording.raw.mp4"
        recording = launch([
            FFMPEG, "-hide_banner", "-loglevel", "error",
            "-f", "x11grab", "-draw_mouse", "1", "-video_size", f"{width}x{height}",
            "-framerate", "6", "-i", X_DISPLAY,
            "-an", "-vf", "format=yuv420p", "-c:v", "libx264", "-preset", "ultrafast",
            "-crf", "34", "-movflags", "+faststart", "-y", str(raw_recording),
        ], x_env())
        (ROOT / "recording.pid").write_text(str(recording.pid))
        (ROOT / "recording-start").write_text(str(time.time()))
        (ROOT / "recording-events.jsonl").write_text("")
        launch([
            CHROME, "--no-sandbox", "--disable-dev-shm-usage", "--disable-background-networking",
            "--disable-component-update", "--disable-sync", "--disable-extensions", "--disable-quic",
            "--disable-domain-reliability", "--disable-breakpad", "--disable-features=MediaRouter",
            "--no-first-run", "--no-default-browser-check", "--start-maximized",
            f"--user-data-dir={home / 'profile'}", "about:blank",
        ], browser_env, cwd=home, **browser_user)
        if not wait_for(["xdotool", "search", "--onlyvisible", "--class", "^chromium-browser$"], deadline):
            raise ComputerError(69, UNAVAILABLE)
        (ROOT / "ready").touch()
    except BaseException:
        for proc in reversed(processes):
            try:
                os.killpg(proc.pid, 15)
            except ProcessLookupError:
                pass
        raise


def recording_offset():
    try:
        return max(0.0, time.time() - float((ROOT / "recording-start").read_text()))
    except (OSError, ValueError):
        return None


def record_event(label):
    offset = recording_offset()
    if offset is None:
        return
    try:
        with os.fdopen(os.open(ROOT / "recording-events.jsonl", os.O_CREAT | os.O_APPEND | os.O_NOFOLLOW | os.O_WRONLY, 0o600), "a") as events:
            events.write(json.dumps({"at": round(offset, 3), "label": label}, separators=(",", ":")) + "\n")
    except OSError:
        pass


def click_position(argv):
    if len(argv) != 2:
        return None
    move, click = argv
    if len(move) == 4 and move[:2] == ["xdotool", "mousemove"] and len(click) == 3 and click[:2] == ["xdotool", "click"]:
        try:
            return int(move[2]), int(move[3])
        except ValueError:
            return None
    return None


def mark_cursor(actor, argv):
    position = click_position(argv)
    if position is None:
        return
    path = ROOT / "cursor.json"
    if actor == "human":
        path.unlink(missing_ok=True)
        return
    if actor == "agent":
        x, y = position
        path.write_text(json.dumps({"x": x, "y": y}, separators=(",", ":")))


def cursor_position():
    if active_lease():
        return None
    try:
        data = json.loads((ROOT / "cursor.json").read_text())
        x, y = data.get("x"), data.get("y")
        width, height = display_size()
        if type(x) is int and type(y) is int and 0 <= x < width and 0 <= y < height:
            return x, y
    except (OSError, ValueError, TypeError):
        pass
    return None


def png(retain):
    fd, temp = tempfile.mkstemp(suffix=".png", dir=ROOT)
    os.close(fd)
    file = Path(temp)
    try:
        if x_command(["scrot", "-o", str(file)]) != 0:
            raise ComputerError(69, UNAVAILABLE)
        data = file.read_bytes()
        cursor = cursor_position()
        if cursor is not None:
            with Image.open(file) as image:
                rgb = image.convert("RGB")
            draw = ImageDraw.Draw(rgb)
            x, y = cursor
            draw.ellipse((x - 12, y - 12, x + 12, y + 12), outline=(255, 72, 0), width=3)
            draw.ellipse((x - 3, y - 3, x + 3, y + 3), fill=(255, 255, 255), outline=(255, 72, 0))
            encoded = io.BytesIO()
            rgb.save(encoded, format="PNG", optimize=True)
            data = encoded.getvalue()
            file.write_bytes(data)
        if len(data) > MAX_PNG_BYTES:
            if cursor is None:
                with Image.open(file) as image:
                    rgb = image.convert("RGB")
            for bits in (8, 6, 4, 2, 1):
                out = io.BytesIO()
                rgb.quantize(colors=2**bits).save(out, format="PNG", optimize=True, bits=bits)
                data = out.getvalue()
                if len(data) <= MAX_PNG_BYTES:
                    break
            file.write_bytes(data)
        if len(data) > MAX_PNG_BYTES or not data.startswith(b"\x89PNG\r\n\x1a\n"):
            raise ComputerError(69, UNAVAILABLE)
        if retain:
            file.replace(ROOT / "latest.png")
        return data
    finally:
        file.unlink(missing_ok=True)


def natural(value, minimum, maximum):
    return (
        isinstance(value, str) and re.fullmatch(r"(?:0|[1-9][0-9]{0,15})", value)
        and minimum <= int(value) <= maximum
    )


def valid_text(value):
    return (isinstance(value, str) and value and "\x00" not in value
            and len(value.encode("utf-16-le")) <= 8_000)


def action_label(kind, argv):
    if kind == "shot":
        return "shot"
    if kind == "type":
        return "type"
    if click_position(argv) is not None:
        return "click"
    if argv and argv[0][:2] == ["xdotool", "key"]:
        return "key"
    return "scroll"


def action_argv(commands):
    require(isinstance(commands, list) and 1 <= len(commands) <= 2)
    require(all(isinstance(a, list) and all(isinstance(x, str) for x in a) for a in commands))
    if commands == SHOT_ARGV:
        return "shot", []
    width, height = display_size()
    if len(commands) == 2:
        move, click = commands
        if len(move) == 4 and move[:2] == ["xdotool", "mousemove"]:
            require(all(natural(value, 0, 100_000) for value in move[2:]))
            require(int(move[2]) < width and int(move[3]) < height)
            require(len(click) == 3 and click[:2] == ["xdotool", "click"] and click[2] in ("1", "2", "3"))
            return "input", commands
    elif len(commands[0]) == 6 and commands[0][:5] == ["xdotool", "type", "--delay", "15", "--"]:
        require(valid_text(commands[0][5]))
        return "type", commands
    elif commands[0][:2] == ["xdotool", "key"]:
        keys = commands[0][2:]
        require(1 <= len(keys) <= 16 and all(CHORD.fullmatch(key) for key in keys))
        return "input", commands
    for argv in commands:
        require(
            len(argv) == 5 and argv[:3] == ["xdotool", "click", "--repeat"]
            and natural(argv[3], 1, 100) and argv[4] in ("4", "5", "6", "7")
        )
    require(len(commands) == 1 or (commands[0][4] in ("4", "5") and commands[1][4] in ("6", "7")))
    return "input", commands


def validate_click(data, width, height):
    require(isinstance(data, dict) and {"x", "y"}.issubset(data.keys()))
    require(set(data.keys()).issubset({"x", "y", "button", "risk", "confirm"}))
    if "confirm" in data:
        require(data["confirm"] is True)
    if "risk" in data:
        require(data["risk"] in RISKS)
        if data.get("confirm") is not True:
            raise ComputerError(64, RISKY_NEEDS_CONFIRM)
    x, y = data["x"], data["y"]
    require(type(x) is int and 0 <= x < width and type(y) is int and 0 <= y < height)
    button = data.get("button", "left")
    require(isinstance(button, str) and button in BUTTONS)
    return x, y, button


def tool_argv(verb, data):
    require(isinstance(data, dict))
    width, height = display_size()
    if verb == "shot":
        require(not data)
        return SHOT_ARGV
    if verb == "click":
        x, y, button = validate_click(data, width, height)
        return [["xdotool", "mousemove", str(x), str(y)], ["xdotool", "click", BUTTONS[button]]]
    if verb == "type":
        require(data.keys() == {"text"} and valid_text(data["text"]))
        return [["xdotool", "type", "--delay", "15", "--", data["text"]]]
    if verb == "key":
        require(data.keys() == {"keys"} and isinstance(data["keys"], str))
        return [["xdotool", "key", *data["keys"].split()]]
    require(verb == "scroll" and data.keys() == {"dx", "dy"})
    dx, dy = data["dx"], data["dy"]
    require(all(type(n) is int and abs(n) <= 100_000 for n in (dx, dy)) and (dx != 0 or dy != 0))
    return [["xdotool", "click", "--repeat", str(min(100, max(1, (abs(n) + 60) // 120))),
             str(button + (n > 0))] for n, button in ((dy, 4), (dx, 6)) if n]


def step_argv(step):
    require(isinstance(step, dict) and isinstance(step.get("type"), str))
    kind = step["type"]
    require(kind in ("click", "type", "scroll", "key", "shot"))
    data = {key: value for key, value in step.items() if key != "type"}
    return kind, tool_argv(kind, data)


def steps_argv(data):
    require(isinstance(data, dict) and set(data.keys()).issubset({"type", "steps"}) and "steps" in data)
    require(data.get("type", "steps") == "steps")
    steps = data["steps"]
    require(isinstance(steps, list) and 1 <= len(steps) <= MAX_STEPS)
    return [step_argv(step) for step in steps]


def active_lease():
    try:
        return int((ROOT / "lease").read_text()) > now_ms()
    except FileNotFoundError:
        return False


def execute_commands(actor, kind, argv, retain=False, label=None):
    if kind == "shot":
        shot = png(retain)
        record_event(label or f"{actor}_shot")
        return shot
    if kind == "type":
        result = x_command(["xdotool", "type", "--delay", "1", "--file", "-"], stdin=argv[0][5].encode())
    else:
        result = next((code for command in argv if (code := x_command(command)) != 0), 0)
    if result != 0:
        raise ComputerError(69, UNAVAILABLE)
    mark_cursor(actor, argv)
    record_event(label or f"{actor}_{action_label(kind, argv)}")
    return None


def check_action_allowed(actor, kind):
    if not desktop_ready():
        raise ComputerError(69, UNAVAILABLE)
    leased = active_lease()
    if actor == "agent" and leased:
        raise ComputerError(75, PAUSED)
    if actor == "human" and kind != "shot" and not leased:
        raise ComputerError(69, NO_HUMAN_LEASE)


def perform_action(actor, commands, retain=False):
    require(actor in ("agent", "human", "view"))
    kind, argv = action_argv(commands)
    require(actor != "view" or kind == "shot")
    with desktop_lock():
        check_action_allowed(actor, kind)
        return execute_commands(actor, kind, argv, retain)


def perform_steps(actor, data):
    require(actor in ("agent", "human"))
    converted = steps_argv(data)
    shot = None
    with desktop_lock():
        check_action_allowed(actor, "input")
        for index, (kind, argv) in enumerate(converted, 1):
            label = f"{actor}_step_{index}_{'shot' if kind == 'shot' else action_label(kind, argv)}"
            result = execute_commands(actor, kind, argv, retain=True, label=label)
            if result is not None:
                shot = result
    response = {"ok": True, "steps": len(converted)}
    if shot is not None:
        response["screenshotBase64"] = base64.b64encode(shot).decode("ascii")
    return response


def set_control(mode, value):
    require(mode in ("take", "release") and natural(value, 0, 9_999_999_999_999))
    with desktop_lock():
        if not desktop_ready():
            raise ComputerError(69, UNAVAILABLE)
        if mode == "take":
            now = now_ms()
            require(now < int(value) <= now + MAX_LEASE_MS)
        else:
            require(value == "0")
        (ROOT / "lease").write_text(value)
        if mode == "take":
            (ROOT / "cursor.json").unlink(missing_ok=True)


def parse_json(value):
    require(len(value) <= 32_768)
    return json.loads(value)


def read_recording_events(duration):
    events = []
    try:
        for line in (ROOT / "recording-events.jsonl").read_text().splitlines():
            try:
                event = json.loads(line)
            except ValueError:
                continue
            at, label = event.get("at"), event.get("label")
            if isinstance(at, (int, float)) and isinstance(label, str) and 0 <= at <= max(duration, 1):
                events.append((float(at), re.sub(r"[^A-Za-z0-9_. -]", "", label)[:80] or "step"))
    except OSError:
        pass
    events.sort()
    return events[:100]


def finish_recording():
    with desktop_lock():
        raw = ROOT / "recording.raw.mp4"
        final = ROOT / "recording.mp4"
        pid_path = ROOT / "recording.pid"
        try:
            pid = int(pid_path.read_text())
        except (OSError, ValueError):
            raise ComputerError(69, UNAVAILABLE) from None
        try:
            os.kill(pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
        deadline = time.monotonic() + 8
        while time.monotonic() < deadline:
            try:
                os.kill(pid, 0)
            except ProcessLookupError:
                break
            time.sleep(0.1)
        try:
            os.kill(pid, 0)
            os.kill(pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        if not raw.is_file() or raw.stat().st_size == 0:
            raise ComputerError(69, UNAVAILABLE)
        started = float((ROOT / "recording-start").read_text())
        duration = max(1.0, time.time() - started)
        events = read_recording_events(duration)
        metadata = ROOT / "recording-metadata.txt"
        lines = [";FFMETADATA1"]
        if events:
            for index, (at, label) in enumerate(events):
                end = events[index + 1][0] if index + 1 < len(events) else duration
                lines.extend([
                    "[CHAPTER]",
                    "TIMEBASE=1/1000",
                    f"START={int(at * 1000)}",
                    f"END={max(int(at * 1000) + 1, int(end * 1000))}",
                    f"title={label}",
                ])
        metadata.write_text("\n".join(lines) + "\n")
        result = subprocess.run(
            [FFMPEG, "-hide_banner", "-loglevel", "error", "-y", "-i", str(raw),
             "-i", str(metadata), "-map_metadata", "1", "-map_chapters", "1", "-codec", "copy", str(final)],
            cwd=ROOT, env={"PATH": "/usr/bin:/bin"}, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=20,
        )
        if result.returncode != 0 or not final.is_file():
            raise ComputerError(69, UNAVAILABLE)
        data = final.read_bytes()
        if len(data) > MAX_MP4_BYTES or len(data) < 12 or data[4:8] != b"ftyp":
            raise ComputerError(69, UNAVAILABLE)
        sys.stdout.buffer.write(base64.b64encode(data))


def parse_display_args(args):
    if len(args) == 1:
        return DEFAULT_WIDTH, DEFAULT_HEIGHT
    require(len(args) == 3 and natural(args[1], 1, 10_000) and natural(args[2], 1, 10_000))
    width, height = int(args[1]), int(args[2])
    require(valid_display(width, height))
    return width, height


def main(args):
    if args and args[0] == "start":
        width, height = parse_display_args(args)
        with desktop_lock(start=True):
            start_desktop(width, height)
        return
    if args == ["evidence"]:
        with desktop_lock():
            with os.fdopen(os.open(ROOT / "latest.png", os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as file:
                if not stat.S_ISREG(os.fstat(file.fileno()).st_mode):
                    raise ComputerError(69, UNAVAILABLE)
                shot = file.read(MAX_PNG_BYTES + 1)
            if len(shot) > MAX_PNG_BYTES or not shot.startswith(b"\x89PNG\r\n\x1a\n"):
                raise ComputerError(69, UNAVAILABLE)
            sys.stdout.buffer.write(base64.b64encode(shot))
        return
    if args == ["recording"]:
        finish_recording()
        return
    require(len(args) == 3)
    command, verb, payload = args
    if command == "action":
        shot = perform_action(verb, parse_json(payload))
        if shot is not None:
            sys.stdout.buffer.write(base64.b64encode(shot))
    elif command == "steps":
        print(json.dumps(perform_steps(verb, parse_json(payload)), separators=(",", ":")))
    elif command == "control":
        set_control(verb, payload)
    else:
        require(command == "tool")
        if verb == "run_steps":
            print(json.dumps(perform_steps("agent", parse_json(payload)), separators=(",", ":")))
            return
        shot = perform_action("agent", tool_argv(verb, parse_json(payload)), retain=True)
        if shot is not None:
            print(ROOT / "latest.png")


if __name__ == "__main__":
    os.umask(0o077)
    try:
        main(sys.argv[1:])
    except ComputerError as error:
        print(error, file=sys.stderr)
        sys.exit(error.code)
    except (UnicodeError, json.JSONDecodeError, RecursionError):
        print("Invalid computer request.", file=sys.stderr)
        sys.exit(64)
    except (OSError, ValueError, KeyError, subprocess.SubprocessError):
        print(UNAVAILABLE, file=sys.stderr)
        sys.exit(69)

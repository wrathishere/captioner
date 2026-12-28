"""Shared helpers: paths, tool locations, atomic JSON, cancellable jobs."""
import json
import os
import shutil
import subprocess
import tempfile
import threading
from pathlib import Path

NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


class Cancelled(Exception):
    pass


class UserError(Exception):
    """An error whose message is shown to the user as-is."""


class Job:
    def __init__(self, emit=None):
        self._emit = emit or (lambda *a: None)
        self.cancelled = threading.Event()
        self.process = None

    def progress(self, fraction, message=""):
        fraction = None if fraction is None else max(0.0, min(1.0, fraction))
        self._emit(fraction, message)

    def check(self):
        if self.cancelled.is_set():
            raise Cancelled()

    def cancel(self):
        self.cancelled.set()
        if self.process and self.process.poll() is None:
            self.process.kill()


def data_dir() -> Path:
    base = os.environ.get("CAPTION_STUDIO_DATA")
    path = Path(base) if base else Path.home() / ".caption-studio"
    path.mkdir(parents=True, exist_ok=True)
    return path


def tool(name: str) -> str:
    exe = name + (".exe" if os.name == "nt" else "")
    folder = os.environ.get("CAPTION_STUDIO_FFMPEG")
    if folder and (Path(folder) / exe).exists():
        return str(Path(folder) / exe)
    found = shutil.which(name)
    if not found:
        raise UserError(f"{name} is missing. Reinstall Caption Studio.")
    return found


def run(cmd, **kw):
    return subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, creationflags=NO_WINDOW, **kw)


def read_json(path, default):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except FileNotFoundError:
        return default
    except (ValueError, OSError):
        # Keep the unreadable file for recovery instead of overwriting it later.
        try:
            os.replace(path, str(path) + ".corrupt")
        except OSError:
            pass
        return default


def write_json(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        json.dump(value, handle, ensure_ascii=False, indent=1)
    os.replace(tmp, path)

"""Projects, settings and style presets, stored as JSON in the user's data folder."""
import re
import threading
import time
import uuid

from .ass import DEFAULT_STYLE
from .common import UserError, data_dir, read_json, write_json

SCHEMA = 1
_lock = threading.Lock()


def _style(**changes):
    return {**DEFAULT_STYLE, **changes}


BUILTIN_PRESETS = {
    "Clean": _style(wordEffect="none", outline=0.3),
    "Creator Pop": _style(font="Montserrat", uppercase=True, size=7.0, animation="pop", outline=0.6, y=72.0),
    "Karaoke": _style(font="Poppins", wordEffect="fill", highlight="#00E5FF", animation="fade"),
    "Word by Word": _style(font="Anton", bold=False, size=8.0, wordEffect="reveal-highlight", animation="none", uppercase=True),
    "Subtitle Box": _style(font="Inter", size=4.8, bold=False, box=True, outline=0.0, wordEffect="none", y=88.0),
    "Slide In": _style(font="Bebas Neue", bold=False, size=8.0, animation="slide", highlight="#7CFF6B"),
}


def _project_path(project_id):
    if not re.fullmatch(r"[0-9a-f]{12}", project_id or ""):
        raise UserError("Invalid project.")
    return data_dir() / "projects" / f"{project_id}.json"


def create_project(video):
    name = re.split(r"[\\/]", video["path"])[-1].rsplit(".", 1)[0]
    project = {"schema": SCHEMA, "id": uuid.uuid4().hex[:12], "name": name, "video": video,
               "language": None, "active": "original", "tracks": {"original": []},
               "style": dict(DEFAULT_STYLE)}
    return save_project(project)


def save_project(project):
    project["updated"] = time.time()
    write_json(_project_path(project["id"]), project)
    return project


def load_project(project_id):
    project = read_json(_project_path(project_id), None)
    if not project:
        raise UserError("This project could not be opened.")
    if project.get("schema", 1) > SCHEMA:
        raise UserError("This project was made by a newer version of Caption Studio.")
    project["style"] = {**DEFAULT_STYLE, **project.get("style", {})}
    return project


def list_projects():
    items = []
    for path in (data_dir() / "projects").glob("*.json"):
        project = read_json(path, None)
        if project and "video" in project:
            items.append({k: project.get(k) for k in ("id", "name", "updated")}
                         | {"path": project["video"]["path"]})
    return sorted(items, key=lambda p: p["updated"] or 0, reverse=True)


def delete_project(project_id):
    _project_path(project_id).unlink(missing_ok=True)


def presets():
    user = read_json(data_dir() / "presets.json", {})
    return {"builtin": BUILTIN_PRESETS, "user": user}


def save_preset(name, style):
    name = name.strip()
    if not name or name in BUILTIN_PRESETS:
        raise UserError("Choose a new name for the preset.")
    with _lock:
        user = presets()["user"]
        user[name] = style
        write_json(data_dir() / "presets.json", user)


def delete_preset(name):
    with _lock:
        user = presets()["user"]
        user.pop(name, None)
        write_json(data_dir() / "presets.json", user)


def settings(changes=None):
    with _lock:
        path = data_dir() / "settings.json"
        value = {"model": None, "device": "auto", "maxChars": 42, "maxWords": 8,
                 "export": {"resolution": "source", "quality": "balanced", "codec": "h264", "encoder": "auto"}}
        value.update(read_json(path, {}))
        if changes:
            value.update(changes)
            write_json(path, value)
        return value

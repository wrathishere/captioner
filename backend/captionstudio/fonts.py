"""Font catalogue: bundled fonts plus installed Windows fonts.

Preview and render are both given the exact same font files.
"""
import functools
import os
import shutil
from pathlib import Path

from fontTools.ttLib import TTCollection, TTFont

FALLBACKS = ["Noto Sans", "Noto Sans Devanagari", "Nirmala UI", "Microsoft YaHei",
             "Malgun Gothic", "Yu Gothic", "Segoe UI", "Segoe UI Symbol", "DejaVu Sans"]
# Windows families worth offering; scanning everything would flood the picker.
SYSTEM_FAMILIES = {"Arial", "Arial Black", "Segoe UI", "Impact", "Georgia", "Verdana",
                   "Trebuchet MS", "Times New Roman", "Courier New", "Comic Sans MS",
                   "Calibri", "Nirmala UI", "Microsoft YaHei", "Malgun Gothic",
                   "Yu Gothic", "Segoe UI Symbol"}


def font_dirs():
    bundled = os.environ.get("CAPTION_STUDIO_FONTS")
    dirs = []
    if bundled:
        dirs.append((Path(bundled), False))
    if os.name == "nt":
        dirs.append((Path(os.environ.get("WINDIR", r"C:\Windows")) / "Fonts", True))
    else:
        dirs.append((Path("/usr/share/fonts/truetype/dejavu"), True))
    return dirs


def _faces(path):
    if path.suffix.lower() == ".ttc":
        return TTCollection(str(path), lazy=True).fonts
    return [TTFont(str(path), lazy=True)]


@functools.lru_cache(maxsize=1)
def catalogue():
    """{family: {"files": [path], "system": bool}}"""
    result = {}
    for folder, system in font_dirs():
        if not folder.is_dir():
            continue
        for path in sorted(folder.rglob("*")):
            if path.suffix.lower() not in (".ttf", ".otf", ".ttc"):
                continue
            try:
                for face in _faces(path):
                    family = face["name"].getDebugName(1)
                    if not family or (system and os.name == "nt" and family not in SYSTEM_FAMILIES):
                        continue
                    entry = result.setdefault(family, {"files": [], "system": system})
                    if entry["system"] == system and str(path) not in entry["files"]:
                        entry["files"].append(str(path))
            except Exception:
                continue  # a damaged system font must not break the app
    return result


def families():
    return sorted(catalogue(), key=lambda f: (catalogue()[f]["system"], f))


@functools.lru_cache(maxsize=64)
def coverage(family):
    entry = catalogue().get(family)
    if not entry:
        return frozenset()
    try:
        return frozenset(_faces(Path(entry["files"][0]))[0].getBestCmap() or {})
    except Exception:
        return frozenset()


def family_for(text, preferred):
    """The preferred family, or a fallback that can draw this text."""
    needed = {ord(c) for c in text if not c.isspace() and ord(c) not in (0x200C, 0x200D)}
    if not needed or needed <= coverage(preferred):
        return preferred
    for family in FALLBACKS:
        if needed <= coverage(family):
            return family
    return preferred


def files_for(used):
    files = []
    for family in used:
        files += catalogue().get(family, {}).get("files", [])
    return list(dict.fromkeys(files))


def copy_to(used, folder):
    Path(folder).mkdir(parents=True, exist_ok=True)
    for i, path in enumerate(files_for(used)):
        shutil.copy(path, Path(folder) / f"{i}_{Path(path).name}")

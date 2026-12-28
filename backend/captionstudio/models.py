"""Download, list and delete speech and translation models."""
import json
import shutil
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path

from .common import Cancelled, UserError, data_dir, read_json, write_json

HF = "https://huggingface.co"
ARGOS_INDEX = "https://raw.githubusercontent.com/argosopentech/argospm-index/main/index.json"
WHISPER = {
    "tiny": {"repo": "Systran/faster-whisper-tiny", "size": "75 MB", "note": "Fastest, rough accuracy. 4 GB RAM."},
    "base": {"repo": "Systran/faster-whisper-base", "size": "145 MB", "note": "Fast drafts. 6 GB RAM."},
    "small": {"repo": "Systran/faster-whisper-small", "size": "485 MB", "note": "Good balance on 8-16 GB RAM."},
    "medium": {"repo": "Systran/faster-whisper-medium", "size": "1.5 GB", "note": "More accurate, slow on CPU. 16 GB RAM."},
    "large-v3-turbo": {"repo": "mobiuslabsgmbh/faster-whisper-large-v3-turbo", "size": "1.6 GB", "note": "Near-best accuracy. NVIDIA GPU recommended."},
    "large-v3": {"repo": "Systran/faster-whisper-large-v3", "size": "3.1 GB", "note": "Best accuracy. 6 GB+ VRAM recommended."},
}
WHISPER_FILES = ("config.json", "model.bin", "tokenizer.json", "preprocessor_config.json", "vocabulary.")


def whisper_dir(name):
    return data_dir() / "models" / "whisper" / name


def translation_root():
    return data_dir() / "models" / "translation"


def _open(url):
    request = urllib.request.Request(url, headers={"User-Agent": "CaptionStudio"})
    try:
        return urllib.request.urlopen(request, timeout=60)
    except (urllib.error.URLError, OSError) as error:
        raise UserError(f"Download failed ({getattr(error, 'reason', error)}). "
                        "Check your internet connection and try again.") from None


def download_file(url, target, job, done=0, total=None):
    """Stream to a .part file so a half download is never mistaken for a model."""
    target = Path(target)
    target.parent.mkdir(parents=True, exist_ok=True)
    partial = target.with_name(target.name + ".part")
    received = 0
    try:
        with _open(url) as response, open(partial, "wb") as handle:
            length = int(response.headers.get("Content-Length") or 0)
            total = total or length
            while chunk := response.read(1024 * 256):
                job.check()
                handle.write(chunk)
                received += len(chunk)
                job.progress((done + received) / total if total else None,
                             f"Downloading {target.name}")
        if length and received != length:
            raise UserError("The download was cut off. Please try again.")
        partial.replace(target)
    finally:
        partial.unlink(missing_ok=True)
    return received


def installed_whisper():
    root = data_dir() / "models" / "whisper"
    return [n for n in WHISPER if (root / n / "complete").exists()]


def download_whisper(name, job):
    if name not in WHISPER:
        raise UserError("Unknown model.")
    repo = WHISPER[name]["repo"]
    with _open(f"{HF}/api/models/{repo}/tree/main") as response:
        tree = json.load(response)
    files = [f for f in tree if f["type"] == "file" and f["path"].startswith(WHISPER_FILES)]
    if not any(f["path"] == "model.bin" for f in files):
        raise UserError("The model listing was incomplete. Try again later.")
    total = sum(f["size"] for f in files)
    folder = whisper_dir(name)
    if shutil.disk_usage(data_dir()).free < total * 1.1:
        raise UserError("Not enough free disk space for this model.")
    done = 0
    for item in files:
        target = folder / item["path"]
        if not (target.exists() and target.stat().st_size == item["size"]):
            download_file(f"{HF}/{repo}/resolve/main/{urllib.parse.quote(item['path'])}",
                          target, job, done, total)
        done += item["size"]
    (folder / "complete").write_text("ok")


def translation_index(refresh=False):
    cache = data_dir() / "models" / "translation-index.json"
    index = None if refresh else read_json(cache, None)
    if index is None:
        with _open(ARGOS_INDEX) as response:
            index = json.load(response)
        index = [{"id": f"{p['from_code']}_{p['to_code']}", "from": p["from_code"],
                  "to": p["to_code"], "fromName": p["from_name"], "toName": p["to_name"],
                  "url": p["links"][0]}
                 for p in index if p.get("type", "translate") == "translate"
                 and p.get("links") and p.get("from_code")]
        write_json(cache, index)
    return index


def installed_translation():
    root = translation_root()
    result = []
    if root.is_dir():
        for folder in root.iterdir():
            info = read_json(folder / "installed.json", None)
            if info:
                result.append(info)
    return result


def _safe_extract(archive, folder):
    base = folder.resolve()
    with zipfile.ZipFile(archive) as bundle:
        for member in bundle.namelist():
            if not (base / member).resolve().is_relative_to(base):
                raise UserError("The language pack is invalid.")
        bundle.extractall(base)


def install_translation_archive(archive, info):
    target = translation_root() / info["id"]
    staging = translation_root() / (info["id"] + ".tmp")
    shutil.rmtree(staging, ignore_errors=True)
    staging.mkdir(parents=True)
    try:
        _safe_extract(archive, staging)
        model = next(staging.rglob("model.bin"), None)
        if not model:
            raise UserError("The language pack has no model in it.")
        package = model.parent.parent
        if not (package / "sentencepiece.model").exists():
            raise UserError("This language pack uses a tokenizer Caption Studio does not support yet.")
        shutil.rmtree(target, ignore_errors=True)
        package.rename(target)
        write_json(target / "installed.json", {k: info[k] for k in
                   ("id", "from", "to", "fromName", "toName")})
    finally:
        shutil.rmtree(staging, ignore_errors=True)


def download_translation(pair_id, job):
    info = next((p for p in translation_index() if p["id"] == pair_id), None)
    if not info:
        raise UserError("That language pair is not available.")
    archive = translation_root() / f"{pair_id}.argosmodel"
    try:
        download_file(info["url"], archive, job)
        job.progress(None, "Installing")
        install_translation_archive(archive, info)
    finally:
        archive.unlink(missing_ok=True)


def delete_model(kind, name):
    root = (data_dir() / "models" / kind).resolve()
    target = (root / name).resolve()
    if kind not in ("whisper", "translation") or target.parent != root:
        raise UserError("Unknown model.")
    shutil.rmtree(target, ignore_errors=True)

"""JSON-lines RPC over stdin/stdout, started by the Electron app."""
import json
import logging
import os
import sys
import threading
import traceback
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from captionstudio import fonts, gpu, media, models, render, storage, transcribe, translate  # noqa: E402
from captionstudio.ass import build_ass  # noqa: E402
from captionstudio.common import Cancelled, Job, UserError  # noqa: E402
from captionstudio.srt import to_srt  # noqa: E402


def export_srt(cues, output):
    Path(output).write_text(to_srt(cues), encoding="utf-8-sig", newline="\r\n")
    return output


def preview_ass(cues, style, width, height):
    script, used = build_ass(cues, style, width, height)
    return {"ass": script, "fonts": fonts.files_for(used)}


def system_info():
    return {**gpu.detect(), "fonts": fonts.families(), "whisperModels": models.WHISPER,
            "installedWhisper": models.installed_whisper(),
            "installedTranslation": models.installed_translation()}


METHODS = {
    "system": system_info,
    "probe": media.probe,
    "waveform": media.waveform,
    "preview": preview_ass,
    "exportSrt": export_srt,
    "projects.create": storage.create_project,
    "projects.save": storage.save_project,
    "projects.load": storage.load_project,
    "projects.list": storage.list_projects,
    "projects.delete": storage.delete_project,
    "presets.list": storage.presets,
    "presets.save": storage.save_preset,
    "presets.delete": storage.delete_preset,
    "settings": storage.settings,
    "models.translationIndex": models.translation_index,
    "models.delete": models.delete_model,
}
# Long tasks receive a Job for progress and cancellation.
JOB_METHODS = {
    "transcribe": transcribe.transcribe,
    "translate": translate.translate_cues,
    "render": render.render,
    "proxy": media.make_proxy,
    "models.downloadWhisper": models.download_whisper,
    "models.downloadTranslation": models.download_translation,
}


def preload():
    """Load native libraries before the stdin loop: on Windows, importing them
    from a worker thread while stdin is being read can hang the process."""
    for name in ("numpy", "av", "ctranslate2", "sentencepiece", "faster_whisper"):
        try:
            __import__(name)
        except Exception:
            traceback.print_exc()  # the feature that needs it reports the error later


def main():
    protocol = sys.stdout
    protocol.reconfigure(encoding="utf-8", newline="\n")
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    sys.stdout = sys.stderr  # stray library prints must not corrupt the protocol
    logging.basicConfig(stream=sys.stderr, level=logging.WARNING)
    lock = threading.Lock()
    jobs = {}

    def send(message):
        with lock:
            protocol.write(json.dumps(message, ensure_ascii=False) + "\n")
            protocol.flush()

    def handle(request):
        rid, method, params = request["id"], request["method"], request.get("params") or {}
        try:
            if method in JOB_METHODS:
                result = JOB_METHODS[method](job=jobs[rid], **params)
            else:
                result = METHODS[method](**params)
            send({"id": rid, "result": result})
        except Cancelled:
            send({"id": rid, "error": "Cancelled", "cancelled": True})
        except UserError as error:
            send({"id": rid, "error": str(error)})
        except Exception as error:
            traceback.print_exc()
            send({"id": rid, "error": f"Unexpected error: {error}"})
        finally:
            jobs.pop(rid, None)

    preload()
    for line in sys.stdin:
        try:
            request = json.loads(line)
        except ValueError:
            continue
        if request.get("method") == "cancel":
            job = jobs.get(request.get("params", {}).get("id"))
            if job:
                job.cancel()
            continue
        rid = request["id"]
        if request["method"] in JOB_METHODS:
            jobs[rid] = Job(lambda f, m, rid=rid: send({"event": "progress", "id": rid, "progress": f, "message": m}))
        threading.Thread(target=handle, args=(request,), daemon=True).start()

    for job in list(jobs.values()):  # the app closed: stop child processes
        job.cancel()
    os._exit(0)


if __name__ == "__main__":
    main()

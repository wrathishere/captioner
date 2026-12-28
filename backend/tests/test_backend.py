import json
import os
import subprocess
import sys
import threading
import zipfile
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
os.environ.setdefault("CAPTION_STUDIO_FONTS", str(ROOT / "vendor" / "fonts"))

from captionstudio import ass, cues, fonts, media, models, render, srt, storage, transcribe, translate  # noqa: E402
from captionstudio.common import Cancelled, Job, UserError  # noqa: E402


@pytest.fixture(autouse=True)
def data(tmp_path, monkeypatch):
    monkeypatch.setenv("CAPTION_STUDIO_DATA", str(tmp_path / "data"))


def words(*items):
    return [{"text": t, "start": s, "end": e} for t, s, e in items]


SAMPLE = cues.build_cues(words(("Hello", 0.2, 0.6), ("there,", 0.65, 1.0), ("friend.", 1.1, 1.6),
                               ("नमस्ते", 2.2, 2.8), ("{braces}", 2.9, 3.6)))


@pytest.fixture
def video(tmp_path):
    path = tmp_path / "it's a tëst.mp4"
    subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=4",
                    "-f", "lavfi", "-i", "sine=f=300:d=4", "-shortest", "-pix_fmt", "yuv420p", str(path)], check=True)
    return str(path)


def test_cues_split_on_punctuation_and_pause():
    assert [cues.cue_text(c) for c in SAMPLE] == ["Hello there, friend.", "नमस्ते {braces}"]
    long = words(*[(f"w{i}", i * 0.3, i * 0.3 + 0.2) for i in range(30)])
    result = cues.build_cues(long, max_words=5)
    assert all(len(c["words"]) <= 5 for c in result)
    assert all(a["end"] <= b["start"] for a, b in zip(result, result[1:]))


def test_srt():
    text = srt.to_srt(SAMPLE)
    assert text.startswith("1\n00:00:00,200 --> 00:00:01,600\nHello there, friend.\n")
    assert srt.timestamp(3661.0005) == "01:01:01,000"


@pytest.mark.parametrize("effect", ["none", "highlight", "fill", "reveal", "reveal-highlight"])
@pytest.mark.parametrize("animation", ["none", "fade", "pop", "slide"])
def test_every_style_renders(tmp_path, video, effect, animation):
    out = tmp_path / "out.mp4"
    result = render.render(video, SAMPLE, {"wordEffect": effect, "animation": animation,
                                           "box": animation == "pop"}, str(out), {"encoder": "cpu"}, Job())
    info = media.probe(result["output"])
    assert (info["width"], info["height"], info["audioCodec"]) == (640, 360, "aac")
    assert abs(info["duration"] - 4) < 0.2


def test_missing_glyphs_use_fallback_font():
    script, used = ass.build_ass(SAMPLE, {"font": "Anton", "bold": False}, 640, 360)
    assert "Noto Sans" in used
    assert "\\fnNoto Sans" in script
    assert "\\{braces\\}" in script


def test_render_refuses_to_overwrite_source(video):
    with pytest.raises(UserError):
        render.render(video, SAMPLE, {}, video, {}, Job())


def test_render_cancel_leaves_no_file(tmp_path, video):
    job = Job()
    job.cancel()
    with pytest.raises(Cancelled):
        render.render(video, SAMPLE, {}, str(tmp_path / "c.mp4"), {"encoder": "cpu"}, job)
    assert not list(tmp_path.glob("c*.mp4"))


def test_downscale_keeps_aspect():
    assert render.output_size(1080, 1920, 720) == (720, 1280)
    assert render.output_size(640, 360, 1080) == (640, 360)


def test_proxy_and_waveform(video):
    assert Path(media.make_proxy(video, Job())).stat().st_size > 1000
    assert 70 <= len(media.waveform(video)["peaks"]) <= 90


def fake_model(fail_on=()):
    def load(name, device):
        if device in fail_on:
            raise RuntimeError("cublas64_12.dll not found")
        ws = [SimpleNamespace(word=" Hi", start=0.0, end=0.4), SimpleNamespace(word=" all.", start=0.5, end=0.9)]
        seg = SimpleNamespace(words=ws, end=0.9, text="Hi all.")
        return SimpleNamespace(transcribe=lambda *a, **k: ([seg], SimpleNamespace(duration=1.0, language="en")))
    return load


def test_transcribe_falls_back_to_cpu(monkeypatch):
    monkeypatch.setattr(models, "installed_whisper", lambda: ["tiny"])
    result = transcribe.transcribe("x", "tiny", None, "cuda", {}, Job(), loader=fake_model(fail_on=("cuda",)))
    assert result["device"] == "cpu" and "CPU" in result["notice"]
    assert cues.cue_text(result["cues"][0]) == "Hi all."


def test_transcribe_needs_model():
    with pytest.raises(UserError):
        transcribe.transcribe("x", "tiny", None, "cpu", {}, Job())


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


@pytest.fixture
def server(tmp_path):
    root = tmp_path / "www"
    root.mkdir()
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=str(root)))
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    yield root, f"http://127.0.0.1:{httpd.server_port}"
    httpd.shutdown()


def test_model_download(server, monkeypatch):
    root, url = server
    repo = models.WHISPER["tiny"]["repo"]
    files = {"config.json": b"{}", "model.bin": b"x" * 600000, "vocabulary.txt": b"a", "README.md": b"no"}
    (root / repo / "resolve" / "main").mkdir(parents=True)
    (root / "api" / "models" / repo / "tree").mkdir(parents=True)
    for name, content in files.items():
        (root / repo / "resolve" / "main" / name).write_bytes(content)
    (root / "api" / "models" / repo / "tree" / "main").write_text(
        json.dumps([{"type": "file", "path": n, "size": len(c)} for n, c in files.items()]))
    monkeypatch.setattr(models, "HF", url)
    seen = []
    models.download_whisper("tiny", Job(lambda f, m: seen.append(f)))
    assert models.installed_whisper() == ["tiny"] and seen[-1] == 1.0
    assert not (models.whisper_dir("tiny") / "README.md").exists()
    models.delete_model("whisper", "tiny")
    assert models.installed_whisper() == []


def test_language_pack_install_and_translate(tmp_path):
    archive = tmp_path / "p.argosmodel"
    with zipfile.ZipFile(archive, "w") as z:
        z.writestr("translate-en_es/model/model.bin", "x")
        z.writestr("translate-en_es/sentencepiece.model", "x")
    info = {"id": "en_es", "from": "en", "to": "es", "fromName": "English", "toName": "Spanish"}
    models.install_translation_archive(archive, info)
    assert models.installed_translation() == [info]
    result = translate.translate_cues(SAMPLE, "en", "es", Job(), loader=lambda p: lambda t: ["Hola amigo"] * len(t))
    assert cues.cue_text(result[0]) == "Hola amigo"
    assert result[0]["words"][-1]["end"] == pytest.approx(result[0]["end"], abs=0.01)


def test_pivot_route():
    packs = [{"from": "hi", "to": "en", "id": "hi_en"}, {"from": "en", "to": "fr", "id": "en_fr"}]
    assert translate.find_route("hi", "fr", packs) == ["hi_en", "en_fr"]
    assert translate.find_route("fr", "hi", packs) is None


def test_malicious_archive_rejected(tmp_path):
    archive = tmp_path / "bad.argosmodel"
    with zipfile.ZipFile(archive, "w") as z:
        z.writestr("../../escape.txt", "x")
    with pytest.raises(UserError):
        models.install_translation_archive(archive, {"id": "a_b", "from": "a", "to": "b", "fromName": "", "toName": ""})


def test_projects_presets_settings():
    project = storage.create_project({"path": r"C:\v\clip.mp4"})
    assert project["name"] == "clip"
    assert storage.load_project(project["id"])["style"]["font"] == "Montserrat"
    assert storage.list_projects()[0]["id"] == project["id"]
    storage.save_preset("Mine", project["style"])
    assert "Mine" in storage.presets()["user"]
    storage.delete_preset("Mine")
    storage.settings({"model": "base"})
    assert storage.settings()["model"] == "base"
    with pytest.raises(UserError):
        storage.load_project("../../etc")
    storage.delete_project(project["id"])
    assert storage.list_projects() == []


def test_server_protocol(video):
    env = {**os.environ}
    proc = subprocess.Popen([sys.executable, str(ROOT / "backend" / "server.py")], stdin=subprocess.PIPE,
                            stdout=subprocess.PIPE, env=env, text=True, encoding="utf-8")
    proc.stdin.write(json.dumps({"id": 1, "method": "probe", "params": {"path": video}}) + "\n")
    proc.stdin.flush()
    reply = json.loads(proc.stdout.readline())
    proc.stdin.close()
    proc.wait(timeout=10)
    assert reply["result"]["width"] == 640


def test_box_is_a_separate_layer():
    script, _ = ass.build_ass(SAMPLE, {"box": True, "uppercase": True}, 640, 360)
    assert script.count(",Box,,") == len(SAMPLE) and "HELLO THERE" in script

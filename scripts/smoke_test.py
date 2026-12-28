"""End-to-end test of an installed (or unpacked) build on Windows.

Usage: <bundled python.exe> scripts/smoke_test.py <resources folder>
Downloads the tiny speech model and the English to Spanish pack, speaks a
sentence with Windows text-to-speech, then transcribes, translates and renders.
"""
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

res = Path(sys.argv[1]).resolve()
work = Path(tempfile.mkdtemp(prefix="cs smoke "))
env = {**os.environ, "PYTHONUTF8": "1", "CAPTION_STUDIO_DATA": str(work / "data"),
       "CAPTION_STUDIO_FONTS": str(res / "fonts"), "CAPTION_STUDIO_FFMPEG": str(res / "ffmpeg"),
       "PATH": str(res / "python" / "nvidia") + os.pathsep + os.environ["PATH"]}
server = subprocess.Popen([str(res / "python" / "python.exe"), "-u", str(res / "backend" / "server.py")],
                          env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8")
counter = 0


def call(method, **params):
    global counter
    counter += 1
    server.stdin.write(json.dumps({"id": counter, "method": method, "params": params}) + "\n")
    server.stdin.flush()
    while True:
        line = server.stdout.readline()
        if not line:
            raise SystemExit(f"Backend stopped during {method}")
        reply = json.loads(line)
        if reply.get("event"):
            continue
        if "error" in reply:
            raise SystemExit(f"{method} failed: {reply['error']}")
        print("ok", method, flush=True)
        return reply["result"]


wav, video, output = work / "speech.wav", work / "test clip.mp4", work / "captioned.mp4"
speak = ("Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; "
         f"$s.SetOutputToWaveFile('{wav}'); "
         "$s.Speak('Hello everyone. Welcome to Caption Studio. Today we are testing automatic subtitles.'); $s.Dispose()")
subprocess.run(["powershell", "-NoProfile", "-Command", speak], check=True)
subprocess.run([str(res / "ffmpeg" / "ffmpeg.exe"), "-v", "error", "-f", "lavfi", "-i", "color=c=navy:s=1280x720:r=30",
                "-i", str(wav), "-shortest", "-pix_fmt", "yuv420p", str(video)], check=True)

system = call("system")
assert "Montserrat" in system["fonts"], "bundled fonts missing"
call("models.downloadWhisper", name="tiny")
info = call("probe", path=str(video))
result = call("transcribe", path=str(video), model="tiny", language=None, device="auto", options={})
text = " ".join(w["text"] for c in result["cues"] for w in c["words"]).lower()
print("Heard:", text)
assert "subtitles" in text or "caption" in text, "transcription looks wrong"

assert any(p["id"] == "en_es" for p in call("models.translationIndex")), "no English-Spanish pack listed"
call("models.downloadTranslation", pair_id="en_es")
spanish = call("translate", cues=result["cues"], source="en", target="es")
translated = " ".join(w["text"] for c in spanish for w in c["words"]).lower()
print("Translated:", translated.encode("ascii", "replace").decode())
assert translated and translated != text

for name, style in call("presets.list")["builtin"].items():
    preview = call("preview", cues=result["cues"], style=style, width=info["width"], height=info["height"])
    assert preview["fonts"], name
    call("render", source=str(video), cues=result["cues"], style=style, output=str(output),
         settings={"encoder": "auto", "codec": "h264"})
    assert output.stat().st_size > 10000
call("exportSrt", cues=spanish, output=str(work / "out.srt"))
server.stdin.close()
server.wait(timeout=30)
print("SMOKE TEST PASSED")

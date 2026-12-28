"""Burn captions into the video with FFmpeg."""
import collections
import os
import subprocess
import tempfile
from pathlib import Path

from . import fonts, gpu, media
from .ass import build_ass
from .common import NO_WINDOW, Cancelled, UserError, tool

QUALITY = {"high": 18, "balanced": 22, "small": 27}


def run_ffmpeg(args, duration, job, label, cwd=None):
    cmd = [tool("ffmpeg"), "-hide_banner", "-nostdin", "-y", "-v", "error",
           "-progress", "pipe:1", "-nostats", *args]
    with tempfile.TemporaryFile() as errors:
        job.check()
        job.process = subprocess.Popen(cmd, cwd=cwd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=errors,
                                       creationflags=NO_WINDOW)
        try:
            for raw in job.process.stdout:
                line = raw.decode("ascii", "ignore").strip()
                if line.startswith("out_time_us=") and duration:
                    value = line.split("=")[1]
                    if value.isdigit():
                        job.progress(int(value) / 1e6 / duration, label)
            job.process.wait()
        finally:
            if job.process.poll() is None:
                job.process.kill()
                job.process.wait()
        job.check()
        if job.process.returncode:
            errors.seek(0)
            tail = collections.deque(errors.read().decode("utf-8", "replace").splitlines(), 6)
            raise UserError("FFmpeg failed:\n" + "\n".join(tail))


def output_size(width, height, resolution):
    """resolution limits the shorter side, so portrait video behaves."""
    if resolution in (None, "source") or min(width, height) <= int(resolution):
        return width, height
    scale = int(resolution) / min(width, height)
    return int(width * scale) // 2 * 2, int(height * scale) // 2 * 2


def encoder_args(codec, use_nvenc, quality):
    crf = QUALITY.get(quality, 22)
    if use_nvenc:
        name = "hevc_nvenc" if codec == "h265" else "h264_nvenc"
        return ["-c:v", name, "-preset", "p5", "-rc", "vbr", "-cq", str(crf + 1), "-b:v", "0"]
    if codec == "h265":
        return ["-c:v", "libx265", "-preset", "medium", "-crf", str(crf + 4)]
    return ["-c:v", "libx264", "-preset", "medium", "-crf", str(crf)]


def render(source, cues, style, output, settings, job):
    if os.path.exists(output) and os.path.samefile(source, output):
        raise UserError("Choose a different file name; the original video cannot be overwritten.")
    info = media.probe(source)
    width, height = output_size(info["width"], info["height"], settings.get("resolution"))
    codec = settings.get("codec", "h264")
    wanted = settings.get("encoder", "auto")
    hardware = gpu.detect()["nvencH265" if codec == "h265" else "nvencH264"] if wanted != "cpu" else False
    notice = None
    if wanted == "gpu" and not hardware:
        notice = "NVIDIA encoding is not available here, so the CPU was used."
    output = Path(output).resolve()
    partial = output.with_name(f"{output.stem}.rendering{output.suffix}")
    with tempfile.TemporaryDirectory(prefix="caption-studio-") as work:
        script, used = build_ass(cues, style, width, height)
        Path(work, "captions.ass").write_text(script, encoding="utf-8")
        fonts.copy_to(used, Path(work, "fonts"))
        # Relative names with cwd=work avoid FFmpeg's Windows path escaping rules.
        chain = f"scale={width}:{height},setsar=1,ass=captions.ass:fontsdir=fonts,format=yuv420p"
        audio = ["-c:a", "copy"] if info["audioCodec"] in ("aac", "mp3") else ["-c:a", "aac", "-b:a", "192k"]
        extra = ["-movflags", "+faststart"] if output.suffix.lower() in (".mp4", ".mov") else []
        if codec == "h265" and extra:
            extra += ["-tag:v", "hvc1"]

        def attempt(use_nvenc):
            run_ffmpeg(["-i", str(Path(source).resolve()), "-map", "0:v:0", "-map", "0:a?",
                        "-vf", chain, *encoder_args(codec, use_nvenc, settings.get("quality")),
                        *audio, *extra, str(partial)],
                       info["duration"], job, "Rendering on GPU" if use_nvenc else "Rendering", cwd=work)

        try:
            try:
                attempt(hardware)
            except UserError:
                if not hardware:
                    raise
                hardware, notice = False, "GPU encoding failed, so the CPU was used."
                attempt(False)
            partial.replace(output)
        finally:
            partial.unlink(missing_ok=True)
    return {"output": str(output), "encoder": "NVIDIA" if hardware else "CPU", "notice": notice}

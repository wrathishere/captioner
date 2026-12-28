"""Probe videos, make preview proxies and waveforms."""
import array
import hashlib
import json
import subprocess
from pathlib import Path

from .common import NO_WINDOW, UserError, data_dir, run, tool


def probe(path):
    if not Path(path).is_file():
        raise UserError(f"Video not found: {path}")
    out = run([tool("ffprobe"), "-v", "error", "-print_format", "json",
               "-show_format", "-show_streams", path])
    if out.returncode:
        raise UserError("That file could not be read as a video.")
    info = json.loads(out.stdout.decode("utf-8", "replace"))
    video = next((s for s in info["streams"] if s["codec_type"] == "video"
                  and not s.get("disposition", {}).get("attached_pic")), None)
    if not video:
        raise UserError("That file has no video stream.")
    audio = next((s for s in info["streams"] if s["codec_type"] == "audio"), None)
    width, height = int(video["width"]), int(video["height"])
    sar = video.get("sample_aspect_ratio", "1:1")
    try:
        num, den = (int(v) for v in sar.split(":"))
        if num and den:
            width = round(width * num / den)
    except ValueError:
        pass
    rotation = 0
    for side in video.get("side_data_list", []):
        rotation = int(side.get("rotation", rotation))
    rotation = int(video.get("tags", {}).get("rotate", rotation))
    if abs(rotation) % 180 == 90:
        width, height = height, width
    try:
        num, den = video.get("avg_frame_rate", "0/1").split("/")
        fps = int(num) / int(den)
    except (ValueError, ZeroDivisionError):
        fps = 30.0
    return {"path": str(path), "width": width - width % 2, "height": height - height % 2,
            "duration": float(info["format"].get("duration") or video.get("duration") or 0),
            "fps": round(fps, 3), "videoCodec": video["codec_name"],
            "audioCodec": audio["codec_name"] if audio else None,
            "hdr": video.get("color_transfer") in ("smpte2084", "arib-std-b67")}


def cache_key(path):
    stat = Path(path).stat()
    return hashlib.sha1(f"{path}|{stat.st_size}|{stat.st_mtime}".encode()).hexdigest()[:16]


def waveform(path, buckets_per_second=20):
    """Peak levels 0..1, streamed so long videos don't fill memory."""
    rate = 4000
    step = rate // buckets_per_second
    proc = subprocess.Popen(
        [tool("ffmpeg"), "-v", "error", "-i", path, "-vn", "-ac", "1", "-ar", str(rate),
         "-f", "s16le", "-"], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        creationflags=NO_WINDOW)
    peaks = []
    while chunk := proc.stdout.read(step * 2):
        samples = array.array("h", chunk[: len(chunk) // 2 * 2])
        if samples:
            peaks.append(round(max(max(samples), -min(samples)) / 32768, 3))
    proc.wait()
    return {"perSecond": buckets_per_second, "peaks": peaks}


def make_proxy(path, job):
    """An H.264 copy for formats the built-in player cannot show."""
    from .render import run_ffmpeg
    target = data_dir() / "proxies" / f"{cache_key(path)}.mp4"
    if target.exists():
        return str(target)
    target.parent.mkdir(exist_ok=True)
    partial = target.with_suffix(".part.mp4")
    run_ffmpeg(["-i", path, "-map", "0:v:0", "-map", "0:a:0?",
                "-vf", "scale=-2:'min(720,trunc(ih/2)*2)'", "-c:v", "libx264", "-preset",
                "veryfast", "-crf", "23", "-pix_fmt", "yuv420p", "-c:a", "aac", str(partial)],
               probe(path)["duration"], job, "Preparing preview")
    partial.replace(target)
    return str(target)

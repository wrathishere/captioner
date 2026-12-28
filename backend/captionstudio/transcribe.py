"""Speech to word timestamps with Faster-Whisper."""
from . import gpu, models
from .common import Cancelled, UserError
from .cues import build_cues


def _load(name, device):
    from faster_whisper import WhisperModel
    info = gpu.detect()
    if device == "cuda":
        vram = info["gpu"]["vramGb"] if info["gpu"] else 0
        compute = "float16" if vram >= 6 else "int8_float16"
    else:
        compute = "int8"
    return WhisperModel(str(models.whisper_dir(name)), device=device, compute_type=compute,
                        cpu_threads=max(1, (info["cores"] or 4) // 2))


def collect_words(segments, duration, job):
    words = []
    for segment in segments:
        job.check()
        for w in segment.words or []:
            text = w.word.strip()
            if not text:
                continue
            item = {"text": text, "start": round(w.start, 3),
                    "end": round(max(w.end, w.start + 0.02), 3)}
            if words and not w.word[:1].isspace():
                item["sp"] = False
            words.append(item)
        job.progress(segment.end / duration if duration else None, segment.text.strip())
    return words


def transcribe(path, model, language, device, options, job, loader=_load):
    if model not in models.installed_whisper():
        raise UserError("Download that speech model first (Models).")
    info = gpu.detect()
    use_cuda = device == "cuda" or (device == "auto" and info["cuda"])
    attempts = ["cuda", "cpu"] if use_cuda else ["cpu"]
    notice = None
    for attempt in attempts:
        try:
            job.progress(None, f"Loading model on {'GPU' if attempt == 'cuda' else 'CPU'}")
            engine = loader(model, attempt)
            segments, meta = engine.transcribe(
                path, language=language or None, word_timestamps=True, vad_filter=True,
                beam_size=5, condition_on_previous_text=False)
            words = collect_words(segments, meta.duration, job)
            if not words:
                raise UserError("No speech was found in this video.")
            return {"cues": build_cues(words, **(options or {})), "language": meta.language,
                    "device": attempt, "notice": notice}
        except (Cancelled, UserError):
            raise
        except Exception as error:
            if attempt == attempts[-1]:
                raise UserError(f"Transcription failed: {error}") from error
            notice = f"The GPU could not be used ({error}). Transcribed on the CPU instead."

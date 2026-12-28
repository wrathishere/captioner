"""SubRip export."""
from .cues import cue_text


def timestamp(seconds):
    ms = int(round(max(0.0, seconds) * 1000))
    hours, ms = divmod(ms, 3_600_000)
    minutes, ms = divmod(ms, 60_000)
    secs, ms = divmod(ms, 1000)
    return f"{hours:02}:{minutes:02}:{secs:02},{ms:03}"


def to_srt(cues):
    blocks = []
    for cue in sorted(cues, key=lambda c: c["start"]):
        text = "\n".join(l for l in cue_text(cue).split("\n") if l.strip())
        if text:
            blocks.append(f"{len(blocks) + 1}\n{timestamp(cue['start'])} --> "
                          f"{timestamp(cue['end'])}\n{text}\n")
    return "\n".join(blocks)

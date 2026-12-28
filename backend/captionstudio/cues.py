"""Turn word timestamps into readable caption cues.

A word is {"text", "start", "end", "sp"?, "br"?}; sp=False means no space
before it (CJK), br=True means a line break before it.
A cue is {"id", "start", "end", "words"}.
"""
import uuid

SENTENCE_END = (".", "?", "!", "…", "।", "。", "？", "！")


def new_id():
    return uuid.uuid4().hex[:10]


def cue_text(cue):
    out = ""
    for i, word in enumerate(cue["words"]):
        if i:
            out += "\n" if word.get("br") else ("" if word.get("sp") is False else " ")
        out += word["text"]
    return out


def build_cues(words, max_chars=42, max_words=8, max_duration=5.0, max_gap=0.7):
    cues, current = [], []

    def flush():
        if current:
            cues.append({"id": new_id(), "start": current[0]["start"],
                         "end": current[-1]["end"], "words": list(current)})
            current.clear()

    for word in words:
        if current:
            length = len(cue_text({"words": current + [word]}))
            if (length > max_chars or len(current) >= max_words
                    or word["end"] - current[0]["start"] > max_duration
                    or word["start"] - current[-1]["end"] > max_gap):
                flush()
        current.append(word)
        if word["text"].endswith(SENTENCE_END):
            flush()
    flush()
    # Never overlap, and keep very short cues on screen long enough to read.
    for i, cue in enumerate(cues):
        limit = cues[i + 1]["start"] if i + 1 < len(cues) else cue["end"] + 1.0
        if cue["end"] - cue["start"] < 0.6:
            cue["end"] = max(cue["end"], min(cue["start"] + 0.6, limit))
        cue["end"] = min(cue["end"], limit) if limit > cue["start"] else cue["end"]
    return cues


def spread_words(text, start, end):
    """Make evenly weighted word timings for text that has none (translations)."""
    pieces = []
    lines = text.split("\n")
    for line_no, line in enumerate(lines):
        tokens = line.split()
        if len(tokens) == 1 and len(line) > 8 and any("\u3040" <= c <= "\u9fff" for c in line):
            tokens, spaced = [line[i:i + 2] for i in range(0, len(line), 2)], False
        else:
            spaced = True
        for i, token in enumerate(tokens):
            word = {"text": token}
            if not spaced and i:
                word["sp"] = False
            if line_no and not i:
                word["br"] = True
            pieces.append(word)
    total = sum(len(w["text"]) + 1 for w in pieces) or 1
    cursor = start
    for word in pieces:
        share = (end - start) * (len(word["text"]) + 1) / total
        word["start"], word["end"] = round(cursor, 3), round(cursor + share, 3)
        cursor += share
    return pieces

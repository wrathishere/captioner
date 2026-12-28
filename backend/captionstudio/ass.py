"""Generate ASS subtitles. Used by both the live preview and the final render."""
from . import fonts
from .cues import cue_text

DEFAULT_STYLE = {
    "font": "Montserrat", "size": 6.0, "bold": True, "italic": False, "uppercase": False,
    "color": "#FFFFFF", "highlight": "#FFD400", "outlineColor": "#000000", "outline": 0.4,
    "shadowColor": "#000000", "shadow": 0.25, "shadowOpacity": 0.6,
    "box": False, "boxColor": "#000000", "boxOpacity": 0.6,
    "x": 50.0, "y": 82.0, "align": "center", "maxWidth": 86.0, "spacing": 0.0,
    "animation": "fade", "animationMs": 180, "wordEffect": "highlight",
}


def color(hex_value, opacity=1.0):
    """#RRGGBB -> &HAABBGGRR (ASS alpha is inverted)."""
    h = hex_value.lstrip("#")
    alpha = round((1 - max(0.0, min(1.0, opacity))) * 255)
    return f"&H{alpha:02X}{h[4:6]}{h[2:4]}{h[0:2]}".upper()


def override_color(hex_value):
    h = hex_value.lstrip("#")
    return f"&H{h[4:6]}{h[2:4]}{h[0:2]}&".upper()


def escape(text):
    return (text.replace("\\", "\\\u2060").replace("{", "\\{")
            .replace("}", "\\}").replace("\r", "").replace("\n", " "))


def ass_time(seconds):
    cs = int(round(max(0.0, seconds) * 100))
    hours, cs = divmod(cs, 360000)
    minutes, cs = divmod(cs, 6000)
    secs, cs = divmod(cs, 100)
    return f"{hours}:{minutes:02}:{secs:02}.{cs:02}"


def _entrance(style, x, y, height, duration_ms):
    ms = max(1, min(int(style["animationMs"]), duration_ms // 2))
    kind = style["animation"]
    pos = f"\\pos({x},{y})"
    if kind == "fade":
        return pos + f"\\fad({ms},{ms})"
    if kind == "pop":
        peak = max(1, int(ms * 0.7))
        return (pos + f"\\fscx60\\fscy60\\t(0,{peak},\\fscx110\\fscy110)"
                f"\\t({peak},{ms},\\fscx100\\fscy100)")
    if kind == "slide":
        rise = round(height * 0.05)
        return f"\\move({x},{y + rise},{x},{y},0,{ms})\\fad({ms},0)"
    return pos


def _body(cue, style, used, cue_family=None):
    effect = style["wordEffect"]
    start = cue["start"]
    words = cue["words"]
    alphas = (0, 0, round((1 - style["shadowOpacity"]) * 255))
    out, cursor_cs = "", 0
    for i, word in enumerate(words):
        sep = ""
        if i:
            sep = "\\N" if word.get("br") else ("" if word.get("sp") is False else " ")
        text = word["text"].upper() if style["uppercase"] else word["text"]
        family = cue_family or fonts.family_for(text, style["font"])
        used.add(family)
        font_tag = f"\\fn{family}" if family != style["font"] else ""
        begin = max(0, int(round((word["start"] - start) * 1000)))
        # A word stays active until the next one begins, so highlights don't flicker.
        following = words[i + 1]["start"] if i + 1 < len(words) else cue["end"]
        until = max(begin + 2, int(round((following - start) * 1000)))
        tags = font_tag
        if effect in ("highlight", "reveal-highlight"):
            tags += (f"\\1c{override_color(style['color'])}"
                     f"\\t({begin},{begin + 1},\\1c{override_color(style['highlight'])})")
            if i + 1 < len(words):
                tags += f"\\t({until},{until + 1},\\1c{override_color(style['color'])})"
        if effect in ("reveal", "reveal-highlight"):
            if begin > 0:
                show = "".join(f"\\{n}a&H{a:02X}&" for n, a in zip((1, 3, 4), alphas))
                tags += f"\\1a&HFF&\\3a&HFF&\\4a&HFF&\\t({begin},{begin + 1},{show})"
            else:
                tags += "".join(f"\\{n}a&H{a:02X}&" for n, a in zip((1, 3, 4), alphas))
        if effect == "fill":
            gap = max(0, begin // 10 - cursor_cs)
            length = max(1, int(round((word["end"] - word["start"]) * 100)))
            if gap:
                tags += f"\\k{gap}"
            tags += f"\\kf{length}"
            cursor_cs += gap + length
        out += sep + (f"{{{tags}}}" if tags else "") + escape(text)
        if font_tag:
            out += f"{{\\fn{style['font']}}}"
    return out


def build_ass(cues, style, width, height):
    """Return (ass_text, font_families_used)."""
    style = {**DEFAULT_STYLE, **(style or {})}
    px = lambda percent: round(height * percent / 100, 2)
    used = {style["font"]}
    fill = style["wordEffect"] == "fill"
    primary = color(style["highlight"] if fill else style["color"])
    secondary = color(style["color"])
    border, back = 1, color(style["shadowColor"], style["shadowOpacity"])
    shadow = 0 if style["box"] else px(style["shadow"])
    margin = round(width * (100 - style["maxWidth"]) / 200)
    column = {"left": 1, "center": 2, "right": 3}[style["align"]]
    alignment = column + 3  # middle row: \pos refers to the vertical centre
    box_style = ""
    if style["box"]:
        # A separate layer (BorderStyle 3, invisible text) behaves the same in every libass version.
        fill_colour = color(style["boxColor"], style["boxOpacity"])
        box_style = (f"Style: Box,{style['font'].replace(',', ' ')},{px(style['size'])},&HFF000000,&HFF000000,"
                     f"{fill_colour},{fill_colour},{-1 if style['bold'] else 0},{-1 if style['italic'] else 0},0,0,"
                     f"100,100,{px(style['spacing'])},0,3,{round(px(style['size']) * 0.16, 2)},0,"
                     f"{alignment},{margin},{margin},0,1\n")
    header = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {width}
PlayResY: {height}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Caption,{style['font'].replace(',', ' ')},{px(style['size'])},{primary},{secondary},{color(style['outlineColor'])},{back},{-1 if style['bold'] else 0},{-1 if style['italic'] else 0},0,0,100,100,{px(style['spacing'])},0,{border},{px(style['outline'])},{shadow},{alignment},{margin},{margin},0,1
{box_style}
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    x = round(width * style["x"] / 100)
    y = round(height * style["y"] / 100)
    lines = []
    for cue in sorted(cues, key=lambda c: c["start"]):
        if not cue["words"] or cue["end"] <= cue["start"]:
            continue
        duration = int((cue["end"] - cue["start"]) * 1000)
        prefix = "{" + _entrance(style, x, y, height, duration) + "}"
        times = f"{ass_time(cue['start'])},{ass_time(cue['end'])}"
        family = None
        if style["box"]:
            plain = "\\N".join(escape(line) for line in cue_text(cue).split("\n"))
            if style["uppercase"]:
                plain = "\\N".join(escape(line.upper()) for line in cue_text(cue).split("\n"))
            family = fonts.family_for(cue_text(cue), style["font"])
            used.add(family)
            lines.append(f"Dialogue: 0,{times},Box,,0,0,0,,{prefix[:-1]}\\1a&HFF&\\fn{family}}}{plain}")
        lines.append(f"Dialogue: 1,{times},Caption,,0,0,0,,{prefix}{_body(cue, style, used, family)}")
    return header + "\n".join(lines) + "\n", used

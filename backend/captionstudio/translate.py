"""Offline translation using Argos language packs through CTranslate2."""
from . import models
from .common import UserError, read_json
from .cues import cue_text, spread_words


def find_route(source, target, installed):
    """Direct pack, or two packs through English."""
    pairs = {(p["from"], p["to"]): p["id"] for p in installed}
    if (source, target) in pairs:
        return [pairs[(source, target)]]
    if (source, "en") in pairs and ("en", target) in pairs:
        return [pairs[(source, "en")], pairs[("en", target)]]
    return None


def load_engine(pair_id):
    import ctranslate2
    import sentencepiece
    folder = models.translation_root() / pair_id
    translator = ctranslate2.Translator(str(folder / "model"), device="cpu", compute_type="auto")
    tokenizer = sentencepiece.SentencePieceProcessor(model_file=str(folder / "sentencepiece.model"))
    prefix = read_json(folder / "metadata.json", {}).get("target_prefix", "")

    def run(texts):
        tokens = [tokenizer.encode(t, out_type=str) for t in texts]
        results = translator.translate_batch(
            tokens, target_prefix=[[prefix]] * len(tokens) if prefix else None,
            beam_size=4, replace_unknowns=True, max_batch_size=32)
        output = []
        for result in results:
            pieces = result.hypotheses[0]
            if prefix and pieces[:1] == [prefix]:
                pieces = pieces[1:]
            output.append("".join(pieces).replace("\u2581", " ").strip())
        return output

    return run


def translate_cues(cues, source, target, job, loader=load_engine):
    route = find_route(source, target, models.installed_translation())
    if not route:
        raise UserError(f"Download the {source} to {target} language pack first (Models).")
    texts = [cue_text(c).replace("\n", " ") for c in cues]
    for step, pair_id in enumerate(route):
        engine = loader(pair_id)
        output = []
        for i in range(0, len(texts), 16):
            job.check()
            output += engine(texts[i:i + 16])
            job.progress((step + min(1, (i + 16) / max(1, len(texts)))) / len(route), "Translating")
        texts = output
    return [{"id": c["id"], "start": c["start"], "end": c["end"],
             "words": spread_words(t, c["start"], c["end"])} for c, t in zip(cues, texts)]

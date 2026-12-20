"""Offline Hindi to English inference. Sentence timestamps stay in the source timeline."""
from pathlib import Path
import json
import re
from threading import Lock
from functools import lru_cache

import numpy as np

MODEL = Path(__file__).resolve().parents[2] / "models" / "hi-en"
lock = Lock()


def segments(transcript):
    group = []
    cursor = 0
    for word in transcript.words:
        offset = transcript.text.find(word.text, cursor)
        gap = transcript.text[cursor:offset] if offset >= cursor else ""
        if offset >= 0:
            cursor = offset + len(word.text)
        if group and (re.search(r"[.!?\u0964\u0965]", gap) or
                      word.start - group[-1].end > 1.6 or len(group) >= 48):
            yield group
            group = []
        group.append(word)
    if group:
        yield group


class Translator:
    def __init__(self):
        import onnxruntime as ort
        import sentencepiece as sp
        self.source = sp.SentencePieceProcessor(model_file=str(MODEL / "source.spm"))
        self.target = sp.SentencePieceProcessor(model_file=str(MODEL / "target.spm"))
        self.vocab = json.loads((MODEL / "vocab.json").read_text(encoding="utf8"))
        self.tokens = {value: key for key, value in self.vocab.items()}
        self.config = json.loads((MODEL / "config.json").read_text())
        options = ort.SessionOptions()
        options.intra_op_num_threads = 2
        self.encoder, self.decoder = [
            ort.InferenceSession(str(MODEL / (name + "_quantized.onnx")), options,
                                 providers=["CPUExecutionProvider"])
            for name in ("encoder_model", "decoder_model_merged")
        ]

    def translate(self, text):
        eos = self.config["eos_token_id"]
        ids = [self.vocab.get(piece, self.vocab["<unk>"]) for piece in self.source.encode(text, out_type=str)]
        if len(ids) >= self.config["max_position_embeddings"]:
            raise ValueError("Source segment too long")
        source = np.array([ids + [eos]], dtype=np.int64)
        mask = np.ones_like(source)
        hidden = self.encoder.run(None, {"input_ids": source, "attention_mask": mask})[0]
        feed = {"encoder_hidden_states": hidden, "encoder_attention_mask": mask}
        for port in self.decoder.get_inputs():
            if port.name.startswith("past_key_values."):
                feed[port.name] = np.empty((1, port.shape[1], 0, port.shape[3]), np.float32)
        token = self.config["decoder_start_token_id"]
        pieces = []
        for i in range(min(256, len(ids)*3+24)):
            feed["input_ids"] = np.array([[token]], dtype=np.int64)
            feed["use_cache_branch"] = np.array([i > 0])
            logits, *states = self.decoder.run(None, feed)
            token = int(logits[0, -1].argmax())
            if token == eos:
                break
            pieces.append(self.tokens[token])
            for port, state in zip(self.decoder.get_outputs()[1:], states):
                if not i or ".decoder." in port.name:
                    feed[port.name.replace("present.", "past_key_values.")] = state
        else:
            raise ValueError("Incomplete translation")
        return self.target.decode(pieces).strip()


@lru_cache(maxsize=1)
def model():
    return Translator()


def english(transcript):
    with lock:
        output = []
        for group in segments(transcript):
            text = " ".join(word.text for word in group)
            translation = model().translate(text)
            if not translation:
                raise ValueError("Empty translation")
            output.append({"text": translation, "start": group[0].start, "end": group[-1].end})
        return {"segments": output}

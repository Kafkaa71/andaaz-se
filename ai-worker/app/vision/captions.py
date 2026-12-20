"""Read burned-in English captions locally. No cloud model calls."""
import re
import tempfile
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from difflib import SequenceMatcher
from functools import lru_cache
from pathlib import Path
from threading import Lock

from app.schemas.transcription import JobResult, RecipeDraft, RecipeLine

Line = RecipeLine
Draft = RecipeDraft

_PROMO_RE = re.compile(
    r"(?i)(?:https?://|www\.|\.com\b|\bsubscribe\b|\blike\s*(?:&|and)\s*share\b|\bfollow\s+(?:us|me)\b|\bcooking\s*(?:&|and)\s*baking\s*recipes?\b)"
)
_SECTION_INGREDIENTS_RE = re.compile(r"(?i)^ingredients?\s*:?$")
_SECTION_STEPS_RE = re.compile(r"(?i)^(?:method|steps?|directions?|instructions?|preparation)\s*:?$")
_STEP_PREFIX_RE = re.compile(r"(?i)^(?:step\s*\d+\s*[:.)-]*|\d+[.)]\s+)")
_STEP_VERB_RE = re.compile(
    r"(?i)^(?:mix|add|knead|cover|rest|stir|fold|roll|take|coat|cook|heat|sprinkle|serve|"
    r"combine|flip|pour|fry|bake|chop|spread|boil|grate|cut|place|wash|roast|blend|"
    r"simmer|saute|saut[eé]|drain|remove|whisk|shape|press|season|garnish|turn|let|keep|"
    r"make|set|allow|prepare|mash|peel|slice|dice|mince|crush|grind|temper|drizzle|"
    r"brush|seal|tuck|stuff|fill|divide|dust|flatten|preheat|cool|strain|soak|marinate|"
    r"squeeze|toss|transfer|top|steam|beat|melt|enjoy)\b"
)
_UNIT_RE = re.compile(
    r"(?i)\b(?:cups?|tbsp|tsp|teaspoons?|tablespoons?|grams?|gm|kg|ml|litres?|liters?|"
    r"oz|lbs?|pinch|dash|handful|bunch|cloves?|pods?|inch|stalks?|sprigs?|drops?)\b"
)
_YIELD_RE = re.compile(
    r"(?i)^(?:serves?\s*(?:\d|[:\-])|yield\b|makes?\b|\d+\s+(?:servings?|portions?|parathas?|rotis?|naans?|pieces?|pcs)\b)"
)
_INGREDIENT_WORD_RE = re.compile(
    r"(?i)\b(?:salt|ghee|oil|butter|water|sugar|jaggery|honey|flour|maida|atta|besan|"
    r"sooji|rava|rice|dal|milk|cream|curd|yogurt|paneer|cheese|tofu|egg|eggs|onions?|"
    r"tomato(?:es)?|potato(?:es)?|garlic|ginger|chill(?:i|ies)|chil(?:i|ies)|pepper|"
    r"turmeric|haldi|cumin|jeera|coriander|dhaniya|masala|cardamom|cinnamon|mustard|"
    r"ajwain|kasuri|methi|amchur|curry leaves|mint|lemon|lime|vinegar|sauce|paste|"
    r"spices?|herbs?)\b"
)
_LEADING_QTY_RE = re.compile(r"^(?:\d|[¼½¾⅓⅔])")
_LEADING_NUM_RE = re.compile(r"^[\d./¼½¾⅓⅔-]+")


@lru_cache(maxsize=1)
def reader():
    from rapidocr_onnxruntime import RapidOCR
    return RapidOCR(intra_op_num_threads=2, inter_op_num_threads=1, det_limit_side_len=640)


def _norm_key(text: str) -> str:
    return re.sub(r"[^a-z0-9]", "", text.lower())


def _scan_frames(path):
    import cv2
    import numpy as np

    capture = cv2.VideoCapture(str(path))
    try:
        fps = capture.get(cv2.CAP_PROP_FPS)
        frames = capture.get(cv2.CAP_PROP_FRAME_COUNT)
        if not capture.isOpened() or fps <= 0 or frames <= 0:
            raise ValueError("Cannot decode clip")
        duration = frames / fps
        max_samples = 150
        interval = max(1.0, duration / max_samples)
        prev_thumb = None
        for index in range(max_samples):
            seconds = (index + 0.5) * interval
            if seconds * fps >= frames:
                break
            capture.set(cv2.CAP_PROP_POS_MSEC, seconds * 1000)
            ok, frame = capture.read()
            if not ok:
                continue
            thumb = cv2.resize(cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY), (160, 90))
            if prev_thumb is not None and float(np.mean(np.abs(thumb.astype(np.int16) - prev_thumb.astype(np.int16)))) < 1.2:
                continue
            prev_thumb = thumb
            rows, _ = reader()(frame, use_cls=False)
            ordered = sorted(rows or [], key=lambda row: (min(p[1] for p in row[0]), min(p[0] for p in row[0])))
            for _, raw_text, score in ordered:
                text = re.sub(r"\s+", " ", raw_text).strip()
                if score >= 0.75 and 2 <= len(text) <= 300:
                    yield Line(text=text, time=round(seconds, 2)), float(score)
    finally:
        capture.release()


def captions(path):
    for line, _ in _scan_frames(path):
        yield line


def _is_near_duplicate(key: str, text: str, existing_key: str, existing_text: str) -> bool:
    if key == existing_key:
        return True
    if SequenceMatcher(None, key, existing_key).ratio() < 0.84:
        return False
    num_a = _LEADING_NUM_RE.match(text.strip())
    num_b = _LEADING_NUM_RE.match(existing_text.strip())
    if num_a and num_b:
        return num_a.group(0) == num_b.group(0)
    return True


def organise(lines):
    items = []
    for entry in lines:
        if isinstance(entry, tuple):
            line, score = entry
        else:
            line, score = entry, 1.0
        items.append((line, score, _norm_key(line.text)))

    # Watermarks repeat unchanged across many distinct moments of the clip.
    timestamps_by_key: dict[str, set[int]] = {}
    all_times: set[int] = set()
    for line, _, key in items:
        bucket = round(line.time)
        all_times.add(bucket)
        timestamps_by_key.setdefault(key, set()).add(bucket)
    total_buckets = max(len(all_times), 1)
    watermarks = {
        key for key, buckets in timestamps_by_key.items()
        if len(buckets) >= 8 and len(buckets) / total_buckets > 0.25
    }

    unique: list[list] = []
    for line, score, key in items:
        text = line.text.strip()
        if not key or not re.search(r"[a-zA-Z]{3}", text):
            continue
        if text.startswith("@") or _PROMO_RE.search(text) or key in watermarks:
            continue
        matched = None
        for existing in unique:
            if _is_near_duplicate(key, text, existing[2], existing[0].text):
                matched = existing
                break
        if matched is not None:
            if score > matched[1]:
                matched[0] = Line(text=text, time=matched[0].time)
                matched[1] = score
                matched[2] = key
            continue
        unique.append([line, score, key])

    ingredients, steps = [], []
    yield_notes = []
    section = None
    for line, _, _ in unique:
        text = line.text.strip()
        if _SECTION_INGREDIENTS_RE.match(text):
            section = "ingredients"
            continue
        if _SECTION_STEPS_RE.match(text):
            section = "steps"
            continue
        if _YIELD_RE.match(text) and not _UNIT_RE.search(text):
            yield_notes.append(text)
            continue
        body = _STEP_PREFIX_RE.sub("", text).strip()
        if _STEP_VERB_RE.match(body):
            section = "steps"
            steps.append(line)
        elif _LEADING_QTY_RE.match(text) or _UNIT_RE.search(text) or _INGREDIENT_WORD_RE.search(text) or section == "ingredients":
            ingredients.append(line)

    note = "Check captions against the video. Unwritten actions and quantities may be missing."
    if not ingredients and not steps:
        note = "No readable ingredients or cooking steps were detected in the video frames."
    elif yield_notes:
        note = f"{note} Video note: {', '.join(yield_notes)}."
    return Draft(ingredients=ingredients, steps=steps, note=note)


def scan(s3, job):
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "source.mp4"
        s3.download_file(job.bucket, f"clips/{job.family}/{job.id}.mp4", str(path))
        return organise(_scan_frames(path))


class CaptionQueue:
    """One CPU task at a time. The API polls without holding a request open."""
    def __init__(self):
        self.pool = ThreadPoolExecutor(max_workers=1)
        self.lock = Lock()
        self.task = None
        self.key = None

    def poll(self, s3, job) -> JobResult:
        with self.lock:
            if self.task is not None and self.task.done() and self.key != job.media_uri:
                self.task = None
                self.key = None
            if self.task is None:
                self.key = job.media_uri
                self.task = self.pool.submit(scan, s3, job)
            if self.key != job.media_uri or not self.task.done():
                return JobResult(status="IN_PROGRESS")
            try:
                draft = self.task.result()
                return JobResult(status="COMPLETED", recipe=draft)
            finally:
                self.task = None
                self.key = None

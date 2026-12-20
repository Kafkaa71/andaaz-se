"""One explicit comparison of two food stills. No image persistence."""
from base64 import b64decode

from pydantic import BaseModel, Field

from app.services.nova import converse


class Pair(BaseModel):
    reference: str = Field(min_length=4, max_length=110000)
    current: str = Field(min_length=4, max_length=110000)


class Feedback(BaseModel):
    differences: list[str] = Field(max_length=4)
    uncertainty: str = Field(min_length=1, max_length=240)


def compare(settings, pair):
    images = [b64decode(s, validate=True) for s in (pair.reference, pair.current)]
    if not all(image.startswith(bytes.fromhex("ffd8ff")) for image in images):
        raise ValueError("Expected JPEG frames")
    content = [{"text": (
        'Compare food in the reference (first) and current (second) images. Ignore people and text. '
        'Return only JSON {"differences":["short visible difference"],"uncertainty":"limitations"}. '
        'List up to four differences in colour, shape or visible texture. No instructions, safety, '
        'temperature or doneness judgments. If either image is unclear or unrelated, return an empty list. '
        'Limit uncertainty to 240 characters.'
    )}]
    content.extend({"image": {"format": "jpeg", "source": {"bytes": data}}} for data in images)
    response = converse(settings, [{"role": "user", "content": content}], 420)
    raw = response["output"]["message"]["content"][0]["text"].strip()
    return Feedback.model_validate_json(raw.removeprefix("```json").removesuffix("```").strip(), strict=True)

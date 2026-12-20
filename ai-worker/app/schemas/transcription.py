from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class Job(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(pattern=r"^[0-9a-f]{32}$")
    family: str = Field(pattern=r"^[a-z0-9-]{1,48}$")
    language: Literal["hi-IN", "en-IN"]
    bucket: str
    region: str

    @property
    def name(self):
        return f"andaaz-{self.id}"

    @property
    def media_uri(self):
        return f"s3://{self.bucket}/clips/{self.family}/{self.id}.mp4"

    @property
    def result_key(self):
        return f"results/{self.family}/{self.id}.json"


class Word(BaseModel):
    text: str = Field(min_length=1)
    start: float = Field(ge=0, allow_inf_nan=False)
    end: float = Field(ge=0, allow_inf_nan=False)
    confidence: float | None = Field(default=None, ge=0, le=1)

    @model_validator(mode="after")
    def chronological(self):
        if self.end < self.start:
            raise ValueError("Reversed timestamps")
        return self


class Transcript(BaseModel):
    text: str
    words: list[Word]


class RecipeLine(BaseModel):
    text: str = Field(min_length=1, max_length=300)
    time: float = Field(ge=0, allow_inf_nan=False)


class RecipeDraft(BaseModel):
    title: str = "Caption recipe draft"
    description: str | None = None
    dishKey: str | None = None
    source: str = "Automatic caption reading"
    ingredients: list[RecipeLine]
    steps: list[RecipeLine]
    note: str = "Check captions against the video. Unwritten actions and quantities may be missing."


class JobResult(BaseModel):
    status: Literal["QUEUED", "IN_PROGRESS", "COMPLETED", "FAILED", "DELETED"]
    transcript: Transcript | None = None
    recipe: RecipeDraft | None = None

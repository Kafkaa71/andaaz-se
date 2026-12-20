from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class RecipeIngredientCue(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=80)
    cue: str | None = Field(default=None, max_length=80)


class RecipeStep(BaseModel):
    model_config = ConfigDict(extra="forbid")

    stepNumber: int = Field(ge=1)
    title: str = Field(min_length=1, max_length=120)
    startTimeSec: int = Field(ge=0)
    endTimeSec: int = Field(ge=0)
    action: str = Field(min_length=1, max_length=40)
    heat: Literal["low", "medium", "high", "off"] | None = None
    ingredients: list[RecipeIngredientCue] = Field(default_factory=list)
    kitchenware: list[str] = Field(default_factory=list)
    dadiTip: str = Field(min_length=1, max_length=400)
    source: Literal["vision", "transcript", "manual"] = "transcript"

    @model_validator(mode="after")
    def valid_range(self):
        if self.endTimeSec < self.startTimeSec:
            raise ValueError("endTimeSec must be >= startTimeSec")
        return self


class RecipeResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    recipeId: str = Field(min_length=1, max_length=80)
    title: str = Field(min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=400)
    visibility: Literal["family", "public"] = "family"
    totalDurationSec: int = Field(ge=0)
    dishKey: str = Field(default="generic", min_length=1, max_length=80)
    author: str | None = Field(default=None, max_length=80)
    region: str | None = Field(default=None, max_length=80)
    category: str | None = Field(default=None, max_length=60)
    memory: str | None = Field(default=None, max_length=600)
    jobId: str | None = Field(default=None, max_length=64)
    steps: list[RecipeStep] = Field(default_factory=list)


class UploadReservation(BaseModel):
    model_config = ConfigDict(extra="forbid")

    recipeId: str = Field(min_length=1, max_length=80)
    owner: str = Field(min_length=1, max_length=120)
    visibility: Literal["family", "public"] = "family"
    title: str | None = Field(default=None, max_length=120)
    description: str | None = Field(default=None, max_length=400)
    expiresAt: int = Field(ge=1)

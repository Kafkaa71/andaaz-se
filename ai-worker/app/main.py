import uvicorn
from fastapi import FastAPI

from app.config import Settings
from app.schemas.health import WorkerHealth
from app.schemas.recipe import RecipeIngredientCue, RecipeResponse, RecipeStep
from app.routes import job_routes
from app.services.cooking import CookingStore
from app.services.transcribe import TranscriptionService

settings = Settings()
app = FastAPI(title="Andaaz Se · AI worker", version="0.1.0")
if settings.app_mode == "aws":
    app.include_router(
        job_routes(
            settings,
            TranscriptionService.from_settings(settings),
            cooking=CookingStore.from_settings(settings),
        )
    )

SHOWCASE_RECIPE = RecipeResponse(
    recipeId="gajar-halwa-001",
    title="Gajar Ka Halwa",
    visibility="family",
    totalDurationSec=2700,
    dishKey="gajar-ka-halwa",
    steps=[
        RecipeStep(
            stepNumber=2,
            title="Warm Ghee & Sauté",
            startTimeSec=95,
            endTimeSec=240,
            action="saute",
            heat="low",
            ingredients=[
                RecipeIngredientCue(name="ghee", cue="thoda sa"),
                RecipeIngredientCue(name="carrot", cue="2 katori"),
            ],
            kitchenware=["kadhai", "karchi"],
            dadiTip="Thoda sa ghee — let it glisten gently before adding the grated carrots.",
            source="vision",
        )
    ],
)


@app.get("/health")
def health() -> WorkerHealth:
    """Report local liveness without invoking AWS or starting a job."""
    return WorkerHealth(mode=settings.app_mode,
                        aws="configured" if settings.app_mode == "aws" else "disabled")


@app.get("/recipes/{recipe_id}", response_model=RecipeResponse, response_model_exclude_none=True)
def get_recipe(recipe_id: str) -> RecipeResponse:
    """Return normalized semantic recipe JSON (no image paths or UI layout instructions)."""
    if recipe_id == SHOWCASE_RECIPE.recipeId:
        return SHOWCASE_RECIPE
    return SHOWCASE_RECIPE.model_copy(update={"recipeId": recipe_id})


if __name__ == "__main__":
    uvicorn.run(app, host=settings.host, port=settings.port)

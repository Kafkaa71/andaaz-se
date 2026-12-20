from unittest.mock import Mock, patch
import json
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.config import Settings
from app.routes import job_routes
from app.schemas.recipe import RecipeResponse, RecipeStep, UploadReservation
from app.services.cooking import CookingStore, RecipeTableNotConfiguredError
from app.vision.actions import VisualRequest
from app.vision.fusion import combine


class FakeTable:
    def __init__(self):
        self.items = {}
        self.last_get_kwargs = None

    def put_item(self, Item):
        self.items[Item["pk"]] = Item

    def get_item(self, Key, ConsistentRead=False):
        self.last_get_kwargs = {"Key": Key, "ConsistentRead": ConsistentRead}
        item = self.items.get(Key["pk"])
        return {"Item": item} if item else {}

    def delete_item(self, Key):
        self.items.pop(Key["pk"], None)


def test_unconfigured_table_raises_explicit_error():
    store = CookingStore("")
    with pytest.raises(RecipeTableNotConfiguredError):
        store.get_recipe("abc")
    with pytest.raises(RecipeTableNotConfiguredError):
        store.put_upload(
            "a" * 32,
            UploadReservation(recipeId="r1", owner="u1", visibility="family", expiresAt=9999999999),
        )


def test_dynamo_roundtrip_uses_consistent_read_and_semantic_fields():
    table = FakeTable()
    store = CookingStore("test-recipe-table", table)

    store.put_upload(
        "a" * 32,
        UploadReservation(
            recipeId="r-1",
            owner="user-1",
            visibility="family",
            title="Nani's Halwa",
            expiresAt=1893456000,
        ),
    )
    upload = store.get_upload("a" * 32)
    assert upload["pk"] == "upload#" + ("a" * 32)
    assert upload["recipeId"] == "r-1"
    assert upload["title"] == "Nani's Halwa"
    assert table.last_get_kwargs["ConsistentRead"] is True

    recipe = RecipeResponse(
        recipeId="r-1",
        title="Nani's Halwa",
        description="Warm winter sweet.",
        visibility="family",
        totalDurationSec=60,
        dishKey="generic",
        steps=[
            RecipeStep(
                stepNumber=1,
                title="Simmer",
                startTimeSec=0,
                endTimeSec=60,
                action="simmer",
                heat="low",
                ingredients=[{"name": "carrot", "cue": "2 katori"}],
                kitchenware=["kadhai"],
                dadiTip="Stir gently.",
                source="vision",
            )
        ],
    )
    store.put_recipe("r-1", recipe)
    loaded = store.get_recipe("r-1")
    assert loaded["recipeId"] == "r-1"
    assert loaded["dishKey"] == "generic"
    assert "pk" not in loaded
    assert table.last_get_kwargs["ConsistentRead"] is True

    store.delete_recipe("r-1")
    assert store.get_recipe("r-1") is None
    store.delete_upload("a" * 32)
    assert store.get_upload("a" * 32) is None


def test_internal_routes_enforce_worker_token_and_report_unconfigured_table():
    settings = Settings(
        app_mode="aws",
        s3_bucket_name="andaaz-se-media-728501498855",
        worker_token=SecretStr("x" * 64),
        recipe_table="",
    )
    app = FastAPI()
    app.include_router(job_routes(settings, Mock(), cooking=CookingStore("")))
    client = TestClient(app)

    assert client.get("/internal/recipes/r1").status_code == 401
    res = client.get("/internal/recipes/r1", headers={"Authorization": "Bearer " + "x" * 64})
    assert res.status_code == 503
    assert res.json()["detail"] == "RECIPE_TABLE_UNCONFIGURED"


def test_fusion_preserves_user_title_and_description_and_uses_generic_fallback():
    request = VisualRequest(
        job=dict(id="b" * 32, family="home", language="en-IN", bucket="test", region="ap-southeast-2"),
        transcript=dict(
            text="bedmi puri",
            words=[
                dict(text="bedmi", start=0, end=1),
                dict(text="puri", start=1, end=2),
            ],
        ),
        preferredTitle="Dadi's Bedmi Puri",
        preferredDescription=None,
    )
    model_output = {
        "title": "AI Generated Name",
        "description": "Crisp spiced breakfast puris straight from the kadhai.",
        "dishKey": "unknown-dish",
        "ingredients": [{"name": [0, 1]}],
        "steps": [{"speech": [0, 1], "title": "Fry Puris", "instruction": "Fry gently.", "action": "saute", "heat": "medium", "kitchenware": ["kadhai", "laser-pan"], "frames": []}],
        "observations": [],
    }
    with patch("app.vision.fusion.extract", return_value=[(1, None)]), \
         patch("app.vision.fusion.storyboard", return_value=b"img"), \
         patch("app.vision.fusion.converse", return_value={"output": {"message": {"content": [{"text": json.dumps(model_output)}]}}}):
        result = combine(None, Mock(), request)

    assert result["recipe"]["title"] == "Dadi's Bedmi Puri"
    assert result["recipe"]["description"] == "Crisp spiced breakfast puris straight from the kadhai."
    assert result["recipe"]["dishKey"] == "generic"
    assert result["recipe"]["steps"][0]["kitchenware"] == ["kadhai"]

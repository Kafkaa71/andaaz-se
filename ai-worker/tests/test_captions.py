import asyncio
from secrets import token_hex

import boto3
import httpx
from botocore.stub import Stubber
from fastapi import FastAPI

from app.config import Settings
from app.routes import job_routes
from app.schemas.transcription import Job, JobResult, RecipeDraft, RecipeLine
from app.services.transcribe import TranscriptionService
from app.vision.captions import Line, organise


def test_organise_filters_noise_merges_fade_glitches_and_classifies():
    raw = [
        (Line(text="@ she cooks", time=0.5), 0.96),
        (Line(text="Ingredients:", time=0.5), 0.95),
        (Line(text="2 cups wheat flour", time=0.5), 0.99),
        (Line(text="@ she cooks", time=1.5), 0.95),
        (Line(text="Turmeric powder", time=2.5), 0.94),
        (Line(text="1 tsp kashmiri chilli powder", time=40.2), 0.98),
        (Line(text="1 tsn kashmiri chilli nowder", time=42.2), 0.81),
        (Line(text="1. Mix well", time=45.0), 0.97),
        (Line(text="Cover & rest for 15 mins", time=50.0), 0.96),
        (Line(text="Serve with pickle & raita", time=168.0), 0.96),
        (Line(text="2 Paratha", time=170.0), 0.95),
        (Line(text="COOKING & BAKING RECIPES", time=178.0), 0.99),
        (Line(text="https://example.com", time=179.0), 0.99),
    ]
    draft = organise(raw)
    assert [item.text for item in draft.ingredients] == [
        "2 cups wheat flour",
        "Turmeric powder",
        "1 tsp kashmiri chilli powder",
    ]
    assert draft.ingredients[2].time == 40.2
    assert [step.text for step in draft.steps] == [
        "1. Mix well",
        "Cover & rest for 15 mins",
        "Serve with pickle & raita",
    ]
    assert "Video note: 2 Paratha." in draft.note


def test_organise_empty_frames():
    draft = organise([Line(text="@ channel", time=1.0)])
    assert draft.ingredients == []
    assert draft.steps == []
    assert "No readable ingredients or cooking steps" in draft.note


def test_captions_route_auth_and_polling():
    job = Job(id="a" * 32, family="one", language="hi-IN",
              bucket="test-bucket", region="ap-southeast-2")
    token = token_hex(32)
    settings = Settings(_env_file=None, app_mode="aws", worker_token=token, s3_bucket_name=job.bucket)
    session = boto3.Session(region_name=job.region, aws_access_key_id=token_hex(10),
                            aws_secret_access_key=token_hex(20))
    service = TranscriptionService(session.client("transcribe"), session.client("s3"))

    class StubCaptions:
        def __init__(self):
            self.calls = 0

        def poll(self, s3, current_job):
            self.calls += 1
            if self.calls == 1:
                return JobResult(status="IN_PROGRESS")
            return JobResult(
                status="COMPLETED",
                recipe=RecipeDraft(
                    ingredients=[RecipeLine(text="1 tsp cumin", time=2.0)],
                    steps=[RecipeLine(text="Roast cumin", time=4.0)],
                ),
            )

    app = FastAPI()
    with Stubber(service.transcribe), Stubber(service.s3):
        app.include_router(job_routes(settings, service, captions=StubCaptions()))

        async def check():
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as api:
                path = "/internal/captions/poll"
                assert (await api.post(path, json=job.model_dump())).status_code == 401
                api.headers["authorization"] = "Bearer " + token
                first = await api.post(path, json=job.model_dump())
                assert first.status_code == 200
                assert first.json() == {"status": "IN_PROGRESS"}
                second = await api.post(path, json=job.model_dump())
                assert second.status_code == 200
                data = second.json()
                assert data["status"] == "COMPLETED"
                assert data["recipe"]["ingredients"] == [{"text": "1 tsp cumin", "time": 2.0}]
                assert data["recipe"]["steps"] == [{"text": "Roast cumin", "time": 4.0}]

        asyncio.run(check())

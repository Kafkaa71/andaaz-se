import asyncio
import io
import json
from secrets import token_hex

import boto3
import httpx
import pytest
from botocore.stub import Stubber
from botocore.exceptions import ClientError
from fastapi import FastAPI
from pydantic import ValidationError

from app.config import Settings
from app.routes import job_routes
from app.schemas.transcription import Job
from app.services.transcribe import TranscriptionService, parse_transcript

job = Job(id="a" * 32, family="one", language="hi-IN",
          bucket="test-bucket", region="ap-southeast-2")
params = dict(TranscriptionJobName=job.name, LanguageCode="hi-IN", MediaFormat="mp4",
              Media={"MediaFileUri": job.media_uri}, OutputBucketName="test-bucket",
              OutputKey=job.result_key)
name = {"TranscriptionJobName": job.name}


def record(status):
    return {"TranscriptionJob": {**name, "LanguageCode": job.language,
            "Media": params["Media"], "TranscriptionJobStatus": status}}


def document():
    return {"jobName": job.name, "status": "COMPLETED", "results": {
        "transcripts": [{"transcript": "थोड़ा सा।"}],
        "items": [
            {"type": "pronunciation", "start_time": "12.4", "end_time": "12.8",
             "alternatives": [{"content": "सा"}]},
            {"type": "pronunciation", "start_time": "12.0", "end_time": "12.3",
             "alternatives": [{"content": "थोड़ा", "confidence": "0.9"}]},
            {"type": "punctuation", "alternatives": [{"content": "।"}]},
        ]}}


@pytest.fixture
def clients():
    session = boto3.Session(region_name=job.region, aws_access_key_id=token_hex(10),
                            aws_secret_access_key=token_hex(20))
    service = TranscriptionService(session.client("transcribe"), session.client("s3"))
    with Stubber(service.transcribe) as asr, Stubber(service.s3) as s3:
        yield service, asr, s3
        asr.assert_no_pending_responses()
        s3.assert_no_pending_responses()


def test_fresh_probe_after_denial_and_unexpected_bad_request(clients):
    service, asr, _ = clients
    asr.add_client_error("get_transcription_job", "AccessDeniedException")
    with pytest.raises(ClientError, match="AccessDeniedException"):
        service.check_access()
    asr.add_client_error("get_transcription_job", "BadRequestException",
                         service_message="The requested job couldn't be found.")
    service.check_access()
    asr.add_client_error("get_transcription_job", "BadRequestException",
                         service_message="Invalid parameter")
    with pytest.raises(service.transcribe.exceptions.BadRequestException):
        service.check_access()


def test_standard_batch_and_timestamps(clients):
    service, asr, s3 = clients
    assert job.name == "andaaz-" + job.id
    assert job.media_uri == f"s3://test-bucket/clips/one/{job.id}.mp4"
    assert job.result_key == f"results/one/{job.id}.json"
    # Stubber rejects additional request fields, including deferred execution options.
    asr.add_response("start_transcription_job", record("IN_PROGRESS"), params)
    assert service.start(job).status == "IN_PROGRESS"
    asr.add_response("get_transcription_job", record("COMPLETED"), name)
    body = io.BytesIO(json.dumps(document()).encode())
    s3.add_response("get_object", {"ContentLength": len(body.getvalue()), "Body": body},
                    {"Bucket": job.bucket, "Key": job.result_key})
    transcript = service.poll(job).transcript
    assert body.closed
    assert transcript.text == "थोड़ा सा।"
    assert [word.text for word in transcript.words] == ["थोड़ा", "सा"]
    assert transcript.words[0].start == 12.0
    assert transcript.words[1].confidence is None


def test_conflict_reconciles_existing_job(clients):
    service, asr, _ = clients
    asr.add_client_error("start_transcription_job", "ConflictException", expected_params=params)
    asr.add_response("get_transcription_job", record("IN_PROGRESS"), name)
    assert service.start(job).status == "IN_PROGRESS"


def test_ownership_and_timestamps():
    with pytest.raises(ValueError):
        parse_transcript(document(), "other")
    bad = document()
    bad["results"]["items"][0]["end_time"] = "1"
    with pytest.raises(ValidationError):
        parse_transcript(bad, job.name)
    with pytest.raises(ValidationError):
        Job(**{**job.model_dump(), "family": "../outside"})


def test_deletion(clients):
    service, asr, s3 = clients
    asr.add_response("delete_transcription_job", {}, name)
    s3.add_response("delete_object", {}, {"Bucket": job.bucket, "Key": job.result_key})
    assert service.delete(job).status == "DELETED"


def test_internal_route_auth_and_error_redaction(clients):
    service, asr, _ = clients
    token = token_hex(32)
    settings = Settings(_env_file=None, app_mode="aws", worker_token=token, s3_bucket_name=job.bucket)
    app = FastAPI()
    app.include_router(job_routes(settings, service))

    async def check():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as api:
            path = "/internal/transcribe/start"
            assert (await api.post(path, json=job.model_dump())).status_code == 401
            api.headers["authorization"] = "Bearer " + token
            other = {**job.model_dump(), "bucket": "wrong-bucket"}
            assert (await api.post(path, json=other)).status_code == 409
            asr.add_client_error("start_transcription_job", "AccessDeniedException",
                                 service_message="private ARN", expected_params=params)
            response = await api.post(path, json=job.model_dump())
            assert response.status_code == 403
            assert response.json() == {"detail": "AWS_ACCESS"}

    asyncio.run(check())

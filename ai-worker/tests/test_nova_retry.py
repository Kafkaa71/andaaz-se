from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest

from app.config import Settings
from app.services.nova import GEMINI_MAX_ATTEMPTS, TransientLLMError, converse


class FakeApiError(Exception):
    def __init__(self, message: str, code: int | None = None, status: str | None = None):
        super().__init__(message)
        self.code = code
        self.status = status


def _gemini_settings() -> Settings:
    return Settings(
        _env_file=None,
        app_mode="aws",
        s3_bucket_name="test-bucket",
        worker_token="a" * 64,
        llm_provider="gemini",
        gemini_api_key="test-key",
        gemini_model="gemini-3.8-flash",
    )


def _fake_genai(side_effect):
    client = MagicMock()
    client.models.generate_content.side_effect = side_effect
    fake_types = SimpleNamespace(
        Part=SimpleNamespace(from_bytes=lambda data, mime_type: ("img", mime_type)),
        GenerateContentConfig=lambda **kwargs: kwargs,
        ThinkingConfig=lambda **kwargs: kwargs,
    )
    fake_genai_mod = SimpleNamespace(Client=lambda api_key: client, types=fake_types)
    return client, fake_genai_mod, fake_types


def test_gemini_retries_transient_errors_then_succeeds():
    ok_resp = SimpleNamespace(text='{"ok": true}')
    client, fake_genai_mod, fake_types = _fake_genai([
        FakeApiError("503 UNAVAILABLE", code=503, status="UNAVAILABLE"),
        FakeApiError("429 RESOURCE_EXHAUSTED", code=429, status="RESOURCE_EXHAUSTED"),
        ok_resp,
    ])
    sleep_calls = []

    with (
        patch.dict("sys.modules", {"google": SimpleNamespace(genai=fake_genai_mod), "google.genai": fake_genai_mod, "google.genai.types": fake_types}),
        patch("app.services.nova.time.sleep", side_effect=sleep_calls.append),
        patch("app.services.nova.random.uniform", return_value=1.0),
    ):
        result = converse(_gemini_settings(), [{"role": "user", "content": [{"text": "hi"}]}], 64)

    assert result["output"]["message"]["content"][0]["text"] == '{"ok": true}'
    assert client.models.generate_content.call_count == 3
    assert sleep_calls == [1.5, 3.0]


def test_gemini_exhausts_retries_and_raises_transient_error():
    errors = [FakeApiError("503 UNAVAILABLE", code=503, status="UNAVAILABLE")] * GEMINI_MAX_ATTEMPTS
    client, fake_genai_mod, fake_types = _fake_genai(errors)
    sleep_calls = []

    with (
        patch.dict("sys.modules", {"google": SimpleNamespace(genai=fake_genai_mod), "google.genai": fake_genai_mod, "google.genai.types": fake_types}),
        patch("app.services.nova.time.sleep", side_effect=sleep_calls.append),
        patch("app.services.nova.random.uniform", return_value=1.0),
    ):
        with pytest.raises(TransientLLMError) as exc_info:
            converse(_gemini_settings(), [{"role": "user", "content": [{"text": "hi"}]}], 64)

    assert exc_info.value.code == "LLM_UNAVAILABLE"
    assert exc_info.value.attempts == GEMINI_MAX_ATTEMPTS
    assert exc_info.value.status == 503
    assert client.models.generate_content.call_count == GEMINI_MAX_ATTEMPTS
    assert sleep_calls == [1.5, 3.0, 6.0]


def test_gemini_does_not_retry_non_transient_error():
    err = FakeApiError("400 INVALID_ARGUMENT", code=400, status="INVALID_ARGUMENT")
    client, fake_genai_mod, fake_types = _fake_genai([err])
    sleep_calls = []

    with (
        patch.dict("sys.modules", {"google": SimpleNamespace(genai=fake_genai_mod), "google.genai": fake_genai_mod, "google.genai.types": fake_types}),
        patch("app.services.nova.time.sleep", side_effect=sleep_calls.append),
    ):
        with pytest.raises(FakeApiError):
            converse(_gemini_settings(), [{"role": "user", "content": [{"text": "hi"}]}], 64)

    assert client.models.generate_content.call_count == 1
    assert sleep_calls == []

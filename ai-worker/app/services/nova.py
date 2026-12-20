"""Direct regional Bedrock Runtime client with optional Gemini API switch (LLM_PROVIDER)."""
from contextlib import closing
import random
import time

from botocore.config import Config

from app.config import Settings

GEMINI_MAX_ATTEMPTS = 4
GEMINI_BASE_DELAY_SEC = 1.5
GEMINI_MAX_DELAY_SEC = 12.0
TRANSIENT_HTTP_CODES = {429, 502, 503, 504}
TRANSIENT_STATUS_TOKENS = (
    "429",
    "502",
    "503",
    "504",
    "UNAVAILABLE",
    "RESOURCE_EXHAUSTED",
    "DEADLINE_EXCEEDED",
    "INTERNAL",
    "ABORTED",
    "TIMEOUT",
    "TIMED OUT",
    "CONNECTION RESET",
)


class TransientLLMError(RuntimeError):
    """Raised when transient upstream LLM errors persist after bounded retries."""

    def __init__(self, message: str, *, code: str = "LLM_UNAVAILABLE", status=None, attempts: int = 1):
        super().__init__(message)
        self.code = code
        self.status = status
        self.attempts = attempts


def _classify_gemini_error(error: Exception) -> tuple[bool, int | str]:
    if isinstance(error, (TimeoutError, ConnectionError)):
        return True, type(error).__name__
    for attr in ("code", "status_code"):
        val = getattr(error, attr, None)
        if isinstance(val, int) and val in TRANSIENT_HTTP_CODES:
            return True, val
        if isinstance(val, str) and val.isdigit() and int(val) in TRANSIENT_HTTP_CODES:
            return True, int(val)
    status = getattr(error, "status", None)
    msg = str(error)
    combined = f"{status or ''} {msg}".upper()
    for token in TRANSIENT_STATUS_TOKENS:
        if token in combined:
            label = int(token) if token.isdigit() else token
            return True, label
    return False, getattr(error, "code", None) or type(error).__name__


def _backoff_delay(attempt_index: int) -> float:
    base = min(GEMINI_MAX_DELAY_SEC, GEMINI_BASE_DELAY_SEC * (2 ** attempt_index))
    return round(base * random.uniform(0.75, 1.25), 2)


def _converse_gemini(settings: Settings, messages: list, max_tokens: int):
    if not settings.gemini_api_key or not settings.gemini_api_key.get_secret_value().strip():
        raise RuntimeError("GEMINI_API_KEY is not configured")

    from google import genai
    from google.genai import types

    contents = []
    for message in messages:
        for block in message.get("content", []):
            if "image" in block:
                raw_bytes = block["image"]["source"]["bytes"]
                fmt = block["image"].get("format", "jpeg")
                contents.append(types.Part.from_bytes(data=raw_bytes, mime_type=f"image/{fmt}"))
            elif "text" in block:
                contents.append(block["text"])

    client = genai.Client(api_key=settings.gemini_api_key.get_secret_value().strip())
    # Disable thinking tokens so Gemini does not truncate JSON inside max_output_tokens.
    config = types.GenerateContentConfig(
        temperature=0,
        max_output_tokens=max_tokens,
        response_mime_type="application/json",
        thinking_config=types.ThinkingConfig(thinking_budget=0),
    )
    response = None
    for attempt in range(GEMINI_MAX_ATTEMPTS):
        attempt_num = attempt + 1
        try:
            response = client.models.generate_content(
                model=settings.gemini_model,
                contents=contents,
                config=config,
            )
            if attempt > 0:
                print(
                    f"Gemini request succeeded on attempt {attempt_num}/{GEMINI_MAX_ATTEMPTS}",
                    flush=True,
                )
            break
        except Exception as error:
            transient, label = _classify_gemini_error(error)
            if transient and attempt_num < GEMINI_MAX_ATTEMPTS:
                delay = _backoff_delay(attempt)
                print(
                    f"Gemini transient error (attempt {attempt_num}/{GEMINI_MAX_ATTEMPTS}, status={label}): retrying in {delay:.2f}s",
                    flush=True,
                )
                time.sleep(delay)
                continue
            if transient:
                print(
                    f"Gemini transient error exhausted after {attempt_num}/{GEMINI_MAX_ATTEMPTS} attempts (status={label})",
                    flush=True,
                )
                raise TransientLLMError(
                    f"AI extraction service temporarily unavailable ({label}) after {attempt_num} attempts.",
                    code="LLM_UNAVAILABLE",
                    status=label,
                    attempts=attempt_num,
                ) from error
            print(
                f"Gemini non-transient error on attempt {attempt_num}/{GEMINI_MAX_ATTEMPTS} (status={label})",
                flush=True,
            )
            raise
    if response is None:
        raise TransientLLMError(
            "AI extraction service temporarily unavailable.",
            code="LLM_UNAVAILABLE",
            attempts=GEMINI_MAX_ATTEMPTS,
        )
    text = (getattr(response, "text", None) or "").strip()
    if not text:
        raise ValueError("Gemini returned an empty response")
    # Match Bedrock Converse response envelope so callers and Pydantic checks stay untouched.
    return {"output": {"message": {"content": [{"text": text}]}}}


def converse(settings: Settings, messages: list, max_tokens: int = 512):
    if settings.app_mode != "aws":
        raise RuntimeError("Model inference is disabled in local mode")
    if not 1 <= max_tokens <= 4096:
        raise ValueError("Invalid output token limit")

    if getattr(settings, "llm_provider", "bedrock") == "gemini":
        return _converse_gemini(settings, messages, max_tokens)

    session = settings.aws_session()
    visual = any("image" in block for message in messages for block in message["content"])
    network = Config(
        connect_timeout=10 if visual else 4,
        read_timeout=120 if visual else 60,
        retries={"total_max_attempts": 1},
    )
    with closing(session.client("bedrock-runtime", config=network)) as client:
        # Settings validates the Sydney Region and exact base model ID. No profile fallback.
        return client.converse(
            modelId=settings.bedrock_model_id,
            messages=messages,
            inferenceConfig={"maxTokens": max_tokens, "temperature": 0},
        )

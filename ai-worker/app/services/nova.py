"""Direct regional Bedrock Runtime client with optional Gemini API switch (LLM_PROVIDER)."""
from contextlib import closing
import time

from botocore.config import Config

from app.config import Settings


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
    last_error = None
    response = None
    for attempt in range(2):
        try:
            response = client.models.generate_content(
                model=settings.gemini_model,
                contents=contents,
                config=config,
            )
            break
        except Exception as error:
            last_error = error
            msg = str(error)
            if attempt == 0 and ("503" in msg or "UNAVAILABLE" in msg):
                time.sleep(2)
                continue
            raise
    if response is None:
        raise last_error or RuntimeError("Gemini request failed")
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

import os
from pathlib import Path
from typing import Literal

import boto3
from pydantic import Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=Path(__file__).resolve().parents[1] / ".env",
        env_file_encoding="utf-8-sig",
        hide_input_in_errors=True,
    )

    host: str = "127.0.0.1"
    port: int = Field(default=8000, ge=1, le=65535)
    app_mode: Literal["local", "aws"] = "local"
    allow_non_loopback: bool = False
    aws_region: Literal["ap-southeast-2"] = "ap-southeast-2"
    aws_default_region: Literal["ap-southeast-2"] = "ap-southeast-2"
    aws_account_id: str = "728501498855"
    bedrock_model_id: Literal["amazon.nova-lite-v1:0"] = "amazon.nova-lite-v1:0"
    llm_provider: Literal["bedrock", "gemini"] = "bedrock"
    gemini_api_key: SecretStr | None = None
    gemini_model: str = "gemini-3.8-flash"
    story_image_key: SecretStr | None = None
    story_image_model: str = "gpt-image-1.5"
    transcribe_language: Literal["hi-IN", "en-IN"] = "hi-IN"
    use_task_role: bool = False
    aws_profile: str = "andaaz-team"
    s3_bucket_name: str = ""
    recipe_table: str = ""
    playback_state_table: str = "RecipePlaybackState"
    worker_token: SecretStr | None = None

    def _has_env_aws_creds(self) -> bool:
        return bool(os.getenv("AWS_ACCESS_KEY_ID", "").strip() and os.getenv("AWS_SECRET_ACCESS_KEY", "").strip())

    def aws_session(self):
        use_default_chain = self.use_task_role or self._has_env_aws_creds()
        return boto3.Session(profile_name=None if use_default_chain else self.aws_profile, region_name=self.aws_region)

    @model_validator(mode="after")
    def check_cloud_settings(self):
        if self.app_mode == "aws":
            hosted = self.allow_non_loopback or self.use_task_role or self._has_env_aws_creds()
            if not hosted and self.host != "127.0.0.1":
                raise ValueError("AWS development mode requires loopback")
            if not self.s3_bucket_name or not self.aws_region:
                raise ValueError("Set S3_BUCKET_NAME and AWS_REGION")
            if not hosted and not self.aws_profile:
                raise ValueError("Set S3_BUCKET_NAME, AWS_REGION and AWS_PROFILE")
            if not self.worker_token or len(self.worker_token.get_secret_value()) < 32:
                raise ValueError("Use npm run dev:aws to set a private worker token")
        return self

from secrets import token_hex
from unittest.mock import patch

import pytest
from pydantic import ValidationError

from app.config import Settings
from app.services.nova import converse


def test_sydney_only():
    for invalid in [{"aws_region": "other"}, {"aws_default_region": "other"},
                    {"bedrock_model_id": "cross-region-model"}]:
        with pytest.raises(ValidationError):
            Settings(_env_file=None, **invalid)


def test_direct_model_and_local_guard():
    local = Settings(_env_file=None)
    messages = [{"role": "user", "content": [{"text": "test"}]}]
    with patch("app.config.boto3.Session") as session:
        with pytest.raises(RuntimeError):
            converse(local, messages)
        session.assert_not_called()
        cloud = Settings(_env_file=None, app_mode="aws", s3_bucket_name="test-bucket",
                         worker_token=token_hex(32))
        converse(cloud, messages, 8)
        session.assert_called_once_with(profile_name="andaaz-team", region_name="ap-southeast-2")
        client = session.return_value.client.return_value
        client.close.assert_called_once()
        client.converse.assert_called_once_with(modelId="amazon.nova-lite-v1:0",
                                                messages=messages,
                                                inferenceConfig={"maxTokens": 8, "temperature": 0})

import asyncio

import httpx
import pytest
from pydantic import ValidationError

from app.config import Settings
from app.main import app


async def request(path):
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        return await client.get(path)


def test_local_health():
    response = asyncio.run(request("/health"))
    assert response.status_code == 200
    assert response.json() == {
        "status": "ok",
        "service": "ai-worker",
        "mode": "local",
        "aws": "disabled",
    }


def test_unknown_route():
    assert asyncio.run(request("/jobs")).status_code == 404


@pytest.mark.parametrize("invalid", [{"port": 0}, {"port": 70000}, {"app_mode": "aws"}])
def test_settings_fail_closed(invalid):
    with pytest.raises(ValidationError):
        Settings(**invalid)

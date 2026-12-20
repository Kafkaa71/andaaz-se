from typing import Literal

from pydantic import BaseModel


class WorkerHealth(BaseModel):
    service: Literal["ai-worker"] = "ai-worker"
    status: Literal["ok"] = "ok"
    mode: Literal["local", "aws"]
    aws: Literal["disabled", "configured"] = "disabled"

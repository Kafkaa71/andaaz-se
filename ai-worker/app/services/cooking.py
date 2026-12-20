"""DynamoDB persistence for upload reservations and semantic recipe records (RECIPE_TABLE).

Table schema:
  - Partition key: pk (String, HASH) — no sort key, no GSIs
  - Billing: PAY_PER_REQUEST
  - TTL attribute: expiresAt
  - Reads: ConsistentRead=True
  - Records:
      upload#{jobId}   -> recipeId, owner, visibility, optional title/description, expiresAt
      recipe#{recipeId} -> semantic RecipeResponse fields only (no image URLs/paths)
"""
from decimal import Decimal
from typing import Any

from app.schemas.recipe import RecipeResponse, UploadReservation


class RecipeTableNotConfiguredError(RuntimeError):
    """Raised when RECIPE_TABLE is empty/unset in the worker environment."""


def _clean_for_dynamo(value: Any) -> Any:
    if isinstance(value, float):
        return Decimal(str(value))
    if isinstance(value, dict):
        return {k: _clean_for_dynamo(v) for k, v in value.items() if v is not None}
    if isinstance(value, list):
        return [_clean_for_dynamo(item) for item in value]
    return value


def _from_dynamo(value: Any) -> Any:
    if isinstance(value, Decimal):
        return int(value) if value % 1 == 0 else float(value)
    if isinstance(value, dict):
        return {k: _from_dynamo(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_from_dynamo(item) for item in value]
    return value


class CookingStore:
    def __init__(self, table_name: str, table=None):
        self.table_name = (table_name or "").strip()
        self._table = table

    @classmethod
    def from_settings(cls, settings):
        name = (getattr(settings, "recipe_table", "") or "").strip()
        if not name:
            return cls("")
        session = settings.aws_session()
        dynamodb = session.resource("dynamodb")
        return cls(name, dynamodb.Table(name))

    def _require_table(self):
        if not self.table_name or self._table is None:
            raise RecipeTableNotConfiguredError("RECIPE_TABLE is not configured")
        return self._table

    def put_upload(self, job_id: str, reservation: UploadReservation) -> dict:
        table = self._require_table()
        item = {"pk": f"upload#{job_id}", **reservation.model_dump(exclude_none=True)}
        table.put_item(Item=_clean_for_dynamo(item))
        return item

    def get_upload(self, job_id: str) -> dict | None:
        table = self._require_table()
        resp = table.get_item(Key={"pk": f"upload#{job_id}"}, ConsistentRead=True)
        item = resp.get("Item")
        return _from_dynamo(item) if item else None

    def delete_upload(self, job_id: str) -> None:
        table = self._require_table()
        table.delete_item(Key={"pk": f"upload#{job_id}"})

    def put_recipe(self, recipe_id: str, recipe: RecipeResponse) -> dict:
        table = self._require_table()
        payload = recipe.model_copy(update={"recipeId": recipe_id}).model_dump(exclude_none=True)
        item = {"pk": f"recipe#{recipe_id}", **payload}
        table.put_item(Item=_clean_for_dynamo(item))
        return payload

    def get_recipe(self, recipe_id: str) -> dict | None:
        table = self._require_table()
        resp = table.get_item(Key={"pk": f"recipe#{recipe_id}"}, ConsistentRead=True)
        item = resp.get("Item")
        if not item:
            return None
        clean = _from_dynamo(item)
        clean.pop("pk", None)
        return RecipeResponse.model_validate(clean).model_dump(exclude_none=True)

    def delete_recipe(self, recipe_id: str) -> None:
        table = self._require_table()
        table.delete_item(Key={"pk": f"recipe#{recipe_id}"})

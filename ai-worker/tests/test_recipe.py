from unittest.mock import patch

import pytest

from app.schemas.transcription import Transcript
from app.services.recipe import draft_recipe


def test_recipe_uses_original_words_and_times():
    transcript = Transcript(text="add salt", words=[
        dict(text="add", start=1, end=2), dict(text="salt", start=2, end=3)])
    with patch("app.services.recipe.converse") as model:
        content = {"text": '{"title":"Soup","ingredients":[[1,1]],"steps":[[0,1]]}'}
        model.return_value = {"output": {"message": {"content": [content]}}}
        recipe = draft_recipe(None, transcript)
        assert recipe.ingredients[0].time == 2
        assert recipe.steps[0].text == "add salt"
        content["text"] = '{"title":"Soup","ingredients":[],"steps":[[0,2]]}'
        with pytest.raises(ValueError):
            draft_recipe(None, transcript)

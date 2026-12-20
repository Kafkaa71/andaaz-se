from unittest.mock import Mock, patch
import json
import pytest

from app.vision.actions import VisualRequest
from app.vision.fusion import combine


@pytest.mark.parametrize("ingredient", ["oats", "बाजरा", "quinoa"])
def test_draft_uses_current_clip_words_and_checks_gestures(ingredient):
    request = VisualRequest(job=dict(id="a"*32, family="home", language="en-IN",
                                     bucket="test", region="ap-southeast-2"),
                            transcript=dict(text=ingredient, words=[
                                dict(text=ingredient, start=1, end=2),
                                dict(text="fold", start=3, end=4)]))
    data = dict(title="Draft", ingredients=[dict(name=[0, 0])],
                steps=[dict(speech=[1, 1], instruction="Fold", frames=[0])],
                observations=[dict(frame=0, action="Mixture thickens")])
    with patch("app.vision.fusion.extract", return_value=[(3, None)]) as extract, \
            patch("app.vision.fusion.storyboard", return_value=b"image"), \
            patch("app.vision.fusion.converse") as model:
        def run():
            model.return_value = {"output":{"message":{"content":[{"text": json.dumps(data)}]}}}
            return combine(None, Mock(), request)
        result = run()
        assert result["recipe"]["ingredients"][0]["text"] == ingredient
        assert result["recipe"]["ingredients"][0]["name"] == ingredient
        assert result["recipe"]["ingredients"][0]["review"]
        assert result["recipe"]["steps"][0]["quote"] == "fold"
        assert result["events"][0]["stepIndex"] == 0
        assert ingredient in model.call_args.args[1][0]["content"][1]["text"]
        model.assert_called_once()
        # Out-of-window gesture links are skipped safely instead of failing the recipe.
        extract.return_value = [(30, None)]
        unlinked = run()
        assert "stepIndex" not in unlinked["events"][0]
        # Out-of-bounds transcript spans are still rejected strictly.
        data["ingredients"][0]["name"] = [0, 5]
        with pytest.raises(ValueError):
            run()


def test_draft_handles_null_ingredient_span_and_null_lists():
    request = VisualRequest(
        job=dict(id="b" * 32, family="home", language="hi-IN", bucket="test", region="ap-southeast-2"),
        transcript=dict(text="dal tadka", words=[
            dict(text="dal", start=1, end=2),
            dict(text="cook", start=3, end=5),
        ]),
    )
    data = dict(
        title="Dal Tadka",
        ingredients=[
            dict(name=[0, 0], amount=None, nameEn="Toor Dal", amountEn="1 cup"),
            dict(name=None, amount=None, nameEn="Curry Leaves", amountEn="a few"),
            dict(name=None, amount=None, nameEn=None, amountEn=None),
        ],
        steps=[dict(speech=[1, 1], instruction="Cook well.", kitchenware=None, frames=[99])],
        observations=None,
    )
    with patch("app.vision.fusion.extract", return_value=[(4, None)]), \
            patch("app.vision.fusion.storyboard", return_value=b"image"), \
            patch("app.vision.fusion.converse") as model:
        model.return_value = {"output": {"message": {"content": [{"text": json.dumps(data)}]}}}
        result = combine(None, Mock(), request)

    ingredients = result["recipe"]["ingredients"]
    assert len(ingredients) == 2
    assert ingredients[0] == {
        "text": "1 cup Toor Dal",
        "time": 1.0,
        "name": "Toor Dal",
        "cue": "1 cup",
        "review": True,
        "optional": False,
    }
    assert ingredients[1] == {
        "text": "a few Curry Leaves",
        "time": 0.0,
        "name": "Curry Leaves",
        "cue": "a few",
        "review": True,
        "optional": False,
    }
    assert result["events"] == []

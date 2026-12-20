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
        assert result["recipe"]["ingredients"][0]["review"]
        assert result["recipe"]["steps"][0]["quote"] == "fold"
        assert result["events"][0]["stepIndex"] == 0
        assert ingredient in model.call_args.args[1][0]["content"][1]["text"]
        model.assert_called_once()
        extract.return_value = [(30, None)]
        with pytest.raises(ValueError):
            run()
        data["ingredients"][0]["name"] = [0, 5]
        with pytest.raises(ValueError):
            run()

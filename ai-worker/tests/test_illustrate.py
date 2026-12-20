import base64
import json
from unittest.mock import Mock, patch
import numpy as np
import cv2
from app.vision.illustrate import Chapter, illustrate


def test_art_contract():
    chapter = Chapter(title="Test", ingredients=["one pear"], steps=["Wash", "Slice the pear"], index=1)
    settings = Mock(story_image_model="test-model")
    settings.story_image_key.get_secret_value.return_value = "test"
    plan = dict(title="Slice", explanation="Slice thinly", action="Cut", utensils=["knife"],
                ingredients=[0, 12], previous="washed", current="slicing", expected="slices",
                heat="high", duration="3 minutes", safety=None, effects=[], scene="A sliced pear")
    image = np.zeros((1024, 1536, 3), np.uint8)
    image[:, :500] = 200
    data = base64.b64encode(cv2.imencode(".png", image)[1]).decode()
    with patch("app.vision.illustrate.converse") as chat, patch("app.vision.illustrate.urlopen") as http:
        chat.return_value = {"output":{"message":{"content":[{"text":json.dumps(plan)}]}}}
        http.return_value.__enter__.return_value.read.return_value = json.dumps({"data":[{"b64_json":data}]})
        result = illustrate(settings, chapter)
        assert result["metadata"]["ingredients"] == chapter.ingredients
        assert result["metadata"]["duration"] is None and result["metadata"]["heat"] is None
        assert base64.b64decode(result["webp"])[8:12] == b"WEBP"
        assert b"A sliced pear" in http.call_args.args[0].data
        assert b"reference.png" in http.call_args.args[0].data
        http.assert_called_once()

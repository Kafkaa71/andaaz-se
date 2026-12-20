from unittest.mock import Mock, patch

import pytest

from app.vision.actions import VisualRequest, analyse


def test_visual_evidence():
    request = VisualRequest(job=dict(id="a"*32, family="home", language="en-IN",
                                     bucket="test", region="ap-southeast-2"),
                            transcript=dict(text="salt later", words=[
                                dict(text="salt", start=1, end=2), dict(text="later", start=20, end=21)]))
    with patch("app.vision.actions.storyboard", return_value=b"image"), patch("app.vision.actions.sample", return_value=[(3, b"image")]), patch("app.vision.actions.converse") as model:
        block = {"text": '{"observations":[{"frame":0,"action":"add","unit":"pinch","count":2}]}'}
        model.return_value = {"output": {"message": {"content": [block]}}}
        event = analyse(None, Mock(), request)["events"][0]
        messages = model.call_args.args[1]
        assert len(messages) == 1 and messages[0]["role"] == "user"
        image, prompt = messages[0]["content"]
        assert image == {"image": {"format": "jpeg", "source": {"bytes": b"image"}}}
        assert prompt["text"].strip() and "salt" in prompt["text"] and "later" not in prompt["text"]
        assert event["speech"] == "salt" and event["speechTime"] == 1
        assert event["estimate"] == "2 pinches" and event["time"] == 3
        block["text"] = '{"observations":[{"frame":1,"action":"add"}]}'
        with pytest.raises(ValueError):
            analyse(None, Mock(), request)


def test_real_video_request(tmp_path):
    import cv2
    import numpy as np
    from app.vision.actions import sample, storyboard

    path = tmp_path / "motion.mp4"
    writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"mp4v"), 12, (320, 240))
    assert writer.isOpened()
    for i in range(144):
        image = np.zeros((240, 320, 3), np.uint8)
        cv2.circle(image, (40 + i * 5 % 230, 120), 36, (0, 255, 255), -1)
        writer.write(image)
    writer.release()
    frames = sample(path)
    assert len(frames) == 8
    assert all(0 <= t < 12 for t, _ in frames)
    assert all(a[0] < b[0] for a, b in zip(frames, frames[1:]))
    for _, strip in frames:
        left, right = np.hsplit(strip[32:], 2)
        assert np.any(left != right)
    encoded = storyboard(frames)
    assert len(encoded) < 3750000
    assert cv2.imdecode(np.frombuffer(encoded, np.uint8), cv2.IMREAD_COLOR) is not None


def test_validation_details_are_sanitized():
    from app.routes import visual_error
    from botocore.exceptions import ClientError
    error = ClientError({"Error": {"Code": "ValidationException",
                                    "Message": "invalid image with private text"}}, "Converse")
    assert visual_error(error) == "BEDROCK_VALIDATION_IMAGE"


def test_transport_error_categories():
    from botocore import exceptions as sdk
    from app.routes import transport_error
    assert transport_error(sdk.ReadTimeoutError(endpoint_url="test")) == "BEDROCK_TIMEOUT"
    assert transport_error(sdk.EndpointConnectionError(endpoint_url="test")) == "BEDROCK_CONNECTION"
    assert transport_error(sdk.ParamValidationError(report="private")) == "BEDROCK_REQUEST"
    assert transport_error(sdk.NoCredentialsError()) == "BEDROCK_AUTH"


def test_camera_translation_is_not_a_hand_gesture():
    import cv2
    import numpy as np
    from app.vision.actions import tile, movement
    image = np.random.default_rng(17).integers(0, 255, (144, 192, 3), dtype=np.uint8)
    assert movement(tile((image, image), 0)) is None
    shifted = np.roll(image, 5, axis=1)
    assert movement(tile((image, shifted), 0)) is None
    local = image.copy()
    local[35:105, 50:130] = shifted[35:105, 50:130]
    assert movement(tile((image, local), 0)) == "right"

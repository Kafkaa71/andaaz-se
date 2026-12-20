from unittest.mock import patch
import pytest

from app.vision.compare import compare, Pair


@patch("app.vision.compare.converse")
def test_compare_stills(model):
    with pytest.raises(ValueError):
        compare(None, Pair(reference="abcd", current="abcd"))
    model.assert_not_called()
    model.return_value = {"output": {"message": {"content": [
        {"text": '{"differences":[],"uncertainty":"Too dark"}'}
    ]}}}
    result = compare(None, Pair(reference="/9j/", current="/9j/"))
    assert not result.differences
    assert result.uncertainty == "Too dark"
    assert model.call_count == 1

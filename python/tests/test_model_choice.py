import pytest

from support_desk.model_choice import UnknownProvider, choose_model


def test_an_unknown_provider_is_rejected_by_name() -> None:
    with pytest.raises(UnknownProvider, match="openai"):
        choose_model({"SUPPORT_DESK_PROVIDER": "openai"})


def test_ollama_describes_its_model_under_the_full_model_name() -> None:
    choice = choose_model({"SUPPORT_DESK_PROVIDER": "ollama"})

    assert list(choice.settings) == [choice.model]

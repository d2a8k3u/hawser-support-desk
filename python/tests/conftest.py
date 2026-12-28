import json
from collections.abc import Iterator
from pathlib import Path

import pytest

from support_desk.model_choice import ModelChoice
from tests.scripted_model import scripted_model

ITEMS = [{"name": "Comandante C40 grinder", "quantity": 1, "price_cents": 24900}]
ORDERS = [
    {
        "id": "1042",
        "customer": "Petr Svoboda",
        "email": "petr@example.com",
        "status": "delivered",
        "items": ITEMS,
    },
    {
        "id": "1043",
        "customer": "Eva Dvorak",
        "email": "eva@example.com",
        "status": "shipped",
        "items": ITEMS,
    },
]


@pytest.fixture(scope="session")
def model() -> Iterator[ModelChoice]:
    with scripted_model() as choice:
        yield choice


@pytest.fixture
def orders_path(tmp_path: Path) -> Path:
    path = tmp_path / "orders.json"
    path.write_text(json.dumps(ORDERS))
    return path

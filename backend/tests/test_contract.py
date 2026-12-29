"""API contract is frozen: the generated OpenAPI spec must equal the
committed openapi.json snapshot. Any endpoint/schema change fails here
until the contract is deliberately regenerated:

    UPDATE_CONTRACT=1 pytest tests/test_contract.py   (or: make contract)

That regeneration diff IS the contract change — review it like code."""

import json
import os
from pathlib import Path

from app.main import app

SNAPSHOT = Path(__file__).parent.parent / "openapi.json"


def test_openapi_contract_unchanged():
    spec = json.loads(json.dumps(app.openapi(), sort_keys=True))
    if os.environ.get("UPDATE_CONTRACT") == "1":
        SNAPSHOT.write_text(json.dumps(spec, indent=2, sort_keys=True) + "\n")
    assert spec == json.loads(SNAPSHOT.read_text()), (
        "API contract changed — regenerate with UPDATE_CONTRACT=1 "
        "pytest tests/test_contract.py and review the openapi.json diff"
    )

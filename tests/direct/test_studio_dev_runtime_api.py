import ast
from pathlib import Path

import pytest


STUDIO_CONTRACTS = (
    Path("contracts/AgentEvaluationJudge.py"),
    Path("contracts/ArenaComparisonJudge.py"),
)
STUDIO_RUNNER = "py-genlayer:kzybg95x1gn21dw72m7hyg0maaap04n4nx55j9yt6fkdqxtz6bz0"


def _vm_calls(path: Path) -> list[str]:
    tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    calls: list[str] = []
    for node in ast.walk(tree):
        if not isinstance(node, ast.Call) or not isinstance(node.func, ast.Attribute):
            continue
        owner = node.func.value
        if (
            isinstance(owner, ast.Attribute)
            and owner.attr == "vm"
            and isinstance(owner.value, ast.Name)
            and owner.value.id == "gl"
        ):
            calls.append(node.func.attr)
    return calls


@pytest.mark.parametrize("contract_path", STUDIO_CONTRACTS)
def test_studio_contract_uses_v04_custom_validator_api(contract_path: Path):
    source = contract_path.read_text(encoding="utf-8")
    assert source.splitlines()[:2] == ["# v0.4.0", f'# {{ "Depends": "{STUDIO_RUNNER}" }}']

    calls = _vm_calls(contract_path)
    assert "run_nondet" in calls
    assert "run_nondet_unsafe" not in calls

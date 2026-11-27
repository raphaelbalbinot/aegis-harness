import json
import re
import sys
from pathlib import Path

def _load_config(root_dir: Path) -> dict:
    cfg = root_dir / "harness.config.json"
    if not cfg.exists():
        return {"testDirs": ["tests"]}
    try:
        config_payload = json.loads(cfg.read_text(encoding="utf-8"))
        return config_payload.get("testNaming", {"testDirs": ["tests"]})
    except Exception:
        return {"testDirs": ["tests"]}


def _check_single_test_file(file_path: Path, dir_label: str, root_dir: Path) -> str | None:
    if not file_path.is_file() or ".agents" in file_path.parts or ".agent" in file_path.parts:
        return None
    name = file_path.name
    rel = file_path.relative_to(root_dir)
    if name.endswith(".py") and name != "__init__.py" and not name.startswith("test_") and not name.endswith("_test.py"):
        return f"[TEST NAMING] Arquivo Python em {dir_label} não segue test_*.py ou *_test.py: {rel}"
    if name.endswith(".php") and not name.endswith("Test.php"):
        return f"[TEST NAMING] Arquivo PHP em {dir_label} não termina em Test.php: {rel}"
    return None


def _scan_test_directory(d_path: Path, test_dir: str, root_dir: Path) -> list[str]:
    if not d_path.is_dir():
        return []
    found_errors: list[str] = []
    for candidate in d_path.rglob("*"):
        violation = _check_single_test_file(candidate, test_dir, root_dir)
        if violation:
            found_errors.append(violation)
    return found_errors


def check_test_naming(root_dir: Path) -> tuple[bool, list[str]]:
    cfg = _load_config(root_dir)
    errors: list[str] = []
    for test_dir in cfg.get("testDirs", ["tests"]):
        errors.extend(_scan_test_directory(root_dir / test_dir, test_dir, root_dir))
    return len(errors) == 0, errors

def main() -> int:
    root = Path.cwd()
    ok, errors = check_test_naming(root)
    if not ok:
        for err in errors:
            sys.stderr.write(f"{err}\n")
        return 1
    sys.stdout.write("OK - Nomenclatura de testes aderente.\n")
    return 0

if __name__ == "__main__":
    sys.exit(main())
import ast
import json
import sys
from pathlib import Path

_EXEMPT_IMPORTS = {"annotations", "TYPE_CHECKING"}

def _load_config(root_dir: Path) -> dict:
    cfg = root_dir / "harness.config.json"
    if not cfg.exists():
        return {"sourceDirs": ["app", "scripts", "tests"]}
    try:
        config_payload = json.loads(cfg.read_text(encoding="utf-8"))
        return config_payload.get("deadCode", {"sourceDirs": ["app", "scripts", "tests"]})
    except Exception:
        return {"sourceDirs": ["app", "scripts", "tests"]}


def _extract_tokens_from_string(raw_text: str) -> set[str]:
    cleaned = raw_text.replace("[", " ").replace("]", " ").replace(",", " ")
    return {token.strip() for token in cleaned.split() if token.strip()}


def _collect_referenced_names(tree: ast.Module) -> set[str]:
    referenced: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Load):
            referenced.add(node.id)
        elif isinstance(node, ast.Attribute):
            referenced.add(node.attr)
        elif isinstance(node, ast.Constant) and isinstance(node.value, str):
            referenced.update(_extract_tokens_from_string(node.value))
    return referenced


def _extract_imported_aliases(node: ast.stmt) -> list[tuple[str, int]]:
    if isinstance(node, ast.Import):
        names = [alias.asname or alias.name.split(".")[0] for alias in node.names]
        return [(n, node.lineno) for n in names if n not in _EXEMPT_IMPORTS]
    if isinstance(node, ast.ImportFrom):
        names = [alias.asname or alias.name for alias in node.names if alias.name != "*"]
        return [(n, node.lineno) for n in names if n not in _EXEMPT_IMPORTS]
    return []


def _collect_top_level_imports(tree: ast.Module) -> list[tuple[str, int]]:
    imported: list[tuple[str, int]] = []
    for node in tree.body:
        imported.extend(_extract_imported_aliases(node))
    return imported


def _collect_unused_private_functions(tree: ast.Module, all_repo_tokens: set[str]) -> list[tuple[str, int]]:
    unused_funcs: list[tuple[str, int]] = []
    for node in tree.body:
        if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            continue
        if not node.name.startswith("_") or node.name.startswith("__"):
            continue
        if node.decorator_list or node.name.startswith("visit_"):
            continue
        if node.name not in all_repo_tokens:
            unused_funcs.append((node.name, node.lineno))
    return unused_funcs


def _discover_python_files(root_dir: Path, source_dirs: list[str]) -> list[Path]:
    py_files: list[Path] = []
    for folder in source_dirs:
        target = root_dir / folder
        if target.exists():
            py_files.extend(p for p in target.rglob("*.py") if p.name != "__init__.py" and ".agents" not in p.parts and ".agent" not in p.parts)
    return py_files


def _audit_single_module(
    rel_path: str,
    tree: ast.Module,
    repo_loaded_names: set[str],
) -> list[str]:
    errors: list[str] = []
    local_refs = _collect_referenced_names(tree)
    unused_imports = [
        (name, lineno) for name, lineno in _collect_top_level_imports(tree) if name not in local_refs
    ]
    for imp_name, lineno in unused_imports:
        errors.append(
            f"[DEAD-IMPORT] {rel_path}:{lineno} -> Import '{imp_name}' não utilizado (esperado=referenciado, recebido=órfão)."
        )
    for fn_name, lineno in _collect_unused_private_functions(tree, repo_loaded_names):
        errors.append(
            f"[DEAD-FUNCTION] {rel_path}:{lineno} -> Função privada '{fn_name}' nunca chamada (esperado=referenciada, recebido=órfã)."
        )
    return errors


def check_python_dead_code(root_dir: Path) -> tuple[bool, list[str]]:
    cfg = _load_config(root_dir)
    source_dirs = cfg.get("sourceDirs", ["app", "scripts", "tests"])
    parsed_trees: dict[Path, ast.Module] = {}
    repo_loaded_names: set[str] = set()
    for py_file in _discover_python_files(root_dir, source_dirs):
        try:
            tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
            parsed_trees[py_file] = tree
            repo_loaded_names.update(_collect_referenced_names(tree))
        except Exception:
            pass

    errors: list[str] = []
    for py_file, tree in sorted(parsed_trees.items()):
        rel_path = py_file.relative_to(root_dir).as_posix()
        errors.extend(_audit_single_module(rel_path, tree, repo_loaded_names))
    return len(errors) == 0, errors


def main() -> int:
    root = Path.cwd()
    ok, errors = check_python_dead_code(root)
    if not ok:
        for err in errors:
            sys.stderr.write(f"{err}\n")
        return 1
    sys.stdout.write("OK - Zero imports não utilizados ou funções privadas órfãs.\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
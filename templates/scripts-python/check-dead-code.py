import ast
import json
import sys
from pathlib import Path

_EXEMPT_IMPORTS = {"annotations", "TYPE_CHECKING"}
_EXCLUDED_DEAD_CODE_PARTS = {
    "__pycache__",
    ".venv",
    "venv",
    ".git",
    "node_modules",
    ".agents",
    ".agent",
    "site-packages",
    "build",
    "dist",
}
_DEFAULT_DEAD_CODE_CFG = {"sourceDirs": ["app", "scripts", "tests"]}


def _load_config(root_dir: Path) -> dict:
    cfg = root_dir / "harness.config.json"
    if not cfg.exists():
        return dict(_DEFAULT_DEAD_CODE_CFG)
    try:
        config_payload = json.loads(cfg.read_text(encoding="utf-8-sig"))
        return config_payload.get("deadCode", dict(_DEFAULT_DEAD_CODE_CFG))
    except (OSError, json.JSONDecodeError) as exc:
        log_entry = {
            "event": "dead_code_config_fallback",
            "path": str(cfg),
            "error": f"{type(exc).__name__}: {exc}",
        }
        sys.stderr.write(f"{json.dumps(log_entry, ensure_ascii=False)}\n")
        return dict(_DEFAULT_DEAD_CODE_CFG)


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


def _alias_root_name(alias: ast.alias, strip_dot: bool) -> str:
    if alias.asname:
        return alias.asname
    return alias.name.split(".")[0] if strip_dot else alias.name


def _filter_exempt_aliases(names: list[str], lineno: int) -> list[tuple[str, int]]:
    result: list[tuple[str, int]] = []
    for name in names:
        if name != "*" and name not in _EXEMPT_IMPORTS:
            result.append((name, lineno))
    return result


def _extract_imported_aliases(node: ast.stmt) -> list[tuple[str, int]]:
    if isinstance(node, ast.Import):
        raw_names = [_alias_root_name(alias, True) for alias in node.names]
        return _filter_exempt_aliases(raw_names, node.lineno)
    if isinstance(node, ast.ImportFrom):
        raw_names = [_alias_root_name(alias, False) for alias in node.names]
        return _filter_exempt_aliases(raw_names, node.lineno)
    return []


def _collect_top_level_imports(tree: ast.Module) -> list[tuple[str, int]]:
    imported: list[tuple[str, int]] = []
    for node in tree.body:
        imported.extend(_extract_imported_aliases(node))
    return imported


def _is_candidate_private_fn(node: ast.stmt) -> bool:
    if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
        return False
    if not node.name.startswith("_") or node.name.startswith("__"):
        return False
    return not bool(node.decorator_list) and not node.name.startswith("visit_")


def _collect_unused_private_functions(tree: ast.Module, all_repo_tokens: set[str]) -> list[tuple[str, int]]:
    unused_funcs: list[tuple[str, int]] = []
    for node in tree.body:
        if _is_candidate_private_fn(node) and node.name not in all_repo_tokens:
            unused_funcs.append((node.name, node.lineno))
    return unused_funcs


def _collect_folder_dead_code_targets(root_dir: Path, folder_name: str) -> list[Path]:
    folder_path = root_dir / folder_name
    if not folder_path.exists():
        return []
    return [
        mod_file
        for mod_file in sorted(folder_path.rglob("*.py"))
        if mod_file.name != "__init__.py"
        and _EXCLUDED_DEAD_CODE_PARTS.isdisjoint(mod_file.relative_to(root_dir).parts)
    ]


def _discover_python_files(root_dir: Path, source_dirs: list[str]) -> list[Path]:
    discovered_modules: list[Path] = []
    for source_folder in source_dirs:
        discovered_modules.extend(_collect_folder_dead_code_targets(root_dir, source_folder))
    return discovered_modules


def _audit_single_module(
    rel_path: str,
    tree: ast.Module,
    repo_loaded_names: set[str],
) -> list[str]:
    errors: list[str] = []
    local_refs = _collect_referenced_names(tree)
    for imp_name, lineno in _collect_top_level_imports(tree):
        if imp_name not in local_refs:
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
    errors: list[str] = []

    for py_file in _discover_python_files(root_dir, source_dirs):
        rel_path = py_file.relative_to(root_dir).as_posix()
        try:
            tree = ast.parse(py_file.read_text(encoding="utf-8-sig"), filename=str(py_file))
            parsed_trees[py_file] = tree
            repo_loaded_names.update(_collect_referenced_names(tree))
        except (SyntaxError, UnicodeDecodeError) as exc:
            errors.append(
                f"[SYNTAX-ERROR] {rel_path}:{getattr(exc, 'lineno', 1) or 1} -> Falha ao analisar módulo Python (esperado=sintaxe/UTF-8 válidos, recebido={type(exc).__name__})."
            )

    for py_file, tree in sorted(parsed_trees.items()):
        rel_path = py_file.relative_to(root_dir).as_posix()
        errors.extend(_audit_single_module(rel_path, tree, repo_loaded_names))
    return len(errors) == 0, errors


def main() -> int:
    dead_code_root = Path.cwd()
    is_clean, dead_code_errors = check_python_dead_code(dead_code_root)
    if not is_clean:
        for dead_err in dead_code_errors:
            sys.stderr.write(f"{dead_err}\n")
        return 1
    sys.stdout.write("OK - Zero imports não utilizados ou funções privadas órfãs.\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())

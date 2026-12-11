import ast
import json
import sys
from dataclasses import dataclass
from pathlib import Path

_IGNORED_BOUNDARY_DIRS = {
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
_DEFAULT_BOUNDARIES_CONFIG = {
    "sourceDirs": ["app"],
    "pureContractPrefixes": ["app.schemas", "app.config", "app.prompts"],
    "forbiddenUpperPrefixes": ["app.main", "app.services"],
}


@dataclass
class _CycleWalkState:
    graph: dict[str, set[str]]
    visited: set[str]
    active_stack: list[str]
    errors: list[str]


def _load_config(root_dir: Path) -> dict:
    boundary_cfg_file = root_dir / "harness.config.json"
    if not boundary_cfg_file.exists():
        return dict(_DEFAULT_BOUNDARIES_CONFIG)
    try:
        parsed_json = json.loads(boundary_cfg_file.read_text(encoding="utf-8-sig"))
        return parsed_json.get("architectureBoundaries", dict(_DEFAULT_BOUNDARIES_CONFIG))
    except (OSError, json.JSONDecodeError) as exc:
        err_record = {
            "event": "architecture_boundaries_config_fallback",
            "configFile": str(boundary_cfg_file),
            "reason": f"{type(exc).__name__}: {exc}",
        }
        sys.stderr.write(f"{json.dumps(err_record, ensure_ascii=False)}\n")
        return dict(_DEFAULT_BOUNDARIES_CONFIG)


def _file_to_module_name(py_file: Path, root_dir: Path) -> str:
    rel_parts = list(py_file.relative_to(root_dir).with_suffix("").parts)
    if rel_parts and rel_parts[-1] == "__init__":
        rel_parts.pop()
    return ".".join(rel_parts)


def _extract_node_imports(node: ast.AST, known_modules: set[str]) -> set[str]:
    if isinstance(node, ast.Import):
        return {alias.name for alias in node.names} & known_modules
    if isinstance(node, ast.ImportFrom) and node.module:
        candidates = {node.module} | {f"{node.module}.{alias.name}" for alias in node.names}
        return candidates & known_modules
    return set()


def _extract_internal_imports(py_file: Path, known_modules: set[str]) -> set[str]:
    source_text = py_file.read_text(encoding="utf-8-sig")
    tree = ast.parse(source_text, filename=str(py_file))
    imported: set[str] = set()
    for node in ast.walk(tree):
        imported.update(_extract_node_imports(node, known_modules))
    return imported


def _find_forbidden_deps_for_module(deps: set[str], forbidden_prefixes: tuple[str, ...]) -> list[str]:
    found: list[str] = []
    for dep in sorted(deps):
        if dep.startswith(forbidden_prefixes):
            found.append(dep)
    return found


def _detect_layer_violations(
    graph: dict[str, set[str]],
    pure_prefixes: tuple[str, ...],
    forbidden_prefixes: tuple[str, ...],
) -> list[str]:
    errors: list[str] = []
    for mod in sorted(graph):
        if not mod.startswith(pure_prefixes):
            continue
        for dep in _find_forbidden_deps_for_module(graph[mod], forbidden_prefixes):
            errors.append(
                f"[BOUNDARY VIOLATION] Camada pura '{mod}' não pode importar camada superior (esperado=apenas contratos, recebido='{dep}')."
            )
    return errors


def _record_cycle_error(neighbor: str, state: _CycleWalkState) -> None:
    idx = state.active_stack.index(neighbor)
    cycle_chain = " -> ".join(state.active_stack[idx:] + [neighbor])
    state.errors.append(
        f"[CIRCULAR DEPENDENCY] Ciclo de importação detectado (esperado=DAG acíclico, recebido='{cycle_chain}')."
    )


def _visit_graph_node(node: str, state: _CycleWalkState) -> None:
    state.visited.add(node)
    state.active_stack.append(node)
    for neighbor in sorted(state.graph.get(node, set())):
        if neighbor in state.active_stack:
            _record_cycle_error(neighbor, state)
        elif neighbor not in state.visited:
            _visit_graph_node(neighbor, state)
    state.active_stack.pop()


def _detect_import_cycles(graph: dict[str, set[str]]) -> list[str]:
    state = _CycleWalkState(graph=graph, visited=set(), active_stack=[], errors=[])
    for module_name in sorted(graph):
        if module_name not in state.visited:
            _visit_graph_node(module_name, state)
    return state.errors


def _scan_boundary_layer_dir(project_root: Path, layer_dir: str) -> list[Path]:
    layer_root = project_root / layer_dir
    if not layer_root.exists():
        return []
    return [
        py_entry
        for py_entry in sorted(layer_root.rglob("*.py"))
        if py_entry.name != "__init__.py"
        and _IGNORED_BOUNDARY_DIRS.isdisjoint(py_entry.relative_to(project_root).parts)
    ]


def _collect_boundary_modules(project_root: Path, layer_dirs: list[str]) -> dict[str, Path]:
    module_registry: dict[str, Path] = {}
    for layer_dir in layer_dirs:
        for py_entry in _scan_boundary_layer_dir(project_root, layer_dir):
            module_registry[_file_to_module_name(py_entry, project_root)] = py_entry
    return module_registry


def _build_dependency_graph(
    project_root: Path,
    module_map: dict[str, Path],
) -> tuple[dict[str, set[str]], list[str]]:
    known_modules = set(module_map.keys())
    graph: dict[str, set[str]] = {}
    syntax_issues: list[str] = []
    for mod_name, mod_path in sorted(module_map.items()):
        rel_mod = mod_path.relative_to(project_root).as_posix()
        try:
            graph[mod_name] = _extract_internal_imports(mod_path, known_modules) - {mod_name}
        except (SyntaxError, UnicodeDecodeError) as exc:
            line_num = getattr(exc, "lineno", 1) or 1
            syntax_issues.append(
                f"[SYNTAX-ERROR] {rel_mod}:{line_num} -> Falha ao analisar módulo Python (esperado=sintaxe/UTF-8 válidos, recebido={type(exc).__name__})."
            )
    return graph, syntax_issues


def check_architecture_boundaries(root_dir: Path) -> tuple[bool, list[str]]:
    cfg = _load_config(root_dir)
    source_dirs = cfg.get("sourceDirs", ["app"])
    pure_prefixes = tuple(cfg.get("pureContractPrefixes", ["app.schemas", "app.config", "app.prompts"]))
    forbidden_prefixes = tuple(cfg.get("forbiddenUpperPrefixes", ["app.main", "app.services"]))

    module_map = _collect_boundary_modules(root_dir, source_dirs)
    graph, syntax_errors = _build_dependency_graph(root_dir, module_map)
    errors = (
        syntax_errors
        + _detect_layer_violations(graph, pure_prefixes, forbidden_prefixes)
        + _detect_import_cycles(graph)
    )
    return len(errors) == 0, errors


def main() -> int:
    boundary_root = Path.cwd()
    boundaries_valid, boundary_violations = check_architecture_boundaries(boundary_root)
    if not boundaries_valid:
        for violation_msg in boundary_violations:
            sys.stderr.write(f"{violation_msg}\n")
        return 1
    sys.stdout.write("OK - Fronteiras arquiteturais e DAG acíclico validados.\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())

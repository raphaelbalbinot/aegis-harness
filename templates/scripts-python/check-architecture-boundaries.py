import ast
import json
import sys
from pathlib import Path

def _load_config(root_dir: Path) -> dict:
    cfg = root_dir / "harness.config.json"
    if not cfg.exists():
        return {
            "sourceDirs": ["app"],
            "pureContractPrefixes": ["app.schemas", "app.config", "app.prompts"],
            "forbiddenUpperPrefixes": ["app.main", "app.services"]
        }
    try:
        config_payload = json.loads(cfg.read_text(encoding="utf-8"))
        return config_payload.get("architectureBoundaries", {
            "sourceDirs": ["app"],
            "pureContractPrefixes": ["app.schemas", "app.config", "app.prompts"],
            "forbiddenUpperPrefixes": ["app.main", "app.services"]
        })
    except Exception:
        return {
            "sourceDirs": ["app"],
            "pureContractPrefixes": ["app.schemas", "app.config", "app.prompts"],
            "forbiddenUpperPrefixes": ["app.main", "app.services"]
        }


def _file_to_module_name(py_file: Path, root_dir: Path) -> str:
    rel_parts = list(py_file.relative_to(root_dir).with_suffix("").parts)
    if rel_parts and rel_parts[-1] == "__init__":
        rel_parts.pop()
    return ".".join(rel_parts)


def _extract_node_imports(node: ast.AST, known_modules: set[str]) -> set[str]:
    if isinstance(node, ast.Import):
        return {alias.name for alias in node.names if alias.name in known_modules}
    if isinstance(node, ast.ImportFrom) and node.module:
        candidates = {node.module} | {f"{node.module}.{alias.name}" for alias in node.names}
        return candidates & known_modules
    return set()


def _extract_internal_imports(py_file: Path, known_modules: set[str]) -> set[str]:
    tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
    imported: set[str] = set()
    for node in ast.walk(tree):
        imported.update(_extract_node_imports(node, known_modules))
    return imported


def _detect_layer_violations(graph: dict[str, set[str]], pure_prefixes: tuple[str, ...], forbidden_prefixes: tuple[str, ...]) -> list[str]:
    errors: list[str] = []
    pure_mods = [m for m in sorted(graph) if m.startswith(pure_prefixes)]
    for mod in pure_mods:
        forbidden_deps = [d for d in sorted(graph[mod]) if d.startswith(forbidden_prefixes)]
        for dep in forbidden_deps:
            errors.append(
                f"[BOUNDARY VIOLATION] Camada pura '{mod}' não pode importar camada superior (esperado=apenas contratos, recebido='{dep}')."
            )
    return errors


def _visit_graph_node(
    node: str,
    graph: dict[str, set[str]],
    visited: set[str],
    active_stack: list[str],
    errors: list[str],
) -> None:
    visited.add(node)
    active_stack.append(node)
    for neighbor in sorted(graph.get(node, set())):
        if neighbor in active_stack:
            idx = active_stack.index(neighbor)
            cycle_chain = " -> ".join(active_stack[idx:] + [neighbor])
            errors.append(
                f"[CIRCULAR DEPENDENCY] Ciclo de importação detectado (esperado=DAG acíclico, recebido='{cycle_chain}')."
            )
        elif neighbor not in visited:
            _visit_graph_node(neighbor, graph, visited, active_stack, errors)
    active_stack.pop()


def _detect_import_cycles(graph: dict[str, set[str]]) -> list[str]:
    visited: set[str] = set()
    active_stack: list[str] = []
    errors: list[str] = []
    for module_name in sorted(graph):
        if module_name not in visited:
            _visit_graph_node(module_name, graph, visited, active_stack, errors)
    return errors


def check_architecture_boundaries(root_dir: Path) -> tuple[bool, list[str]]:
    cfg = _load_config(root_dir)
    source_dirs = cfg.get("sourceDirs", ["app"])
    pure_prefixes = tuple(cfg.get("pureContractPrefixes", ["app.schemas", "app.config", "app.prompts"]))
    forbidden_prefixes = tuple(cfg.get("forbiddenUpperPrefixes", ["app.main", "app.services"]))

    py_files = []
    for d in source_dirs:
        d_path = root_dir / d
        if d_path.exists():
            py_files.extend(p for p in d_path.rglob("*.py") if p.name != "__init__.py" and ".agents" not in p.parts and ".agent" not in p.parts)
    
    module_map = {_file_to_module_name(f, root_dir): f for f in py_files}
    known_modules = set(module_map.keys())

    graph: dict[str, set[str]] = {}
    for mod_name, file_path in module_map.items():
        graph[mod_name] = _extract_internal_imports(file_path, known_modules) - {mod_name}

    errors = _detect_layer_violations(graph, pure_prefixes, forbidden_prefixes) + _detect_import_cycles(graph)
    return len(errors) == 0, errors


def main() -> int:
    root = Path.cwd()
    ok, errors = check_architecture_boundaries(root)
    if not ok:
        for err in errors:
            sys.stderr.write(f"{err}\n")
        return 1
    sys.stdout.write("OK - Fronteiras arquiteturais e DAG acíclico validados.\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
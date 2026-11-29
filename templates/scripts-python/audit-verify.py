#!/usr/bin/env python3
"""templates/scripts-python/audit-verify.py — Motor Políglota Sem Shell (100% Python Stdlib)."""

import argparse
import hashlib
import json
import os
import re
import runpy
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

GATE_TIMEOUT_SECONDS = 600
SURFACE_HASH_LEN = 16
MIN_VACCINE_BYTES = 10
SURFACE_IGNORED_DIRS = {
    "node_modules", ".git", "dist", "build", ".next", "coverage", "scratch",
    "workspace", ".agents", ".agent", ".claude", ".gemini", "__pycache__", ".venv", "vendor",
}
CORE_TM_IDS = {"TM-CORE-01", "TM-CORE-02", "TM-CORE-03", "TM-CORE-04", "TM-CORE-05"}
SURFACE_HASH_RE = re.compile(r"<!--\s*aegis-surface-hash:\s*([a-z0-9_-]+)\s*-->", re.IGNORECASE)
ALLOWED_VACCINE_PREFIX_RE = re.compile(r"^(?:rules|tests|scripts)/")
VACCINE_ASSERT_RE = re.compile(r"\b(?:assert|expect|rule:|pattern:)", re.IGNORECASE)
ALLOWED_BINS = {
    "node", "npm", "npx", "pnpm", "yarn", "python", "python3", "pytest",
    ".venv/Scripts/python.exe", ".venv/bin/python", ".venv/Scripts/pytest.exe", ".venv/bin/pytest",
    "uv", "ruff", "mypy", "php", "composer", "phpunit", "pest", "phpstan",
    "vendor/bin/phpunit", "vendor/bin/pest", "vendor/bin/phpstan", "go",
    "cargo", "mvn", "gradle", "dotnet", "flutter", "dart", "swift",
}
SHELL_METACHARS = re.compile(r"[&|;<>`$'\"\r\n]")
EVAL_FLAGS = {"-e", "--eval", "-c", "-r"}
INTERPRETERS = {"node", "python", "python3", "php"}


def _load_hook_guard_ns() -> dict[str, Any]:
    return runpy.run_path(str(Path(__file__).with_name("aegis-hook-guard.py")))


def _parse_and_validate_gate(command: str | list[str]) -> list[str]:
    if isinstance(command, str):
        if SHELL_METACHARS.search(command):
            raise ValueError(f"Metacaracteres/aspas proibidos em gate: recebido '{command}', esperado tokens limpos.")
        tokens = [tok for tok in command.split() if tok]
    else:
        tokens = [str(tok) for tok in command if str(tok)]
    if not tokens:
        raise ValueError("Gate inválido: recebido comando vazio, esperado ao menos 1 executável.")
    base_cmd = tokens[0].replace("\\", "/")
    if not any(base_cmd == allowed or base_cmd.endswith(f"/{allowed}") for allowed in ALLOWED_BINS):
        raise ValueError(f"Executável fora da allowlist: recebido '{base_cmd}', esperado item de ALLOWED_BINS.")
    for tok in tokens:
        if SHELL_METACHARS.search(tok):
            raise ValueError(f"Token inseguro bloqueado: recebido '{tok}', esperado sem metacaracteres.")
        if tok in EVAL_FLAGS and base_cmd in INTERPRETERS:
            raise ValueError(f"Eval inline bloqueado: recebido flag '{tok}' em '{base_cmd}', esperado arquivo de script.")
    return tokens


def _run_single_gate(command: str | list[str], repo_root: Path) -> None:
    tokens = _parse_and_validate_gate(command)
    resolved_bin = shutil.which(tokens[0], path=os.environ.get("PATH")) if "os" in globals() else shutil.which(tokens[0])
    executable = resolved_bin or str(repo_root / tokens[0]) if (repo_root / tokens[0]).exists() else (resolved_bin or tokens[0])
    try:
        subprocess.run([executable, *tokens[1:]], cwd=repo_root, shell=False, timeout=GATE_TIMEOUT_SECONDS, check=True)
    except subprocess.CalledProcessError as err:
        raise RuntimeError(f"Gate falhou: comando={tokens}, recebido exit={err.returncode}, esperado 0.") from err


def _read_gates_from_config(config_path: Path) -> list[dict[str, Any]]:
    if not config_path.is_file():
        raise FileNotFoundError(f"Configuração ausente: recebido {config_path}, esperado harness.config.json.")
    parsed = json.loads(config_path.read_text(encoding="utf-8"))
    gates = parsed.get("gates") or (parsed.get("auditVerify") or {}).get("gates") or []
    if not isinstance(gates, list) or len(gates) == 0:
        raise ValueError(f"Lista de gates vazia em {config_path}: recebido {len(gates) if isinstance(gates, list) else type(gates).__name__}, esperado >= 1 gate.")
    return gates


def _collect_security_surface_files(repo_root: Path) -> list[str]:
    is_surface = runpy.run_path(str(Path(__file__).with_name("blast-radius.py")))["_is_security_surface"]
    found: list[str] = []
    for root, dirs, files in os.walk(repo_root):
        dirs[:] = [d for d in dirs if d not in SURFACE_IGNORED_DIRS and not (Path(root) / d).is_symlink()]
        candidates = [Path(root) / f for f in files if not (Path(root) / f).is_symlink()]
        found.extend(p.relative_to(repo_root).as_posix() for p in candidates if is_surface(p.relative_to(repo_root).as_posix(), repo_root))
    return sorted(found)


def _collect_vaccine_errors(repo_root: Path, tm_content: str) -> list[str]:
    errors: list[str] = []
    for line in tm_content.splitlines():
        if not line.strip().startswith("| TM-"):
            continue
        cols = [c.strip() for c in line.split("|") if c.strip()]
        err = _validate_vaccine_artifact(repo_root, cols[0] if cols else "", cols[4] if len(cols) > 4 else "")
        if err:
            errors.append(err)
    return errors


def _validate_vaccine_artifact(repo_root: Path, tm_id: str, raw_cell: str) -> str | None:
    token = raw_cell.replace("`", "").strip()
    if not token:
        return f"{tm_id}: coluna Vacina Automática vazia."
    if token.startswith("builtin:"):
        return None if tm_id in CORE_TM_IDS else f"{tm_id}: builtin:* permitido apenas para TM-CORE-01..05."
    rel_norm = token.replace("\\", "/")
    if ".." in rel_norm or Path(rel_norm).is_absolute() or not ALLOWED_VACCINE_PREFIX_RE.match(rel_norm):
        return f"{tm_id}: caminho de vacina inválido '{token}'."
    abs_target = (repo_root / rel_norm).resolve()
    abs_root = repo_root.resolve()
    if not str(abs_target).startswith(f"{abs_root}{os.sep}") or not abs_target.is_file():
        return f"{tm_id}: arquivo de vacina ausente '{rel_norm}'."
    stripped = re.sub(r"^\s*(?:#|//).*$", "", abs_target.read_text(encoding="utf-8"), flags=re.MULTILINE).strip()
    if len(stripped) < MIN_VACCINE_BYTES or not VACCINE_ASSERT_RE.search(stripped):
        return f"{tm_id}: vacina '{rel_norm}' vazia ou sem regra/asserção."
    return None


def verify_threat_surface_and_vaccines(repo_root: Path, sync: bool = False) -> dict[str, Any]:
    tm_path = repo_root / "workspace" / "kb" / "THREAT_MODEL.md"
    if not tm_path.is_file():
        return {"ok": True, "skipped": True, "surfaceFiles": [], "errors": []}
    tm_content = tm_path.read_text(encoding="utf-8")
    surface_files = _collect_security_surface_files(repo_root)
    payload = "\n".join(surface_files) if surface_files else "empty-surface"
    expected_hash = hashlib.sha256(payload.encode("utf-8")).hexdigest()[:SURFACE_HASH_LEN]
    vaccine_errors = _collect_vaccine_errors(repo_root, tm_content)
    if vaccine_errors:
        return {"ok": False, "synced": False, "surfaceFiles": surface_files, "expectedHash": expected_hash, "errors": vaccine_errors}
    match = SURFACE_HASH_RE.search(tm_content)
    recorded = match.group(1).lower() if match else ""
    if sync:
        updated = SURFACE_HASH_RE.sub(f"<!-- aegis-surface-hash: {expected_hash} -->", tm_content, count=1) if match else f"<!-- aegis-surface-hash: {expected_hash} -->\n{tm_content}"
        tm_path.write_text(updated, encoding="utf-8")
        return {"ok": True, "synced": True, "surfaceFiles": surface_files, "expectedHash": expected_hash, "errors": []}
    if not (recorded == "bootstrap" and not surface_files) and recorded != expected_hash:
        return {"ok": False, "synced": False, "surfaceFiles": surface_files, "expectedHash": expected_hash, "errors": [f"Alarme de Porta Nova: hash '{recorded}' != '{expected_hash}'."]}
    return {"ok": True, "synced": False, "surfaceFiles": surface_files, "expectedHash": expected_hash, "errors": []}


AUTOSYNC_SUBDIRS = ("backend", "frontend", "api", "web", "server", "client", "app", "mobile")
FLUTTER_MANIFEST_RE = re.compile(r"^\s*flutter\s*:", re.MULTILINE)
SIMPLE_MANIFEST_GATES = (
    ("Package.swift", "Swift Test", "swift test"),
    ("go.mod", "Go Test", "go test ./..."),
    ("Cargo.toml", "Cargo Test", "cargo test"),
    ("pom.xml", "Java Test", "mvn test"),
)


def _detect_js_py_gates(dir_path: Path, rel_prefix: str, suffix: str) -> list[dict[str, str]]:
    gates: list[dict[str, str]] = []
    pkg_path = dir_path / "package.json"
    if pkg_path.is_file():
        pkg = json.loads(pkg_path.read_text(encoding="utf-8"))
        if (pkg.get("scripts") or {}).get("test"):
            cmd = f"npm --prefix {rel_prefix} test" if rel_prefix else "npm test"
            gates.append({"name": f"Automated Test Suite{suffix}", "command": cmd})
    if (dir_path / "pyproject.toml").is_file() or (dir_path / "requirements.txt").is_file():
        gates.append({"name": f"Pytest Suite{suffix}", "command": f"pytest {rel_prefix}" if rel_prefix else "pytest"})
    return gates


def _detect_dart_jvm_gates(dir_path: Path, suffix: str) -> list[dict[str, str]]:
    gates: list[dict[str, str]] = []
    pubspec = dir_path / "pubspec.yaml"
    if pubspec.is_file():
        clean = re.sub(r"#.*$", "", pubspec.read_text(encoding="utf-8", errors="ignore"), flags=re.MULTILINE)
        is_flutter = bool(FLUTTER_MANIFEST_RE.search(clean))
        gates.append({"name": f"{'Flutter' if is_flutter else 'Dart'} Test{suffix}", "command": "flutter test" if is_flutter else "dart test"})
    has_gradle = (dir_path / "build.gradle.kts").is_file() or (dir_path / "build.gradle").is_file()
    if not (dir_path / "pom.xml").is_file() and has_gradle:
        gates.append({"name": f"Gradle Test{suffix}", "command": "gradle test"})
    return gates


def _detect_manifest_gates(dir_path: Path, rel_prefix: str = "") -> list[dict[str, str]]:
    suffix = f" ({rel_prefix})" if rel_prefix else ""
    gates = [*_detect_js_py_gates(dir_path, rel_prefix, suffix), *_detect_dart_jvm_gates(dir_path, suffix)]
    for marker, label, cmd in SIMPLE_MANIFEST_GATES:
        if (dir_path / marker).is_file():
            gates.append({"name": f"{label}{suffix}", "command": cmd})
    if dir_path.is_dir() and any(f.suffix in (".csproj", ".sln") for f in dir_path.iterdir() if f.is_file()):
        gates.append({"name": f"Dotnet Test{suffix}", "command": "dotnet test"})
    return gates


def sync_detected_stacks_to_config(repo_root: Path, config_path: Path) -> list[dict[str, str]]:
    if not config_path.is_file():
        return []
    config = json.loads(config_path.read_text(encoding="utf-8"))
    if config.get("autoSyncStacks") is False:
        return []
    existing = config.get("gates") if isinstance(config.get("gates"), list) else []
    existing_cmds = [str(g.get("command", "")).strip() for g in existing if isinstance(g, dict)]
    tool_equiv = {
        "pytest": r"\bpytest\b", "npm test": r"\b(?:npm|pnpm|yarn)\b.*\btest\b|\bvitest\b|\bjest\b",
        "gradle test": r"\bgradlew?\b.*\btest\b", "mvn test": r"\bmvnw?\b.*\btest\b", "dotnet test": r"\bdotnet\s+test\b",
        "flutter test": r"\bflutter\s+test\b", "dart test": r"\bdart\s+test\b", "swift test": r"\bswift\s+test\b",
        "go test ./...": r"\bgo\s+test\b", "cargo test": r"\bcargo\s+test\b",
    }

    def _has_equiv(cmd: str) -> bool:
        pat = tool_equiv.get(cmd)
        return any(e == cmd or (pat is not None and bool(re.search(pat, e))) for e in existing_cmds)

    discovered = _detect_manifest_gates(repo_root, "")
    for sub in AUTOSYNC_SUBDIRS:
        sub_path = repo_root / sub
        if sub_path.is_dir():
            discovered.extend(_detect_manifest_gates(sub_path, sub))
    added = [g for g in discovered if not _has_equiv(g["command"].strip())]
    if added:
        config["gates"] = [*existing, *added]
        config_path.write_text(json.dumps(config, indent=2) + "\n", encoding="utf-8")
    return added


def run_audit_verify(repo_root: Path) -> int:
    guard_ns = _load_hook_guard_ns()
    config_path = repo_root / "harness.config.json"
    added = sync_detected_stacks_to_config(repo_root, config_path)
    if added:
        sys.stdout.write(json.dumps({"event": "stack_autosync_added", "added": [g["command"] for g in added]}) + "\n")
    gates = _read_gates_from_config(config_path)
    for gate in gates:
        raw_cmd = gate.get("command") if isinstance(gate, dict) else None
        if not raw_cmd:
            raise ValueError(f"Gate sem campo command: recebido {gate}, esperado string ou list[str].")
        _run_single_gate(raw_cmd, repo_root)

    budget = guard_ns["check_rule_files_budget"](repo_root)
    if not budget["ok"]:
        sys.stderr.write(json.dumps({"event": "rules_budget_failed", **budget}) + "\n")
        return 1
    threat = verify_threat_surface_and_vaccines(repo_root)
    if not threat["ok"]:
        sys.stderr.write(json.dumps({"event": "threat_surface_failed", **threat}) + "\n")
        return 1
    skills_budget = guard_ns["check_skills_frontmatter_budget"](repo_root)
    if skills_budget.get("warn"):
        sys.stderr.write(json.dumps({"event": "skills_budget_warn", **skills_budget}) + "\n")
    guard_ns["record_gate_stamp"](repo_root, "auditVerifyPassedAt")
    sys.stdout.write(json.dumps({"event": "audit_verify_ok", "gatesCount": len(gates)}) + "\n")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Executa gates determinísticos sem shell (Python Stdlib).")
    parser.add_argument("--root", help="Diretório raiz do repositório.")
    parser.add_argument("--sync-threat", action="store_true", help="Sincroniza aegis-surface-hash após validar vacinas.")
    parser.add_argument("--check-threat", action="store_true", help="Valida apenas Alarme de Porta Nova e Vacinas.")
    args = parser.parse_args()
    repo_root = Path(args.root).resolve() if args.root else Path.cwd()
    try:
        if args.sync_threat or args.check_threat:
            res = verify_threat_surface_and_vaccines(repo_root, sync=args.sync_threat)
            stream = sys.stdout if res["ok"] else sys.stderr
            stream.write(json.dumps({"event": "threat_surface_ok" if res["ok"] else "threat_surface_failed", **res}) + "\n")
            return 0 if res["ok"] else 1
        return run_audit_verify(repo_root)
    except Exception as err:
        sys.stderr.write(json.dumps({"event": "audit_verify_failed", "error": str(err)}) + "\n")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())

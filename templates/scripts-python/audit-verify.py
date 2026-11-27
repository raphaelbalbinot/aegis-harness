#!/usr/bin/env python3
"""templates/scripts-python/audit-verify.py — Motor Políglota Sem Shell (100% Python Stdlib)."""

import argparse
import json
import os
import re
import runpy
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

GATE_TIMEOUT_SECONDS = 120
ALLOWED_BINS = {
    "node", "npm", "npx", "pnpm", "yarn", "python", "python3", "pytest",
    "uv", "ruff", "mypy", "php", "composer", "phpunit", "pest", "phpstan",
    "vendor/bin/phpunit", "vendor/bin/pest", "vendor/bin/phpstan", "go",
    "cargo", "mvn", "gradle", "dotnet",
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


def run_audit_verify(repo_root: Path) -> int:
    guard_ns = _load_hook_guard_ns()
    gates = _read_gates_from_config(repo_root / "harness.config.json")
    for gate in gates:
        raw_cmd = gate.get("command") if isinstance(gate, dict) else None
        if not raw_cmd:
            raise ValueError(f"Gate sem campo command: recebido {gate}, esperado string ou list[str].")
        _run_single_gate(raw_cmd, repo_root)

    budget = guard_ns["check_rule_files_budget"](repo_root)
    if not budget["ok"]:
        sys.stderr.write(json.dumps({"event": "rules_budget_failed", **budget}) + "\n")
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
    args = parser.parse_args()
    repo_root = Path(args.root).resolve() if args.root else Path.cwd()
    try:
        return run_audit_verify(repo_root)
    except Exception as err:
        sys.stderr.write(json.dumps({"event": "audit_verify_failed", "error": str(err)}) + "\n")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())

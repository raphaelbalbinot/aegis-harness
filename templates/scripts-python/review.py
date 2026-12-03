#!/usr/bin/env python3
"""templates/scripts-python/review.py — Motor Multi-OS 100% Python Stdlib do 2º Portão EGM Goldfish."""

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

GH_CLI_TIMEOUT_SECONDS = 10
THREAT_MODEL_PREVIEW_CHARS = 600
NON_INTERACTIVE_ENV = {**os.environ, "GH_PROMPT_DISABLED": "1", "GIT_TERMINAL_PROMPT": "0"}
BDD_KEYWORDS_PATTERN = r"^\s*(?:#{1,6}\s+|\d+\.\s+|[-*]\s+)?(?:\*\*|__)?" + r"(?:Cen[aá]rio|Dado|Quando|Ent[aã]o|E\s)\b"
BDD_LINE_RE = re.compile(BDD_KEYWORDS_PATTERN, re.IGNORECASE)
DEFAULT_DIFF_EXCLUDES = [
    ":/",
    ":(exclude):/package-lock.json",
    ":(exclude):/*/package-lock.json",
    ":(exclude):/skills-lock.json",
    ":(exclude):/docs/architecture/*",
    ":(exclude):/node_modules/*",
    ":(exclude):/workspace/*",
    ":(exclude):/scratch/*",
]


def extract_bdd_clauses(raw_text: str, empty_message: str) -> str:
    matched = [line for line in str(raw_text or "").splitlines() if BDD_LINE_RE.search(line)]
    return "\n".join(matched) if matched else empty_message


def _fetch_gh_issue_text(issue_id: str, root_dir: Path) -> str:
    try:
        proc = subprocess.run(
            ["gh", "issue", "view", issue_id],
            cwd=root_dir,
            capture_output=True,
            text=True,
            env=NON_INTERACTIVE_ENV,
            timeout=GH_CLI_TIMEOUT_SECONDS,
            shell=False,
            check=True,
        )
        return proc.stdout
    except Exception as err:
        sys.stderr.write(json.dumps({"event": "gh_issue_warn", "issue": issue_id, "error": str(err)}) + "\n")
        return ""


def _read_requirements(opts: dict[str, Any], root_dir: Path) -> dict[str, str]:
    issue_id = str(opts.get("issue_id") or "")
    plan_path = str(opts.get("plan_path") or "")
    context_text = str(opts.get("context_text") or "").strip()
    if issue_id:
        issue_body = _fetch_gh_issue_text(issue_id, root_dir)
        return {
            "header": f"- Requisitos Exclusivos da Issue #{issue_id}:",
            "body": issue_body,
            "bdd": extract_bdd_clauses(issue_body, "Nenhuma cláusula BDD detectada automaticamente na Issue."),
        }
    if plan_path:
        full_plan = (root_dir / plan_path).resolve()
        plan_body = full_plan.read_text(encoding="utf-8") if full_plan.is_file() else ""
        return {
            "header": "- Requisitos Extraídos do Plano de Implementação:",
            "body": plan_body,
            "bdd": extract_bdd_clauses(plan_body, "Nenhuma cláusula BDD detectada no plano."),
        }
    fallback_body = context_text or "Alteração pontual executada sem GitHub Issue e sem implementation_plan.md."
    return {
        "header": "- Contexto da Alteração Pontual (Sem Issue/Plano):",
        "body": fallback_body,
        "bdd": "Alteração pontual (sem Issue/Plano formal): validar comportamento, testes e regressões sobre o diff.",
    }


def _fetch_open_issues(root_dir: Path) -> str:
    try:
        out = subprocess.run(
            ["gh", "issue", "list", "--state", "open", "--limit", "30"],
            cwd=root_dir,
            capture_output=True,
            text=True,
            env=NON_INTERACTIVE_ENV,
            timeout=GH_CLI_TIMEOUT_SECONDS,
            shell=False,
            check=True,
        ).stdout.strip()
        return out or "Nenhuma outra issue aberta listada."
    except Exception:
        return "Nenhuma outra issue aberta listada."


def _collect_git_diff(root_dir: Path, file_list: list[str]) -> tuple[str, str]:
    intent_targets = file_list or [":/", ":(exclude):/node_modules/*", ":(exclude):/workspace/*", ":(exclude):/scratch/*"]
    subprocess.run(["git", "add", "-N", "--", *intent_targets], cwd=root_dir, capture_output=True, shell=False, check=False)
    diff_targets = file_list or DEFAULT_DIFF_EXCLUDES
    status_proc = subprocess.run(["git", "status", "--porcelain", "-uall", "--", *diff_targets], cwd=root_dir, capture_output=True, text=True, shell=False, check=False)
    diff_proc = subprocess.run(["git", "diff", "--function-context", "-U5", "--", *diff_targets], cwd=root_dir, capture_output=True, text=True, shell=False, check=False)
    return status_proc.stdout.strip() or "Sem alterações.", diff_proc.stdout.strip() or "Diff vazio."


def _collect_clean_code_telemetry(root_dir: Path) -> str:
    candidates = [
        root_dir / "scripts" / "scan-clean-code.mjs",
        root_dir / "skills" / "sovereign" / "clean-code-audit" / "scripts" / "scan-clean-code.mjs",
    ]
    scanner = next((p for p in candidates if p.is_file()), None)
    node_bin = shutil.which("node")
    if scanner is None or node_bin is None:
        return "Telemetria Node indisponível (ambiente Python-only)."
    proc = subprocess.run([node_bin, str(scanner), "--changed"], cwd=root_dir, capture_output=True, text=True, shell=False, check=False)
    return proc.stdout.strip() or "Scan limpo."


def _read_threat_model(root_dir: Path) -> str:
    tm_path = root_dir / "workspace" / "kb" / "THREAT_MODEL.md"
    if not tm_path.is_file():
        return "THREAT_MODEL.md não encontrado."
    return tm_path.read_text(encoding="utf-8", errors="ignore")[:THREAT_MODEL_PREVIEW_CHARS]


def _load_verifier_module() -> dict[str, Any]:
    return runpy.run_path(str(Path(__file__).with_name("goldfish_verifier.py")))


def _render_dossier_markdown(sections: dict[str, str]) -> str:
    blocks = [
        f"# Dossiê Cirúrgico — 2º Portão 🐠 Goldfish (EGM Review)\n\n{sections['header']}\n{sections['body']}",
        f"## Checklist BDD Extraído\n{sections['bdd']}",
        f"## Resumo Threat Model\n{sections['threat_model']}",
        f"## Outras Issues Abertas\n{sections['open_issues']}",
        f"## Git Status\n{sections['status']}",
        f"## 🔌 Auditoria Determinística de Costura (Exports Test-Only & UI Smoke)\n{sections.get('wiring_audit', '- Não avaliado.')}",
        f"## Telemetria Clean Code (22 Regras)\n{sections['telemetry']}",
        f"## Git Diff (--function-context)\n````diff\n{sections['diff']}\n````",
        "Avalie nos 4 Eixos EGM (BDD 1:1 + Anti-Stub/Wiring, Zero Spec Drift + 0 ORPHAN_PRODUCTION_EXPORT + UI Smoke real, Segurança/CWE-78/Tipagem, Simulação Mental & CRAP < 10) e emita APROVADO ou REPROVADO.",
    ]
    return "\n\n".join(blocks)


def generate_review_dossier(opts: dict[str, Any]) -> str:
    root_dir = Path(opts.get("root_dir") or Path.cwd()).resolve()
    files_raw = str(opts.get("files") or "")
    file_list = [item.strip() for item in files_raw.split(",") if item.strip()]
    reqs = _read_requirements(opts, root_dir)
    status_text, diff_text = _collect_git_diff(root_dir, file_list)
    wiring_section = _load_verifier_module()["build_wiring_audit_section"](root_dir, status_text, diff_text)
    dossier = _render_dossier_markdown({
        **reqs,
        "threat_model": _read_threat_model(root_dir),
        "open_issues": _fetch_open_issues(root_dir),
        "status": status_text,
        "wiring_audit": wiring_section,
        "telemetry": _collect_clean_code_telemetry(root_dir),
        "diff": diff_text,
    })
    scratch = root_dir / "scratch"
    scratch.mkdir(parents=True, exist_ok=True)
    (scratch / "review_prompt.md").write_text(dossier, encoding="utf-8")
    if opts.get("issue_id"):
        (scratch / f"review_prompt_issue_{opts['issue_id']}.md").write_text(dossier, encoding="utf-8")
    if opts.get("plan_path"):
        (scratch / "review_prompt_plan.md").write_text(dossier, encoding="utf-8")
    if (root_dir / ".git").exists():
        runpy.run_path(str(Path(__file__).with_name("aegis-hook-guard.py")))["record_gate_stamp"](root_dir, "reviewDossierGeneratedAt")
    return dossier


def _parse_cli_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Gera dossiê cirúrgico para o 2º Portão Goldfish (Python Stdlib).")
    parser.add_argument("--issue", "-IssueNumber", default="")
    parser.add_argument("--plan", "-PlanPath", default="")
    parser.add_argument("--context", "-Context", "--summary", default="")
    parser.add_argument("--files", "-Files", default="")
    parser.add_argument("--root", default="")
    parser.add_argument("--verify-goldfish", nargs="?", const="__FLAG__", default="")
    parser.add_argument("--verdict-file", default="")
    parser.add_argument("--brain-dir", default="")
    return parser.parse_args()


def _handle_verify_mode(args: argparse.Namespace, root_dir: Path) -> int:
    sub_id = "" if args.verify_goldfish == "__FLAG__" else args.verify_goldfish
    verifier_fn = _load_verifier_module()["verify_goldfish_verdict"]
    res = verifier_fn({"root_dir": root_dir, "subagent_id": sub_id, "verdict_file": args.verdict_file, "brain_dir": args.brain_dir})
    stream = sys.stdout if res.get("ok") else sys.stderr
    stream.write(json.dumps({"event": "goldfish_verified" if res.get("ok") else "goldfish_verify_failed", **res}) + "\n")
    return 0 if res.get("ok") else 1


def main() -> int:
    args = _parse_cli_args()
    try:
        root_dir = Path(args.root).resolve() if args.root else Path.cwd()
        if args.verify_goldfish:
            return _handle_verify_mode(args, root_dir)
        generate_review_dossier({"issue_id": args.issue, "plan_path": args.plan, "context_text": args.context, "files": args.files, "root_dir": root_dir})
        sys.stdout.write(json.dumps({"event": "review_dossier_generated", "output": "scratch/review_prompt.md"}) + "\n")
        return 0
    except Exception as err:
        sys.stderr.write(json.dumps({"event": "review_dossier_error", "error": str(err)}) + "\n")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())

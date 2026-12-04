#!/usr/bin/env python3
"""templates/scripts-python/aegis-hook-guard.py — Paridade 100% Python Stdlib do Aegis Hook Guard."""

import json
import os
import re
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

BYTES_PER_KB = 1024
RULE_BUDGET_KB = 22
MAX_RULE_FILE_BYTES = RULE_BUDGET_KB * BYTES_PER_KB
SKILLS_WARN_TOKEN_THRESHOLD = 16000
DRAFT_HEADER_LINES = 5
MIN_CONFIDENCE_PCT = 95
MIN_MULTI_SLICE_COUNT = 2
MIN_DAG_SLICES_FOR_BDD_CHECK = 3
BLOB_SHA_HEX_LEN = 40
DELETED_BLOB_SHA = "0" * BLOB_SHA_HEX_LEN

PROTECTED_GUARDRAIL_SUFFIXES = (
    ".git/aegis-gate-stamp.json",
    ".git/hooks/",
    ".agents/hooks.json",
    ".agent/hooks.json",
    ".claude/settings.json",
    ".cursor/hooks.json",
    "harness.config.json",
    "scripts/aegis-hook-guard.",
    "scripts/audit-verify.",
    "scripts/review.",
    "scripts/goldfish-verifier.",
    "scripts/goldfish_verifier.",
)
WRITE_TOOL_NAMES = {"write_file", "edit_file", "multi_edit_file", "Write", "Edit", "MultiEdit"}


def run_git_safe(args: list[str], cwd: Path, input_text: str | None = None) -> str:
    try:
        proc = subprocess.run(
            ["git", *args],
            cwd=cwd,
            input=input_text,
            capture_output=True,
            text=True,
            shell=False,
            check=True,
        )
        return proc.stdout
    except subprocess.CalledProcessError as err:
        raise RuntimeError(f"Falha em git {args[0]} (cwd={cwd}, esperado exit 0, recebido {err.returncode})") from err


def read_json_or_none(file_path: Path) -> dict[str, Any] | None:
    if not file_path.exists():
        return None
    try:
        loaded = json.loads(file_path.read_text(encoding="utf-8"))
        return loaded if isinstance(loaded, dict) else None
    except Exception:
        return None


def resolve_repo_root(start_dir: Path | None = None) -> Path:
    origin = (start_dir or Path.cwd()).resolve()
    if (origin / ".git").exists():
        return origin
    try:
        return Path(run_git_safe(["rev-parse", "--show-toplevel"], origin).strip())
    except Exception:
        return origin


def resolve_git_dir(repo_root: Path) -> Path:
    git_path = repo_root / ".git"
    if not git_path.exists():
        raise RuntimeError(f"Diretório .git ausente: recebido repo_root={repo_root}, esperado repositório Git.")
    if git_path.is_dir():
        return git_path
    pointer_text = git_path.read_text(encoding="utf-8").strip()
    if not pointer_text.startswith("gitdir:"):
        raise RuntimeError(f"Arquivo .git inválido em {git_path}: recebido '{pointer_text[:32]}', esperado 'gitdir:'.")
    resolved = (repo_root / pointer_text[len("gitdir:") :].strip()).resolve()
    norm_target = str(resolved).replace("\\", "/")
    norm_root = str(repo_root.resolve()).replace("\\", "/")
    if not (norm_target.startswith(f"{norm_root}/") or "/.git/worktrees/" in norm_target):
        raise RuntimeError(f"Traversal inseguro em gitdir: recebido {resolved}, esperado contido em {repo_root}.")
    return resolved


def _unquote_porcelain_path(raw: str) -> str:
    return (json.loads(raw) if raw.startswith('"') else raw).replace("\\", "/")


def _record_rename_entry(raw_rel: str, repo_root: Path, blob_map: dict[str, str], existing_paths: list[str]) -> None:
    old_raw, new_raw = raw_rel.split(" -> ", 1)
    blob_map[_unquote_porcelain_path(old_raw)] = DELETED_BLOB_SHA
    new_clean = _unquote_porcelain_path(new_raw)
    if (repo_root / new_clean).exists():
        existing_paths.append(new_clean)


def _parse_porcelain_entries(status_out: str, repo_root: Path) -> tuple[list[str], dict[str, str]]:
    existing_paths: list[str] = []
    blob_map: dict[str, str] = {}
    for line in status_out.splitlines():
        if len(line) < 4:
            continue
        status_xy, raw_rel = line[:2], line[3:]
        if "R" in status_xy and " -> " in raw_rel:
            _record_rename_entry(raw_rel, repo_root, blob_map, existing_paths)
            continue
        clean_rel = _unquote_porcelain_path(raw_rel)
        if "D" in status_xy or not (repo_root / clean_rel).exists():
            blob_map[clean_rel] = DELETED_BLOB_SHA
        else:
            existing_paths.append(clean_rel)
    return existing_paths, blob_map


def compute_workspace_blob_map(repo_root: Path) -> dict[str, str]:
    try:
        status_out = run_git_safe(["status", "--porcelain", "-uall"], repo_root)
    except Exception:
        return {}
    existing_paths, blob_map = _parse_porcelain_entries(status_out, repo_root)
    if not existing_paths:
        return blob_map
    try:
        hash_out = run_git_safe(["hash-object", "--stdin-paths"], repo_root, "\n".join(existing_paths) + "\n")
        for rel_file, sha in zip(existing_paths, hash_out.strip().splitlines()):
            blob_map[rel_file] = sha.strip()
    except Exception:
        pass
    return blob_map


def read_head_sha(repo_root: Path) -> str:
    try:
        return run_git_safe(["rev-parse", "HEAD"], repo_root).strip()
    except Exception:
        return "UNBORN"


def record_gate_stamp(repo_root: Path, stamp_field: str) -> None:
    stamp_path = resolve_git_dir(repo_root) / "aegis-gate-stamp.json"
    head_sha = read_head_sha(repo_root)
    verified_blobs = compute_workspace_blob_map(repo_root)
    previous = read_json_or_none(stamp_path)
    stamp = dict(previous) if previous and previous.get("headSha") == head_sha else {}
    stamp["headSha"] = head_sha
    stamp[stamp_field] = datetime.now(timezone.utc).isoformat()
    if stamp_field != "goldfishApprovedAt":
        stamp["verifiedBlobs"] = verified_blobs
    if stamp_field == "auditVerifyPassedAt":
        stamp["auditVerifyBlobs"] = verified_blobs
    if stamp_field == "reviewDossierGeneratedAt":
        stamp["reviewVerifiedBlobs"] = verified_blobs
        stamp.pop("goldfishApprovedAt", None)
        stamp.pop("goldfishVerifier", None)
    stamp_path.write_text(json.dumps(stamp, indent=2), encoding="utf-8")


def check_rule_files_budget(repo_root: Path, max_bytes: int = MAX_RULE_FILE_BYTES) -> dict[str, Any]:
    candidates = [repo_root / "AGENTS.md", repo_root / "docs" / "rules.md"]
    for rel in (".agents/rules", ".agent/rules"):
        folder = repo_root / rel
        if folder.is_dir():
            candidates.extend(sorted(folder.glob("*.md")))
    violations: list[dict[str, Any]] = []
    total_bytes = 0
    for item in candidates:
        if not item.is_file():
            continue
        size = item.stat().st_size
        total_bytes += size
        if size > max_bytes:
            violations.append({"file": str(item), "size": size})
    if violations:
        return {"ok": False, "bytes": total_bytes, "violations": violations, "error": "Rule files exceed 22 KB budget"}
    return {"ok": True, "bytes": total_bytes, "violations": []}


def _sum_skills_frontmatter_chars(skills_dir: Path) -> int:
    if not skills_dir.is_dir():
        return 0
    chars = 0
    for md_file in skills_dir.glob("*/SKILL.md"):
        match = re.match(r"^---\r?\n([\s\S]*?)\r?\n---", md_file.read_text(encoding="utf-8", errors="ignore"))
        chars += len(match.group(1)) if match else 0
    return chars


def check_skills_frontmatter_budget(repo_root: Path) -> dict[str, Any]:
    total_chars = sum(_sum_skills_frontmatter_chars(repo_root / rel) for rel in (".agents/skills", ".agent/skills"))
    estimated_tokens = round(total_chars / 4)
    return {"ok": True, "warn": estimated_tokens > SKILLS_WARN_TOKEN_THRESHOLD, "estimatedTokens": estimated_tokens}


def _build_deny(reason: str, host: str = "antigravity") -> dict[str, Any]:
    if host == "claude":
        return {"decision": "deny", "reason": reason, "hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "deny", "permissionDecisionReason": reason}}
    if host == "cursor":
        return {"decision": "deny", "reason": reason, "permission": "deny", "user_message": reason, "agent_message": reason}
    return {"decision": "deny", "reason": reason}


def _build_allow(host: str = "antigravity") -> dict[str, Any]:
    if host == "claude":
        return {"decision": "allow", "hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "allow"}}
    if host == "cursor":
        return {"decision": "allow", "permission": "allow"}
    return {"decision": "allow"}


def _format_for_host(res: dict[str, Any], host: str) -> dict[str, Any]:
    return _build_deny(str(res.get("reason") or "Bloqueado pelo Aegis Hook Guard."), host) if res.get("decision") == "deny" else _build_allow(host)


def _norm_antigravity(payload: dict[str, Any]) -> dict[str, Any]:
    call = payload["toolCall"]
    args = call.get("args") or {}
    return {
        "host": "antigravity", "cwd": Path(payload.get("cwd") or Path.cwd()), "tool": str(call.get("name") or ""),
        "file_path": str(args.get("Path") or ""), "content": str(args.get("Content") or args.get("Replacement") or ""),
        "target_text": str(args.get("Target") or ""), "edits": args.get("Edits") if isinstance(args.get("Edits"), list) else [],
        "request_feedback": (args.get("ArtifactMetadata") or {}).get("RequestFeedback"), "command": str(args.get("CommandLine") or ""),
    }


def _norm_claude(payload: dict[str, Any]) -> dict[str, Any]:
    inp = payload.get("tool_input") or {}
    return {
        "host": "claude", "cwd": Path(payload.get("cwd") or Path.cwd()), "tool": str(payload["tool_name"]),
        "file_path": str(inp.get("file_path") or ""), "content": str(inp.get("content") or inp.get("new_string") or ""),
        "target_text": str(inp.get("old_string") or ""), "edits": inp.get("edits") if isinstance(inp.get("edits"), list) else [],
        "request_feedback": None, "command": str(inp.get("command") or ""),
    }


def _normalize_payload(payload: dict[str, Any]) -> dict[str, Any] | None:
    if not isinstance(payload, dict):
        return None
    if isinstance(payload.get("toolCall"), dict):
        return _norm_antigravity(payload)
    if isinstance(payload.get("tool_name"), str):
        return _norm_claude(payload)
    cursor_box = payload.get("beforeShellExecution") if isinstance(payload.get("beforeShellExecution"), dict) else payload
    if isinstance(cursor_box.get("command"), str):
        return {
            "host": "cursor", "cwd": Path(cursor_box.get("cwd") or payload.get("cwd") or Path.cwd()),
            "tool": "run_command", "file_path": "", "content": "", "target_text": "",
            "edits": [], "request_feedback": None, "command": cursor_box["command"],
        }
    return None


def _is_protected_guardrail(file_path: str) -> bool:
    if os.environ.get("AEGIS_ALLOW_GUARDRAIL_EDIT") == "1":
        return False
    norm = file_path.replace("\\", "/")
    if "/templates/" in norm or norm.startswith("templates/"):
        return False
    return any(norm == suf or norm.endswith(f"/{suf}") or f"/{suf}" in norm for suf in PROTECTED_GUARDRAIL_SUFFIXES)


def _apply_edit_chunks(base_text: str, edits: list[dict[str, Any]]) -> str:
    updated = base_text
    for chunk in edits:
        old_str = str(chunk.get("Target") or chunk.get("old_string") or "")
        new_str = str(chunk.get("Replacement") or chunk.get("new_string") or "")
        updated = updated.replace(old_str, new_str) if old_str else updated
    return updated


def _simulate_plan_text(req: dict[str, Any]) -> str:
    target_file = Path(req["file_path"])
    original = target_file.read_text(encoding="utf-8") if target_file.is_file() else ""
    if req["tool"] in ("edit_file", "Edit"):
        return original.replace(req["target_text"], req["content"]) if req["target_text"] else req["content"]
    if req["tool"] in ("multi_edit_file", "MultiEdit"):
        return _apply_edit_chunks(original, req["edits"])
    return str(req["content"])


def _has_bdd_gherkin_clauses(plan_text: str) -> bool:
    has_pt = all(re.search(p, plan_text, re.IGNORECASE) for p in (r"\bDado\b", r"\bQuando\b", r"\bEnt[aã]o\b"))
    has_en = all(re.search(p, plan_text, re.IGNORECASE) for p in (r"\bGiven\b", r"\bWhen\b", r"\bThen\b"))
    return has_pt or has_en


def _validate_dag_structure(dag_section: str) -> tuple[bool, str]:
    if not re.search(r"```mermaid\b", dag_section, re.IGNORECASE):
        return False, 'Seção "## 🕸️ Grafo de Dependências" exige diagrama ```mermaid de Ondas paralelas (dag-slice-orchestrator).'
    if not re.search(r"\b(?:Onda|Wave)\b", dag_section, re.IGNORECASE) or not re.search(r"\bdepends_on\b", dag_section, re.IGNORECASE):
        return False, 'Tabela DAG exige colunas "Onda" e "depends_on" para habilitar despacho paralelo por onda.'
    return True, ""


def _validate_dag_bdd_coverage(plan_text: str) -> tuple[bool, str]:
    dag_match = re.search(r"## 🕸️ Grafo de Depend[eê]ncias[\s\S]*?(?=\r?\n##\s|$)", plan_text)
    slice_headings = re.findall(r"^#{2,4}\s+(?:(?:Fatia|Slice)\s+\d+|S\d+[A-Z]?)\b", plan_text, re.IGNORECASE | re.MULTILINE)
    requires_dag = bool(dag_match) or bool(re.search(r"\bFULL_EGM_DAG\b", plan_text)) or len(slice_headings) >= MIN_MULTI_SLICE_COUNT
    if not requires_dag:
        return True, ""
    if not dag_match:
        return False, 'Plano multi-fatia (FULL_EGM_DAG) exige seção "## 🕸️ Grafo de Dependências" com diagrama Mermaid de Ondas e tabela DAG (Onda | depends_on | BDD-IDs | Model).'
    struct_ok, struct_reason = _validate_dag_structure(dag_match.group(0))
    if not struct_ok:
        return False, struct_reason
    slice_rows = re.findall(r"^\|\s*(?:\*\*|__)?(?:Fatia\s+\d+|Slice\s+\d+|S\d+[A-Z]?)\b", dag_match.group(0), re.IGNORECASE | re.MULTILINE)
    if len(slice_rows) < MIN_DAG_SLICES_FOR_BDD_CHECK:
        return True, ""
    bdd_ids = {m.upper() for m in re.findall(r"\bBDD-\d+\b", plan_text, re.IGNORECASE)}
    scenario_headers = re.findall(r"^\s*(?:#{1,6}\s+|[-*]\s+)?(?:\*\*|__)?(?:Cen[aá]rio|Scenario)\b", plan_text, re.IGNORECASE | re.MULTILINE)
    effective = max(len(bdd_ids), len(scenario_headers))
    if effective < len(slice_rows):
        return False, f"Cobertura BDD insuficiente: plano possui {len(slice_rows)} fatias no DAG mas apenas {effective} cenários Gherkin/BDD-IDs (exigido >= 1 por fatia funcional)."
    return True, ""


def _validate_final_plan(plan_text: str) -> tuple[bool, str]:
    gate_match = re.search(r"## 🎯 Confidence Gate[\s\S]*?(?=\r?\n##\s|$)", plan_text)
    if not gate_match:
        return False, "Plano requer 🎯 Confidence Gate (>= 95%), cenários BDD Gherkin e 🐠 Relatório Cold Spec Review (GF-01)."
    section = gate_match.group(0)
    if "< 95%" in section:
        return False, "Confidence Gate bloqueado: contém item explícito < 95%."
    for pct in re.findall(r"\b(\d{1,3})%", section):
        if int(pct) < MIN_CONFIDENCE_PCT:
            return False, f"Confidence Gate bloqueado: item abaixo de 95% ({pct}%)."
    if not _has_bdd_gherkin_clauses(plan_text):
        return False, "Plano requer cenários BDD Gherkin completos (Dado / Quando / Então)."
    dag_ok, dag_reason = _validate_dag_bdd_coverage(plan_text)
    if not dag_ok:
        return False, dag_reason
    cold_spec = re.search(r"## 🐠 Relatório Cold Spec Review[\s\S]*?(?=\r?\n##\s|$)", plan_text)
    if not cold_spec or "GF-01" not in cold_spec.group(0):
        return False, "1º Portão Goldfish universal (I-01): plano requer 🐠 Relatório Cold Spec Review (GF-01)."
    if "❓ Requer decisão humana" in cold_spec.group(0):
        return False, '1º Portão Goldfish bloqueado: há item marcado como "❓ Requer decisão humana". Rode interview-me com o usuário antes de submeter o plano.'
    return True, ""


def _evaluate_write_guard(req: dict[str, Any]) -> dict[str, Any] | None:
    file_path = req["file_path"]
    if not file_path:
        return None
    if _is_protected_guardrail(file_path):
        return _build_deny(f"Proteção de Guardrail (F-07): edição autônoma bloqueada em {file_path}.")
    norm = file_path.replace("\\", "/")
    if norm != "implementation_plan.md" and not norm.endswith("/implementation_plan.md"):
        return None
    final_text = _simulate_plan_text(req)
    header = "\n".join(final_text.splitlines()[:DRAFT_HEADER_LINES])
    is_draft = bool(re.search(r"(?:Status:\s*DRAFT\b|RequestFeedback:\s*false\b|<!--\s*(?:aegis-)?draft\s*-->)", header, re.I))
    is_final = req["request_feedback"] is True if req["host"] == "antigravity" else not is_draft
    if not is_final:
        return _build_allow()
    ok, reason = _validate_final_plan(final_text)
    return _build_allow() if ok else _build_deny(reason)


def _is_git_commit_cmd(raw_cmd: str) -> bool:
    stripped = re.sub(r'(["\'])(?:\\.|(?!\1)[\s\S])*\1', '""', raw_cmd)
    pattern = r"(?:^|[;&|\r\n])\s*(?:&\s*)?git(?:\s+(?:-[Cc]\s+\S+|--git-dir(?:=\S+|\s+\S+)|--work-tree(?:=\S+|\s+\S+)|--no-pager))*\s+commit(?:\s|$)"
    return bool(re.search(pattern, stripped))


def _verify_staged_blobs(repo_root: Path, stamp: dict[str, Any]) -> tuple[bool, str]:
    if not (resolve_git_dir(repo_root) / "HEAD").exists():
        return True, ""
    diff_raw = run_git_safe(["diff", "--cached", "--raw", "--no-abbrev", "--no-renames"], repo_root)
    allowed_scope = (stamp.get("blastRadiusEvaluation") or {}).get("evaluatedFiles") or []
    verified_blobs = stamp.get("verifiedBlobs") or {}
    for line in diff_raw.splitlines():
        if not line.strip() or "\t" not in line:
            continue
        meta, raw_file = line.split("\t", 1)
        rel_file = raw_file.replace("\\", "/")
        status_char = meta.strip()[-1]
        staged_sha = DELETED_BLOB_SHA if status_char == "D" else meta.strip().split()[3]
        is_harness_meta = bool(re.match(r"^(?:(?:\.agents?|\.claude|\.cursor|\.opencode|\.kiro|\.github|docs|rules|scripts|workspace)/|AGENTS\.md$|CLAUDE\.md$|harness\.config\.json$|knip\.jsonc?$|\.dependency-cruiser\.c?js$|sgconfig\.yml$)", rel_file))
        if allowed_scope and not is_harness_meta and rel_file not in allowed_scope:
            return False, f"Anti-Burla: arquivo '{rel_file}' fora do escopo avaliado no blast-radius."
        if verified_blobs.get(rel_file) != staged_sha:
            return False, f"Anti-Burla: blob staged de '{rel_file}' diverge do carimbo verificado."
    return True, ""


def evaluate_git_commit_guard(raw_cmd: str, cwd: Path) -> dict[str, Any]:
    stripped = re.sub(r'(["\'])(?:\\.|(?!\1)[\s\S])*\1', '""', raw_cmd)
    if re.search(r"(?:\s|^)(?:-[a-zA-Z]*[an][a-zA-Z]*|--all|--no-verify)(?=\s|$)", stripped):
        return _build_deny("Proibido usar git commit -a / --all / --no-verify / -n.")
    repo_root = resolve_repo_root(cwd)
    budget = check_rule_files_budget(repo_root)
    if not budget["ok"]:
        return _build_deny(str(budget.get("error") or "Rule files exceed budget"))
    stamp = read_json_or_none(resolve_git_dir(repo_root) / "aegis-gate-stamp.json")
    if not stamp or not stamp.get("auditVerifyPassedAt") or not stamp.get("reviewDossierGeneratedAt"):
        return _build_deny("Commit bloqueado: execute audit-verify e review antes do git commit.")
    if not stamp.get("goldfishApprovedAt"):
        return _build_deny("Commit bloqueado: 2º Portão Goldfish não verificado (goldfishApprovedAt ausente). Execute o subagente frio e rode review --verify-goldfish.")
    if stamp.get("headSha") != read_head_sha(repo_root):
        return _build_deny("Commit bloqueado: HEAD mudou desde o último carimbo.")
    ok, reason = _verify_staged_blobs(repo_root, stamp)
    return _build_allow() if ok else _build_deny(reason)


def _dispatch_normalized_hook(req: dict[str, Any]) -> dict[str, Any]:
    if req["tool"] in WRITE_TOOL_NAMES:
        write_res = _evaluate_write_guard(req)
        if write_res is not None:
            return _format_for_host(write_res, req["host"])
    if req["command"] and _is_git_commit_cmd(req["command"]):
        return _format_for_host(evaluate_git_commit_guard(req["command"], req["cwd"]), req["host"])
    return _build_allow(req["host"])


def evaluate_pre_tool_use_hook(payload: dict[str, Any]) -> dict[str, Any]:
    try:
        req = _normalize_payload(payload)
        return _build_deny("Payload de hook inválido ou desconhecido (fail-closed).") if req is None else _dispatch_normalized_hook(req)
    except Exception as err:
        return _build_deny(f"Erro interno fail-closed no Aegis Hook Guard Python: {err}")


def _run_flag_mode(argv: list[str]) -> int | None:
    if "--check-rules" in argv:
        check = check_rule_files_budget(resolve_repo_root(Path.cwd()))
        stream = sys.stdout if check["ok"] else sys.stderr
        stream.write(json.dumps({"event": "rules_budget_check", **check}) + "\n")
        return 0 if check["ok"] else 1
    if "--pre-commit" in argv:
        res = evaluate_git_commit_guard("git commit", Path.cwd())
        if res["decision"] == "deny":
            sys.stderr.write(json.dumps({"event": "pre_commit_blocked", "reason": res["reason"]}) + "\n")
            return 1
        return 0
    return None


def run_cli(argv: list[str] | None = None, explicit_stdin: str | None = None) -> int:
    args = argv if argv is not None else sys.argv[1:]
    try:
        flag_code = _run_flag_mode(args)
        if flag_code is not None:
            return flag_code
        raw_stdin = explicit_stdin if explicit_stdin is not None else sys.stdin.read()
        decision = evaluate_pre_tool_use_hook(json.loads(raw_stdin))
        sys.stdout.write(json.dumps(decision) + "\n")
        return 0
    except Exception as err:
        reason = f"Falha fail-closed no Aegis Hook Guard Python: {err}"
        if "--pre-commit" in args or "--check-rules" in args:
            sys.stderr.write(json.dumps({"event": "hook_cli_error", "reason": reason}) + "\n")
            return 1
        sys.stdout.write(json.dumps(_build_deny(reason)) + "\n")
        return 0


if __name__ == "__main__":
    raise SystemExit(run_cli())

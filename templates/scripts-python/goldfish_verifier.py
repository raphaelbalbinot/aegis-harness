#!/usr/bin/env python3
"""templates/scripts-python/goldfish_verifier.py — Auditor de costura (exports test-only, UI Smoke) e verificador do 2º Goldfish."""

import json
import os
import re
import runpy
from datetime import datetime
from pathlib import Path
from typing import Any

CLOCK_SKEW_TOLERANCE_SECONDS = 2.0
MIN_SYMBOL_LEN = 3
MAX_UI_PREVIEW_ITEMS = 8
UI_FILE_RE = re.compile(r"\.(?:tsx|jsx|html|vue|svelte|css|scss)$", re.IGNORECASE)
PROD_CODE_RE = re.compile(r"\.(?:ts|tsx|js|jsx|mjs|cjs|py)$", re.IGNORECASE)
TEST_PATH_RE = re.compile(r"(?:^|/)(?:tests?|__tests__|spec)(?:/|$)|\.(?:test|spec)\.[^.]+$", re.IGNORECASE)
ENTRYPOINT_RE = re.compile(r"^(?:index|main|page|layout|route|loading|error|__init__)\.[^.]+$", re.IGNORECASE)
FAST_MODEL_RE = re.compile(r"\b(?:flash_lite|flash-lite|flash|haiku|codex-mini)\b", re.IGNORECASE)
SAFE_SUBAGENT_ID_RE = re.compile(r"^[A-Za-z0-9._-]+$")
IGNORED_SCAN_DIRS = {".git", "node_modules", ".next", "dist", "build", ".venv", "venv", "scratch", "workspace", "coverage", "__pycache__"}


def _is_eligible_prod_file(rel_file: str) -> bool:
    norm = rel_file.replace("\\", "/")
    if not PROD_CODE_RE.search(norm) or TEST_PATH_RE.search(norm):
        return False
    return not ENTRYPOINT_RE.search(Path(norm).name)


def _match_added_symbol(line: str, current_file: str) -> str:
    js_match = re.match(r"^\+\s*export\s+(?:async\s+)?(?:function|const|class)\s+([A-Za-z_][A-Za-z0-9_]*)\b", line)
    if js_match:
        return js_match.group(1)
    if not current_file.endswith(".py"):
        return ""
    py_match = re.match(r"^\+(?:async\s+)?(?:def|class)\s+([A-Za-z][A-Za-z0-9_]*)\b", line)
    return py_match.group(1) if py_match else ""


def _extract_added_exports(diff_text: str) -> list[dict[str, str]]:
    added: list[dict[str, str]] = []
    cur_file = ""
    for line in str(diff_text or "").splitlines():
        file_match = re.match(r"^\+\+\+\s+b/(.+)$", line)
        if file_match:
            cur_file = file_match.group(1).strip()
            continue
        if not cur_file or not _is_eligible_prod_file(cur_file) or not line.startswith("+") or line.startswith("+++"):
            continue
        sym = _match_added_symbol(line, cur_file)
        if len(sym) >= MIN_SYMBOL_LEN and not sym.startswith("_"):
            added.append({"file": cur_file, "symbol": sym})
    return added


def _iter_prod_files(root_dir: Path) -> list[tuple[str, Path]]:
    results: list[tuple[str, Path]] = []
    for dirpath, dirnames, filenames in os.walk(root_dir):
        dirnames[:] = [d for d in dirnames if d not in IGNORED_SCAN_DIRS]
        results.extend(_filter_dir_prod_files(Path(dirpath), filenames, root_dir))
    return results


def _filter_dir_prod_files(base_dir: Path, filenames: list[str], root_dir: Path) -> list[tuple[str, Path]]:
    matched: list[tuple[str, Path]] = []
    for fname in filenames:
        abs_path = base_dir / fname
        rel_path = abs_path.relative_to(root_dir).as_posix()
        if PROD_CODE_RE.search(rel_path) and not TEST_PATH_RE.search(rel_path):
            matched.append((rel_path, abs_path))
    return matched


def _read_production_corpus(root_dir: Path) -> dict[str, str]:
    return {rel_path: _read_text_safe(abs_path) for rel_path, abs_path in _iter_prod_files(root_dir)}


def _read_text_safe(file_path: Path) -> str:
    try:
        return file_path.read_text(encoding="utf-8", errors="ignore")
    except OSError:
        return ""


def _detect_test_only_exports(root_dir: Path, diff_text: str) -> list[dict[str, str]]:
    candidates = _extract_added_exports(diff_text)
    if not candidates:
        return []
    corpus = _read_production_corpus(root_dir)
    seen: set[str] = set()
    orphans: list[dict[str, str]] = []
    for item in candidates:
        key = f"{item['file']}::{item['symbol']}"
        if key in seen:
            continue
        seen.add(key)
        sym_re = re.compile(rf"\b{re.escape(item['symbol'])}\b")
        if not any(sym_re.search(txt) for rel, txt in corpus.items() if rel != item["file"]):
            orphans.append(item)
    return orphans


def _collect_ui_candidates(lines: list[str], prefix_mode: str) -> list[str]:
    found: list[str] = []
    for line in lines:
        if prefix_mode == "status":
            cand = re.sub(r"^[A-Z?]{1,2}\s+", "", line.strip())
        else:
            match = re.match(r"^\+\+\+\s+b/(.+)$", line)
            cand = match.group(1).strip() if match else ""
        if cand and UI_FILE_RE.search(cand) and not TEST_PATH_RE.search(cand):
            found.append(cand)
    return found


def _detect_ui_files_touched(status_text: str, diff_text: str) -> list[str]:
    merged = _collect_ui_candidates(str(status_text or "").splitlines(), "status")
    merged.extend(_collect_ui_candidates(str(diff_text or "").splitlines(), "diff"))
    return list(dict.fromkeys(merged))


def build_wiring_audit_section(root_dir: Path, status_text: str, diff_text: str) -> str:
    orphans = _detect_test_only_exports(root_dir, diff_text)
    ui_files = _detect_ui_files_touched(status_text, diff_text)
    lines = (
        ["⚠️ **ALERTA `ORPHAN_PRODUCTION_EXPORT` (Símbolos novos sem consumidor em produção — apenas em testes):**"]
        + [f"- `{o['symbol']}` em `{o['file']}` (0 importadores em produção — verifique costura/wiring!)" for o in orphans]
        if orphans
        else ["- Wiring de exports novos: OK (0 exports test-only detectados no diff)."]
    )
    if ui_files:
        preview = ", ".join(ui_files[:MAX_UI_PREVIEW_ITEMS])
        lines.append(f"⚠️ **UI SMOKE OBRIGATÓRIO ({len(ui_files)} arquivo(s) de UI alterado(s)):** {preview}")
        lines.append("- Exigir evidência de validação em navegador real (`chrome-devtools-mcp` clicando nos fluxos principais com 0 erros de console ou teste E2E).")
    return "\n".join(lines)


def _parse_stamp_ts(raw_ts: Any) -> float:
    if isinstance(raw_ts, (int, float)):
        return float(raw_ts) / 1000.0 if raw_ts > 1e12 else float(raw_ts)
    try:
        return datetime.fromisoformat(str(raw_ts).replace("Z", "+00:00")).timestamp()
    except Exception:
        return 0.0


def _has_clean_approved(text: str) -> bool:
    upper = str(text or "").upper()
    return bool(re.search(r"\bAPROVADO\b", upper)) and not bool(re.search(r"\bREPROVADO\b", upper))


def _decode_message_arg(raw_val: Any) -> str:
    raw_str = str(raw_val or "")
    try:
        parsed = json.loads(raw_str)
        return parsed if isinstance(parsed, str) else raw_str
    except Exception:
        return raw_str


def _extract_send_message(args: dict[str, Any]) -> str:
    return _decode_message_arg(args.get("Message") or args.get("message") or "").strip()


def _inspect_tool_calls(tool_calls: Any) -> tuple[bool, str]:
    read_dossier, sent_msg = False, ""
    for call in tool_calls if isinstance(tool_calls, list) else []:
        name = str((call or {}).get("name") or "")
        args = (call or {}).get("args") or {}
        if name != "send_message" and "review_prompt" in json.dumps(args).lower():
            read_dossier = True
        if name == "send_message":
            sent_msg = _extract_send_message(args) or sent_msg
    return read_dossier, sent_msg


def _parse_transcript_line(raw_line: str) -> tuple[bool, str, str, str]:
    try:
        entry = json.loads(raw_line)
    except Exception:
        return False, "", "", ""
    if entry.get("source") == "SYSTEM" or entry.get("type") == "SYSTEM_MESSAGE":
        return False, "", "", ""
    model = str(entry.get("model") or "")
    tc_read, sent_msg = _inspect_tool_calls(entry.get("tool_calls"))
    is_narrative = entry.get("type") != "GENERIC" and (entry.get("type") == "PLANNER_RESPONSE" or entry.get("role") == "assistant" or entry.get("source") == "MODEL")
    content = entry.get("content", "").strip() if is_narrative and isinstance(entry.get("content"), str) else ""
    read_dossier = tc_read or ("review_prompt" in content.lower())
    return read_dossier, model, content, sent_msg


def _read_transcript_summary(transcript_path: Path) -> tuple[bool, str, str]:
    read_dossier, last_model, last_text, last_sent = False, "", "", ""
    for line in transcript_path.read_text(encoding="utf-8", errors="ignore").splitlines():
        line_read, model, content, sent_msg = _parse_transcript_line(line)
        read_dossier = read_dossier or line_read
        last_model = model or last_model
        last_text = content or last_text
        last_sent = sent_msg or last_sent
    return read_dossier, last_model, last_sent or last_text


def _resolve_transcript_path(base: Path, subagent_id: str) -> Path:
    logs_dir = base / subagent_id / ".system_generated" / "logs"
    full_path = logs_dir / "transcript_full.jsonl"
    return full_path if full_path.is_file() else (logs_dir / "transcript.jsonl")


def _verify_subagent_transcript(subagent_id: str, brain_dir: str, dossier_ts: float) -> dict[str, Any]:
    if not SAFE_SUBAGENT_ID_RE.match(subagent_id) or ".." in subagent_id:
        return {"ok": False, "reason": f"Identificador de subagente inválido (path traversal bloqueado): {subagent_id}"}
    base = Path(brain_dir).resolve() if brain_dir else (Path.home() / ".gemini" / "antigravity" / "brain")
    tpath = _resolve_transcript_path(base, subagent_id)
    if not tpath.is_file():
        return {"ok": False, "reason": f"Transcript do subagente Goldfish não encontrado: {tpath}"}
    if tpath.stat().st_mtime < dossier_ts - CLOCK_SKEW_TOLERANCE_SECONDS:
        return {"ok": False, "reason": "Transcript do subagente Goldfish é anterior ao dossiê atual."}
    read_dossier, last_model, verdict_text = _read_transcript_summary(tpath)
    if not read_dossier:
        return {"ok": False, "reason": "Subagente Goldfish não leu scratch/review_prompt.md."}
    if last_model and FAST_MODEL_RE.search(last_model):
        return {"ok": False, "reason": f"2º Goldfish bloqueado em modelo rápido ({last_model})."}
    if not _has_clean_approved(verdict_text):
        return {"ok": False, "reason": "Veredito final do subagente Goldfish não está APROVADO."}
    return {"ok": True, "verifier": f"subagent:{subagent_id}", "model": last_model}


def _verify_verdict_file(verdict_file: str, root_dir: Path, dossier_ts: float) -> dict[str, Any]:
    verdict_path = Path(verdict_file) if Path(verdict_file).is_absolute() else (root_dir / verdict_file).resolve()
    if not verdict_path.is_file():
        return {"ok": False, "reason": f"Arquivo de veredito não encontrado: {verdict_path}"}
    if verdict_path.stat().st_mtime < dossier_ts - CLOCK_SKEW_TOLERANCE_SECONDS:
        return {"ok": False, "reason": "Arquivo de veredito é anterior ao dossiê atual."}
    if not _has_clean_approved(_read_text_safe(verdict_path)):
        return {"ok": False, "reason": "Arquivo de veredito não contém APROVADO limpo."}
    return {"ok": True, "verifier": f"verdict-file:{verdict_path.name}", "model": "external"}


def verify_goldfish_verdict(opts: dict[str, Any]) -> dict[str, Any]:
    root_dir = Path(opts.get("root_dir") or Path.cwd()).resolve()
    guard_mod = runpy.run_path(str(Path(__file__).with_name("aegis-hook-guard.py")))
    stamp_path = guard_mod["resolve_git_dir"](root_dir) / "aegis-gate-stamp.json"
    if not stamp_path.is_file():
        return {"ok": False, "reason": "Carimbo ausente: rode audit-verify e review antes de --verify-goldfish."}
    stamp = json.loads(stamp_path.read_text(encoding="utf-8"))
    dossier_ts = _parse_stamp_ts(stamp.get("reviewDossierGeneratedAt"))
    if not dossier_ts:
        return {"ok": False, "reason": "Carimbo reviewDossierGeneratedAt ausente."}
    sub_id, vfile = str(opts.get("subagent_id") or ""), str(opts.get("verdict_file") or "")
    if sub_id:
        res = _verify_subagent_transcript(sub_id, str(opts.get("brain_dir") or ""), dossier_ts)
    elif vfile:
        res = _verify_verdict_file(vfile, root_dir, dossier_ts)
    else:
        res = {"ok": False, "reason": "Informe --verify-goldfish <subagent-id> ou --verdict-file <path>."}
    if not res.get("ok"):
        return res
    guard_mod["record_gate_stamp"](root_dir, "goldfishApprovedAt")
    refreshed = json.loads(stamp_path.read_text(encoding="utf-8"))
    refreshed["goldfishVerifier"] = res["verifier"]
    stamp_path.write_text(json.dumps(refreshed, indent=2), encoding="utf-8")
    return res

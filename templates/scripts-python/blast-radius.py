"""
Analisador Determinístico de Blast Radius AST para Python (Aegis Harness v2).

Uso:
  python scripts/blast-radius.py <arquivo> [--json]
"""

import argparse
import ast
import json
from pathlib import Path
import re
import sys
import time
from typing import Any


HIGH_RISK_THRESHOLD = 4
MEDIUM_RISK_THRESHOLD = 2
MS_PER_SECOND = 1000

_GOVERNANCE_SURFACE_RE = re.compile(
    r"^(?:harness\.config\.json|AGENTS\.md|CLAUDE\.md|\.github/workflows/.*|\.agents/hooks\.json|\.claude/settings\.json|\.cursor/hooks\.json|scripts/.*)$",
    re.IGNORECASE,
)
_DEFAULT_SECURITY_SURFACE_RE = re.compile(
    r"(?:^|/)(?:api|routes|routers|endpoints|handlers|webhooks?|auth|oidc|security|storage|ai|prompts|workers?|cmd/api|internal/auth|app/Http/Controllers)(?:/|$)|"
    r"(?:^|/|[._-])(?:auth|oidc|security|webhook|jwt|oauth|rbac|sanitize)(?:[._-]|/|$)|"
    r"(?:^|/)(?:main\.py|schemas\.py|firestore\.rules|storage\.rules)$",
    re.IGNORECASE,
)
_WEB_FILE_RE = re.compile(r"\.(?:tsx|jsx|css|scss|html|vue|svelte)$", re.IGNORECASE)


def _compile_pattern_safe(pattern: Any) -> re.Pattern[str] | None:
    try:
        return re.compile(str(pattern), re.IGNORECASE)
    except re.error:
        return None


def _load_harness_security_patterns(repo_root: Path) -> list[re.Pattern[str]]:
    cfg_path = repo_root / "harness.config.json"
    if not cfg_path.exists():
        return []
    try:
        parsed = json.loads(cfg_path.read_text(encoding="utf-8"))
    except Exception:
        return []
    raw_patterns = parsed.get("blastRadius", {}).get("securityPatterns", [])
    compiled = [_compile_pattern_safe(p) for p in raw_patterns]
    return [c for c in compiled if c is not None]


def _module_name_from_path(py_file: Path, repo_root: Path) -> str:
    rel = py_file.relative_to(repo_root).with_suffix("")
    return ".".join(rel.parts)


def _extract_imports(py_file: Path) -> set[str]:
    try:
        tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
    except Exception:
        return set()

    imports: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            imports.update(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module:
            imports.add(node.module)
    return imports


def _matches_module_dependency(imported_modules: set[str], target_module: str) -> bool:
    return any(
        imp == target_module or imp.startswith(f"{target_module}.") or target_module.startswith(f"{imp}.")
        for imp in imported_modules
    )


def _find_direct_dependents_and_tests(
    target_rel: str,
    target_module: str,
    repo_root: Path,
) -> tuple[list[str], list[str]]:
    search_dirs = [repo_root / d for d in ("app", "src", "tests") if (repo_root / d).exists()]
    all_py_files: list[Path] = []
    for base in search_dirs:
        all_py_files.extend(base.rglob("*.py"))
    direct_dependents: list[str] = []
    impacted_tests: list[str] = []

    for py_file in all_py_files:
        rel = py_file.relative_to(repo_root).as_posix()
        if rel == target_rel or not _matches_module_dependency(_extract_imports(py_file), target_module):
            continue
        if rel.startswith("tests/"):
            impacted_tests.append(rel)
        else:
            direct_dependents.append(rel)
    return direct_dependents, impacted_tests


def _append_indirect_tests(direct_dependents: list[str], impacted_tests: list[str], repo_root: Path) -> None:
    tests_dir = repo_root / "tests"
    if not tests_dir.exists():
        return
    dependent_modules = {dep.replace("/", ".").removesuffix(".py") for dep in direct_dependents}
    for py_file in tests_dir.rglob("*.py"):
        rel = py_file.relative_to(repo_root).as_posix()
        if rel not in impacted_tests and (_extract_imports(py_file) & dependent_modules):
            impacted_tests.append(rel)


def _classify_risk_level(normalized: str, total_dependents: int) -> str:
    if normalized in ("app/schemas.py", "app/config.py", "app/main.py") or total_dependents >= HIGH_RISK_THRESHOLD:
        return "HIGH"
    if total_dependents >= MEDIUM_RISK_THRESHOLD:
        return "MEDIUM"
    return "LOW"


def _is_security_surface(normalized: str, repo_root: Path) -> bool:
    if normalized.startswith("tests/"):
        return False
    if _GOVERNANCE_SURFACE_RE.search(normalized):
        return True
    if _DEFAULT_SECURITY_SURFACE_RE.search(normalized):
        return True
    return any(p.search(normalized) for p in _load_harness_security_patterns(repo_root))


def _compute_ceremony_tier(
    risk_level: str,
    direct_dependents: list[str],
    security_surface_touched: bool = False,
) -> str:
    if risk_level == "LOW" and len(direct_dependents) == 0 and not security_surface_touched:
        return "XS_EXPRESS"
    return "FULL_EGM_DAG"


def _compute_recommended_skills(
    normalized: str,
    ceremony_tier: str,
    security_surface_touched: bool,
) -> list[str]:
    skills: list[str] = []
    if not normalized.endswith(".md"):
        skills.extend(["test-driven-development", "code-review-and-quality"])
    if security_surface_touched:
        skills.append("mantis-advise")
    if _WEB_FILE_RE.search(normalized):
        skills.extend(["accessibility", "core-web-vitals"])
    if ceremony_tier == "FULL_EGM_DAG":
        skills.extend(["egm-goldfish-review", "clean-code-audit"])
    return list(dict.fromkeys(skills))


def _resolve_git_dir(repo_root: Path) -> Path | None:
    dot_git = repo_root / ".git"
    if not dot_git.exists():
        return None
    if dot_git.is_dir():
        return dot_git
    try:
        content = dot_git.read_text(encoding="utf-8")
        match = re.search(r"^gitdir:\s*(.+)$", content, re.MULTILINE | re.IGNORECASE)
        if match:
            resolved = repo_root / match.group(1).strip()
            return resolved.resolve() if resolved.exists() else None
    except Exception:
        pass
    return None


def _record_blast_radius_stamp(
    normalized: str,
    ceremony_tier: str,
    plan_goldfish_required: bool,
    code_goldfish_required: bool,
    repo_root: Path,
) -> None:
    git_dir = _resolve_git_dir(repo_root)
    if not git_dir:
        return
    stamp_path = git_dir / "aegis-gate-stamp.json"
    current: dict[str, Any] = {}
    if stamp_path.exists():
        try:
            current = json.loads(stamp_path.read_text(encoding="utf-8"))
        except Exception:
            current = {}
    current["blastRadiusEvaluation"] = {
        "planGoldfishRequired": plan_goldfish_required,
        "plan_goldfish_required": plan_goldfish_required,
        "codeGoldfishRequired": code_goldfish_required,
        "code_goldfish_required": code_goldfish_required,
        "ceremonyTier": ceremony_tier,
        "ceremony_tier": ceremony_tier,
        "evaluatedFiles": [normalized],
        "evaluatedAt": int(time.time() * MS_PER_SECOND),
    }
    stamp_path.write_text(json.dumps(current, indent=2), encoding="utf-8")


def _resolve_target_module(normalized: str, repo_root: Path) -> str:
    target_path = repo_root / normalized
    if target_path.exists() and target_path.suffix == ".py":
        return _module_name_from_path(target_path, repo_root)
    return normalized.replace("/", ".").removesuffix(".py")


def _build_report_payload(ctx: dict[str, Any]) -> dict[str, Any]:
    return {
        "target_file": ctx["norm"], "target": ctx["norm"], "target_module": ctx["mod"],
        "risk_level": ctx["risk"], "riskLevel": ctx["risk"],
        "ceremony_tier": ctx["tier"], "ceremonyTier": ctx["tier"],
        "plan_goldfish_required": True, "planGoldfishRequired": True,
        "code_goldfish_required": True, "codeGoldfishRequired": True,
        "goldfish_required": True, "goldfishRequired": True,
        "recommended_skills": ctx["skills"], "recommendedSkills": ctx["skills"],
        "security_surface_touched": ctx["sec"], "securitySurfaceTouched": ctx["sec"],
        "related_docs": ctx["docs"], "relatedDocs": ctx["docs"],
        "direct_dependents": sorted(ctx["deps"]), "directConsumers": sorted(ctx["deps"]),
        "impacted_tests": sorted(ctx["tests"]), "impactedTestSuites": sorted(ctx["tests"]),
    }


def analyze_blast_radius(target_rel_path: str, repo_root: Path) -> dict[str, Any]:
    normalized = target_rel_path.strip().replace("\\", "/").removeprefix("./")
    target_module = _resolve_target_module(normalized, repo_root)
    direct_dependents, impacted_tests = _find_direct_dependents_and_tests(normalized, target_module, repo_root)
    _append_indirect_tests(direct_dependents, impacted_tests, repo_root)
    risk_level = _classify_risk_level(normalized, len(direct_dependents) + len(impacted_tests))
    sec = _is_security_surface(normalized, repo_root)
    tier = _compute_ceremony_tier(risk_level, direct_dependents, sec)
    skills = _compute_recommended_skills(normalized, tier, sec)
    docs = ["workspace/kb/THREAT_MODEL.md"] if sec else []
    return _build_report_payload({"norm": normalized, "mod": target_module, "deps": direct_dependents, "tests": impacted_tests, "risk": risk_level, "sec": sec, "tier": tier, "skills": skills, "docs": docs})


def _emit_cli_reports(reports: list[dict[str, Any]], multi_report: dict[str, Any], as_json: bool) -> None:
    if as_json:
        sys.stdout.write(f"{json.dumps(multi_report, indent=2, ensure_ascii=False)}\n")
        return
    for item in reports:
        sys.stdout.write(f"[BLAST RADIUS] {item['target_file']} | Risco: {item['risk_level']} | Tier: {item['ceremony_tier']}\n")
        sys.stdout.write(f"  recommendedSkills: {', '.join(item['recommended_skills'])}\n")


def main() -> int:
    parser = argparse.ArgumentParser(description="Calcula o Blast Radius AST de módulos Python/Políglotas.")
    parser.add_argument("targets", nargs="+", help="Caminhos relativos dos arquivos.")
    parser.add_argument("--json", action="store_true", help="Emite saída JSON.")
    args = parser.parse_args()
    repo_root = Path.cwd()
    reports = [analyze_blast_radius(target, repo_root) for target in args.targets]
    tier = "FULL_EGM_DAG" if any(r["ceremony_tier"] == "FULL_EGM_DAG" for r in reports) else "XS_EXPRESS"
    multi_report = {
        "targets": reports, "ceremonyTier": tier, "ceremony_tier": tier,
        "planGoldfishRequired": True, "codeGoldfishRequired": True, "goldfishRequired": True,
        "recommendedSkills": list(dict.fromkeys(s for r in reports for s in r["recommended_skills"])),
        "securitySurfaceTouched": any(r["security_surface_touched"] for r in reports),
    }
    _record_blast_radius_stamp(reports[0]["target_file"], tier, True, True, repo_root)
    _emit_cli_reports(reports, multi_report, bool(args.json))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

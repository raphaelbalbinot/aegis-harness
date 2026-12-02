#!/usr/bin/env python3
"""bin/init-harness.py — Bootstrapper Políglota 100% Python Stdlib (Independente de Node.js)."""

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

HARNESS_ROOT = Path(__file__).resolve().parent.parent
GIT_CLONE_TIMEOUT_SECONDS = 60
MAX_TEST_DOMAINS = 8
PINNED_SHA_RE = re.compile(r"^[0-9a-f]{40}$", re.IGNORECASE)
VALID_AGENT_HOSTS = {"antigravity", "claude", "codex", "opencode", "kiro", "cursor", "all"}

HOST_MARKERS: list[tuple[str, list[str], str]] = [
    ("claude", [".claude", "CLAUDE.md"], "CLAUDE_CODE"),
    ("opencode", [".opencode", "opencode.json"], "OPENCODE"),
    ("kiro", [".kiro"], ""),
    ("cursor", [".cursor"], ""),
    ("antigravity", [".gemini", ".agents", ".agent"], ""),
    ("codex", [], "CODEX_CLI"),
]
JS_FRAMEWORK_LABELS: list[tuple[str, str]] = [
    ("next", "Next.js"), ("react", "React"), ("vue", "Vue"), ("express", "Express"),
    ("fastify", "Fastify"), ("vitest", "Vitest"), ("playwright", "Playwright"), ("firebase", "Firebase"),
]
HUB_MAP: dict[str, list[str]] = {
    "using-agent-skills": [
        "accessibility-engineering", "api-and-interface-design", "browser-testing-with-devtools",
        "ci-cd-and-automation", "code-review-and-quality", "code-simplification",
        "constraint-driven-development", "context-engineering", "debugging-and-error-recovery",
        "deprecation-and-migration", "documentation-and-adrs", "doubt-driven-development",
        "frontend-ui-engineering", "git-workflow-and-versioning", "idea-refine",
        "incremental-implementation", "interview-me", "observability-and-instrumentation",
        "performance-optimization", "planning-and-task-breakdown", "security-and-hardening",
        "shipping-and-launch", "source-driven-development", "spec-driven-development",
        "test-driven-development",
    ],
    "web-quality-audit": ["accessibility", "best-practices", "core-web-vitals", "performance", "seo"],
    "mantis-meta-agent": [
        "mantis-advise", "mantis-architecture", "mantis-calibrate", "mantis-chain", "mantis-critic",
        "mantis-dedupe", "mantis-history", "mantis-patch", "mantis-pipeline-adapter", "mantis-plan",
        "mantis-reflect", "mantis-report", "mantis-reproduce", "mantis-researcher", "mantis-review",
        "mantis-structural-index", "mantis-summarize", "mantis-threat-model",
    ],
    "archify": ["archify-pr"],
    "modern-web-guidance": [],
    "chrome-extensions": [],
    "hallmark": [],
    "clean-code-audit": [],
    "dag-slice-orchestrator": [],
    "deep-research": [],
    "egm-goldfish-review": [],
    "safe-anything": [],
    "skill-inspector": [],
}
RETIRED_SKILLS = ("mcp-ecosystem-guide",)
MANTIS_ISOLATED_TOP = {"mantis-meta-agent", "mantis-advise"}
PYTHON_HOOK_CMD = (
    "python -c \"import os,runpy;"
    "p='scripts/aegis-hook-guard.py' if os.path.exists('scripts/aegis-hook-guard.py') else '../scripts/aegis-hook-guard.py';"
    "runpy.run_path(p,run_name='__main__')\""
)


def cli_print(message: str) -> None:
    sys.stdout.write(f"{message}\n")
    sys.stdout.flush()


def parse_cli_options(argv: list[str] | None = None) -> dict[str, Any]:
    parser = argparse.ArgumentParser(description="Aegis Harness Polyglot Bootstrapper (Python Stdlib)")
    parser.add_argument("--target", default=str(Path.cwd()))
    parser.add_argument("--agent", default="auto")
    parser.add_argument("--runtime", default="auto")
    parser.add_argument("--offline", action="store_true")
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--upgrade", action="store_true")
    parser.add_argument("--update-cache", action="store_true")
    parser.add_argument("--skip-global-duplicates", action="store_true")
    parser.add_argument("--all-skills", action="store_true")
    parsed = parser.parse_args(argv)
    default_rt = "node" if shutil.which("node") else "python"
    chosen_rt = parsed.runtime.lower() if parsed.runtime.lower() in ("node", "python") else default_rt
    return {
        "target": Path(parsed.target).resolve(),
        "agent": parsed.agent.lower(),
        "runtime": chosen_rt,
        "offline": parsed.offline,
        "force": parsed.force,
        "upgrade": parsed.upgrade,
        "updateCache": parsed.update_cache,
        "skipGlobalDuplicates": parsed.skip_global_duplicates,
        "allSkills": parsed.all_skills,
    }


def detect_agent_host(target_dir: Path, requested: str = "auto", env: dict[str, str] | None = None) -> str:
    env_map = env if env is not None else dict(os.environ)
    norm = str(requested or "auto").lower()
    if norm in VALID_AGENT_HOSTS:
        return norm
    for host_name, markers, env_key in HOST_MARKERS:
        if any((target_dir / rel).exists() for rel in markers) or (env_key and bool(env_map.get(env_key))):
            return host_name
    return "all"


def copy_file_if_allowed(src_file: Path, dest_file: Path, force: bool = False) -> None:
    if not src_file.is_file():
        return
    if not dest_file.exists() or force:
        dest_file.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src_file, dest_file)


def copy_flat_files(src_dir: Path, dest_dir: Path, force: bool = False, ext_filter: str = "") -> None:
    if not src_dir.is_dir():
        return
    dest_dir.mkdir(parents=True, exist_ok=True)
    for item in src_dir.iterdir():
        if item.is_file() and (not ext_filter or item.name.endswith(ext_filter)):
            copy_file_if_allowed(item, dest_dir / item.name, force)


def _is_excluded_entry(rel_posix: str, entry_name: str, spec: dict[str, Any]) -> bool:
    excl_dirs = spec.get("excludeDirs") or []
    if rel_posix in excl_dirs or entry_name in excl_dirs:
        return True
    suffixes = spec.get("excludeFileSuffixes") or []
    return any(entry_name.endswith(sfx) for sfx in suffixes)


def copy_dir_recursive(src: Path, dest: Path, spec: dict[str, Any] | None = None) -> None:
    if not src.is_dir():
        return
    cfg = spec or {}
    root_src: Path = cfg.get("rootSrc") or src
    force = bool(cfg.get("force", True))
    dest.mkdir(parents=True, exist_ok=True)
    for entry in src.iterdir():
        if entry.is_symlink():
            continue
        rel_posix = str(entry.relative_to(root_src)).replace("\\", "/")
        if _is_excluded_entry(rel_posix, entry.name, cfg):
            continue
        dest_path = dest / entry.name
        if entry.is_dir():
            copy_dir_recursive(entry, dest_path, {**cfg, "rootSrc": root_src})
        elif not dest_path.exists() or force:
            shutil.copy2(entry, dest_path)


def render_template(raw_text: str, stack: dict[str, Any]) -> str:
    replacements = {
        "{{PROJECT_NAME}}": str(stack.get("projectName") or ""),
        "{{LANGUAGE}}": str(stack.get("language") or ""),
        "{{STACK_SUMMARY}}": str(stack.get("stackSummary") or ""),
        "{{TEST_DOMAINS}}": ", ".join(stack.get("testDomains") or []),
    }
    rendered = raw_text
    for token, val in replacements.items():
        rendered = rendered.replace(token, val)
    return rendered


def _collect_domains_in_folder(folder: Path, ignored: set[str]) -> list[str]:
    if not folder.is_dir():
        return []
    return [f"tests/{sub.name}/" for sub in sorted(folder.iterdir()) if sub.is_dir() and sub.name not in ignored]


def discover_test_domains(target_dir: Path) -> list[str]:
    roots = ("src", "frontend/src", "backend/src", "app", "pkg", "internal")
    ignored = {"tests", "__tests__", "node_modules", "types", "utils"}
    discovered = list(dict.fromkeys(d for rel in roots for d in _collect_domains_in_folder(target_dir / rel, ignored)))
    if not discovered:
        return ["tests/core/", "tests/api/", "tests/storage/", "tests/governance/"]
    if "tests/governance/" not in discovered:
        discovered.append("tests/governance/")
    return discovered[:MAX_TEST_DOMAINS]


def _build_js_profile(target_dir: Path) -> dict[str, Any]:
    has_ts = (target_dir / "tsconfig.json").is_file()
    language = "typescript" if has_ts else "javascript"
    pkg = json.loads((target_dir / "package.json").read_text(encoding="utf-8"))
    deps = {**(pkg.get("dependencies") or {}), **(pkg.get("devDependencies") or {})}
    fws = [label for dep, label in JS_FRAMEWORK_LABELS if dep in deps]
    gates = [
        {"name": "Lockfile Sync Check", "command": "node scripts/check-lockfile-sync.mjs"},
        {"name": "AST Guardrails (ast-grep)", "command": "npx -p @ast-grep/cli ast-grep scan"},
        {"name": "Dead Code & Orphans (knip)", "command": "npx knip"},
        {"name": "Module Boundaries (dependency-cruiser)", "command": "npx depcruise --config .dependency-cruiser.cjs ."},
    ]
    if has_ts:
        gates.append({"name": "TypeScript Strict Typecheck", "command": "npx tsc --noEmit"})
    gates.extend([
        {"name": "Test Naming Governance", "command": "node scripts/check-test-naming-governance.mjs"},
        {"name": "Clean Code 22 Rules Scan", "command": "node scripts/scan-clean-code.mjs --changed --enforce-zero-rules"},
    ])
    if (pkg.get("scripts") or {}).get("test"):
        gates.append({"name": "Automated Test Suite", "command": "npm test"})
    return {"language": language, "stackSummary": ", ".join(fws) if fws else language.upper(), "gates": gates}


FLUTTER_YAML_RE = re.compile(r"^\s*flutter\s*:", re.MULTILINE)
KOTLIN_GRADLE_RE = re.compile(r"\b(?:org\.jetbrains\.kotlin|kotlin\s*\()")


def _read_no_comments(file_path: Path) -> str:
    if not file_path.is_file():
        return ""
    return re.sub(r"#.*$", "", file_path.read_text(encoding="utf-8", errors="ignore"), flags=re.MULTILINE)


STATIC_STACK_PROFILES: list[tuple[str, re.Pattern[str] | None, dict[str, Any]]] = [
    ("go.mod", None, {"language": "go", "stackSummary": "GO", "gates": [{"name": "Go Vet", "command": "go vet ./..."}, {"name": "Go Test", "command": "go test ./..."}]}),
    ("Cargo.toml", None, {"language": "rust", "stackSummary": "RUST", "gates": [{"name": "Cargo Test", "command": "cargo test"}]}),
    ("Package.swift", None, {"language": "swift", "stackSummary": "SWIFT", "gates": [{"name": "Swift Test", "command": "swift test"}]}),
    ("pubspec.yaml", FLUTTER_YAML_RE, {"language": "dart", "stackSummary": "FLUTTER / DART", "gates": [{"name": "Flutter Analyze", "command": "flutter analyze"}, {"name": "Flutter Test", "command": "flutter test"}]}),
    ("pubspec.yaml", None, {"language": "dart", "stackSummary": "DART", "gates": [{"name": "Dart Analyze", "command": "dart analyze"}, {"name": "Dart Test", "command": "dart test"}]}),
    ("build.gradle.kts", KOTLIN_GRADLE_RE, {"language": "kotlin", "stackSummary": "KOTLIN", "gates": [{"name": "Kotlin Test", "command": "gradle test"}]}),
    ("build.gradle", KOTLIN_GRADLE_RE, {"language": "kotlin", "stackSummary": "KOTLIN", "gates": [{"name": "Kotlin Test", "command": "gradle test"}]}),
]


def _build_compiled_stack_profile(target_dir: Path) -> dict[str, Any]:
    for marker, content_re, profile in STATIC_STACK_PROFILES:
        marker_path = target_dir / marker
        if not marker_path.is_file():
            continue
        if content_re and not content_re.search(_read_no_comments(marker_path)):
            continue
        return profile
    if any((target_dir / m).is_file() for m in ("pom.xml", "build.gradle", "build.gradle.kts")):
        cmd = "mvn test" if (target_dir / "pom.xml").is_file() else "gradle test"
        return {"language": "java", "stackSummary": "JAVA", "gates": [{"name": "Java Test", "command": cmd}]}
    if target_dir.is_dir() and any(f.suffix in (".csproj", ".sln") for f in target_dir.iterdir() if f.is_file()):
        return {"language": "csharp", "stackSummary": "CSHARP", "gates": [{"name": "Dotnet Test", "command": "dotnet test"}]}
    return {"language": "polyglot", "stackSummary": "POLYGLOT", "gates": [{"name": "Test Naming Governance", "command": "python scripts/check-test-naming-governance.py"}]}


def _build_non_js_profile(target_dir: Path) -> dict[str, Any]:
    if (target_dir / "pyproject.toml").is_file() or (target_dir / "requirements.txt").is_file():
        return {"language": "python", "stackSummary": "PYTHON", "gates": [{"name": "Test Naming Governance", "command": "python scripts/check-test-naming-governance.py"}, {"name": "Pytest Suite", "command": "pytest"}]}
    if (target_dir / "composer.json").is_file():
        php_verify = "vendor/bin/phpunit" if (target_dir / "vendor/bin/phpunit").exists() else "composer validate --no-check-all"
        return {"language": "php", "stackSummary": "PHP", "gates": [{"name": "Composer Validate", "command": "composer validate --no-check-publish"}, {"name": "PHP Verification", "command": php_verify}]}
    return _build_compiled_stack_profile(target_dir)


MONOREPO_SUBDIRS = ("backend", "frontend", "api", "web", "server", "client", "app", "mobile")


def _build_subdir_js_profile(dir_path: Path, rel_prefix: str) -> dict[str, Any]:
    has_ts = (dir_path / "tsconfig.json").is_file()
    language = "typescript" if has_ts else "javascript"
    pkg = json.loads((dir_path / "package.json").read_text(encoding="utf-8"))
    deps = {**(pkg.get("dependencies") or {}), **(pkg.get("devDependencies") or {})}
    fws = [label for dep, label in JS_FRAMEWORK_LABELS if dep in deps]
    summary = ", ".join(fws) if fws else language.upper()
    gates = [{"name": f"TypeScript Typecheck ({rel_prefix})", "command": f"npx tsc --noEmit -p {rel_prefix}/tsconfig.json"}] if has_ts else []
    gates.append({"name": f"Frontend/Node Tests ({rel_prefix})", "command": f"npm --prefix {rel_prefix} test"})
    return {"language": language, "stackSummary": f"{summary} ({rel_prefix})", "gates": gates}


def _detect_dir_profile(dir_path: Path, rel_prefix: str) -> dict[str, Any] | None:
    if (dir_path / "package.json").is_file():
        return _build_subdir_js_profile(dir_path, rel_prefix) if rel_prefix else _build_js_profile(dir_path)
    if (dir_path / "pyproject.toml").is_file() or (dir_path / "requirements.txt").is_file():
        label = f"PYTHON ({rel_prefix})" if rel_prefix else "PYTHON"
        cmd = f"pytest {rel_prefix}" if rel_prefix else "pytest"
        gates = [{"name": f"Pytest Suite ({rel_prefix})", "command": cmd}] if rel_prefix else [{"name": "Test Naming Governance", "command": "python scripts/check-test-naming-governance.py"}, {"name": "Pytest Suite", "command": cmd}]
        return {"language": "python", "stackSummary": label, "gates": gates}
    non_js = _build_non_js_profile(dir_path)
    if non_js["language"] == "polyglot":
        return None
    return {**non_js, "stackSummary": f"{non_js['stackSummary']} ({rel_prefix})"} if rel_prefix else non_js


def _merge_polyglot_profiles(profiles: list[dict[str, Any]]) -> dict[str, Any]:
    seen: set[str] = set()
    merged: list[dict[str, str]] = []
    has_scoped_node = any(g["command"].startswith("npm --prefix ") for p in profiles for g in p["gates"])
    extra = [
        {"name": "Test Naming Governance", "command": "python scripts/check-test-naming-governance.py"},
        {"name": "Clean Code 22 Rules Scan", "command": "node scripts/scan-clean-code.mjs --changed --enforce-zero-rules"},
    ]
    for gate in [g for p in profiles for g in p["gates"]] + extra:
        if has_scoped_node and gate["command"] == "npm test":
            continue
        if gate["name"] not in seen:
            seen.add(gate["name"])
            merged.append(gate)
    return {"language": "polyglot", "stackSummary": " + ".join(p["stackSummary"] for p in profiles), "gates": merged}


def detect_project_stack(target_dir: Path) -> dict[str, Any]:
    detected: list[dict[str, Any]] = []
    root_profile = _detect_dir_profile(target_dir, "")
    if root_profile:
        detected.append(root_profile)
    for sub in MONOREPO_SUBDIRS:
        sub_dir = target_dir / sub
        if not sub_dir.is_dir():
            continue
        sub_profile = _detect_dir_profile(sub_dir, sub)
        if sub_profile:
            detected.append(sub_profile)
    if not detected:
        profile = {"language": "polyglot", "stackSummary": "POLYGLOT", "gates": [{"name": "Test Naming Governance", "command": "python scripts/check-test-naming-governance.py"}]}
    elif len(detected) == 1:
        profile = detected[0]
    else:
        profile = _merge_polyglot_profiles(detected)
    return {"projectName": target_dir.name, **profile, "testDomains": discover_test_domains(target_dir)}


def _verify_pinned_commit(clone_dir: Path, pinned_sha: str | None) -> bool:
    if not pinned_sha:
        return True
    if not PINNED_SHA_RE.match(pinned_sha):
        return False
    try:
        head = subprocess.run(["git", "rev-parse", "HEAD"], cwd=clone_dir, capture_output=True, text=True, shell=False, check=True).stdout.strip()
        if head.lower() == pinned_sha.lower():
            return True
        subprocess.run(["git", "fetch", "--depth", "1", "origin", pinned_sha], cwd=clone_dir, capture_output=True, timeout=GIT_CLONE_TIMEOUT_SECONDS, shell=False, check=True)
        subprocess.run(["git", "checkout", "--detach", pinned_sha], cwd=clone_dir, capture_output=True, shell=False, check=True)
        verified = subprocess.run(["git", "rev-parse", "HEAD"], cwd=clone_dir, capture_output=True, text=True, shell=False, check=True).stdout.strip()
        return verified.lower() == pinned_sha.lower()
    except Exception:
        return False


def _clone_verified_remote(upstream: dict[str, Any], offline: bool) -> tuple[Path | None, Path | None]:
    repo = upstream.get("repo")
    if not repo or offline:
        return None, None
    temp_dir = Path(tempfile.mkdtemp(prefix=f"aegis-{upstream.get('id', 'up')}-"))
    try:
        cmd = ["git", "-c", "http.lowSpeedLimit=1000", "-c", "http.lowSpeedTime=8", "clone", "--depth", "1", "--branch", upstream.get("branch") or "main", repo, str(temp_dir)]
        subprocess.run(cmd, capture_output=True, timeout=GIT_CLONE_TIMEOUT_SECONDS, shell=False, check=True)
        if not _verify_pinned_commit(temp_dir, upstream.get("pinnedCommit")):
            return None, temp_dir
        remote_sub = upstream.get("remoteSubdir")
        sub_dir = temp_dir / remote_sub if remote_sub else temp_dir
        return (sub_dir if sub_dir.exists() else None), temp_dir
    except Exception:
        return None, temp_dir


def _list_dir_names(folder: Path) -> set[str]:
    return {p.name for p in folder.iterdir() if p.is_dir()} if folder.is_dir() else set()


def collect_global_skill_names(global_cfg: Path | None = None) -> set[str]:
    cfg_root = global_cfg or (Path.home() / ".gemini" / "config")
    found = _list_dir_names(cfg_root / "skills")
    plugins = cfg_root / "plugins"
    if not plugins.is_dir():
        return found
    for plug in plugins.iterdir():
        found.update(_list_dir_names(plug / "skills"))
    return found


def _sync_single_skill_item(skill_name: str, ctx: dict[str, Any]) -> None:
    if ctx["skip_global"] and skill_name in ctx["global_names"]:
        return
    cand = ctx["source_base"] / skill_name
    single_root = ctx["source_base"] if (ctx["used_remote"] and (ctx["source_base"] / "SKILL.md").is_file()) else None
    src_skill = cand if cand.exists() else (single_root or (ctx["fallback_base"] / skill_name))
    if not src_skill.exists():
        return
    if ctx["used_remote"] and ctx["update_cache"]:
        copy_dir_recursive(src_skill, ctx["fallback_base"] / skill_name, ctx["upstream"])
    copy_dir_recursive(src_skill, ctx["target_skills_dir"] / skill_name, ctx["upstream"])


def sync_upstream_skills(upstream: dict[str, Any], target_skills_dir: Path, opts: dict[str, Any]) -> None:
    fallback_base = HARNESS_ROOT / str(upstream.get("fallbackDir") or "")
    remote_dir, temp_dir = _clone_verified_remote(upstream, bool(opts.get("offline")))
    try:
        ctx = {
            "source_base": remote_dir or fallback_base,
            "fallback_base": fallback_base,
            "used_remote": remote_dir is not None,
            "update_cache": bool(opts.get("updateCache")),
            "skip_global": bool(opts.get("skipGlobalDuplicates")),
            "global_names": opts.get("globalSkillNames") or set(),
            "upstream": upstream,
            "target_skills_dir": target_skills_dir,
        }
        for skill_name in upstream.get("skills") or []:
            _sync_single_skill_item(skill_name, ctx)
    finally:
        if temp_dir and temp_dir.exists():
            shutil.rmtree(temp_dir, ignore_errors=True)


def _copy_skill_child_dirs(src_dir: Path, dest_parent: Path) -> None:
    for child in src_dir.iterdir():
        if child.is_dir():
            copy_dir_recursive(child, dest_parent / child.name)


def _move_sub_skill_to_refs(target_skills_dir: Path, refs_dir: Path, sub_name: str) -> bool:
    src_dir = target_skills_dir / sub_name
    dest_md = refs_dir / f"{sub_name}.md"
    if not src_dir.is_dir():
        return dest_md.is_file()
    src_md = src_dir / "SKILL.md"
    if src_md.is_file():
        shutil.copy2(src_md, dest_md)
    _copy_skill_child_dirs(src_dir, refs_dir / sub_name)
    shutil.rmtree(src_dir, ignore_errors=True)
    return dest_md.is_file()


def _upsert_hub_index(hub_md: Path, heading: str, ref_names: list[str]) -> None:
    if not ref_names or not hub_md.is_file():
        return
    current = hub_md.read_text(encoding="utf-8")
    bullets = "\n".join(f"- `references/{name}.md`" for name in sorted(ref_names))
    block = f"<!-- AEGIS-HUB-INDEX:START -->\n## {heading}\n{bullets}\n<!-- AEGIS-HUB-INDEX:END -->"
    if "<!-- AEGIS-HUB-INDEX:START -->" in current:
        updated = re.sub(r"<!-- AEGIS-HUB-INDEX:START -->[\s\S]*?<!-- AEGIS-HUB-INDEX:END -->", lambda _: block, current)
    else:
        updated = f"{current.rstrip()}\n\n{block}\n"
    hub_md.write_text(updated, encoding="utf-8")


def consolidate_skill_hubs(target_skills_dir: Path) -> None:
    for retired in RETIRED_SKILLS:
        retired_dir = target_skills_dir / retired
        if retired_dir.exists():
            shutil.rmtree(retired_dir, ignore_errors=True)
    for hub_name, sub_skills in HUB_MAP.items():
        hub_dir = target_skills_dir / hub_name
        if not hub_dir.is_dir() or not sub_skills:
            continue
        refs_dir = hub_dir / "references"
        refs_dir.mkdir(parents=True, exist_ok=True)
        active = [sub for sub in sub_skills if _move_sub_skill_to_refs(target_skills_dir, refs_dir, sub)]
        _upsert_hub_index(hub_dir / "SKILL.md", "Sub-Skills Consolidadas (`references/`)", active)


def copy_template_scripts(target_dir: Path, force: bool = False) -> None:
    scripts_dest = target_dir / "scripts"
    copy_flat_files(HARNESS_ROOT / "templates" / "scripts", scripts_dest, force)
    copy_flat_files(HARNESS_ROOT / "templates" / "scripts-python", scripts_dest, force)
    scanner_src = HARNESS_ROOT / "skills" / "sovereign" / "clean-code-audit" / "scripts" / "scan-clean-code.mjs"
    copy_file_if_allowed(scanner_src, scripts_dest / "scan-clean-code.mjs", force)


def _write_hook_json(tpl_path: Path, dest_path: Path, force: bool, runtime: str) -> None:
    if not tpl_path.is_file() or (dest_path.exists() and not force):
        return
    raw = tpl_path.read_text(encoding="utf-8")
    if runtime == "python":
        escaped_py = PYTHON_HOOK_CMD.replace('"', '\\"')
        raw = re.sub(r'node -e \\"[^"]+\\"', lambda _: escaped_py, raw)
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    dest_path.write_text(raw, encoding="utf-8")


def install_docs_and_configs(target_dir: Path, stack: dict[str, Any], force: bool, runtime: str) -> None:
    cfg_dir = HARNESS_ROOT / "templates" / "configs"
    copy_file_if_allowed(cfg_dir / "ast-grep" / "sgconfig.yml", target_dir / "sgconfig.yml", force)
    copy_dir_recursive(cfg_dir / "ast-grep" / "rules", target_dir / "rules", {"force": force})
    if stack.get("language") in ("typescript", "javascript"):
        copy_file_if_allowed(cfg_dir / "knip.jsonc", target_dir / "knip.jsonc", force)
        copy_file_if_allowed(cfg_dir / ".dependency-cruiser.cjs", target_dir / ".dependency-cruiser.cjs", force)
    copy_file_if_allowed(cfg_dir / "repomix.config.json", target_dir / "repomix.config.json", force)

    agent_dir = target_dir / ".agent" if (target_dir / ".agent").exists() else target_dir / ".agents"
    copy_file_if_allowed(cfg_dir / "mcp-servers.template.json", agent_dir / "mcp-servers.template.json", force)
    _write_hook_json(HARNESS_ROOT / "templates" / "hooks.template.json", agent_dir / "hooks.json", force, runtime)
    copy_dir_recursive(HARNESS_ROOT / "templates" / "github", target_dir / ".github", {"force": force})

    docs_tpl = HARNESS_ROOT / "templates" / "docs"
    for tpl_name, dst_name in (("PRD.template.md", "PRD.md"), ("ARCHITECTURE.template.md", "ARCHITECTURE.md"), ("DIRETRIZES_DOMINIO.template.md", "DIRETRIZES_DOMINIO.md")):
        dst_doc = target_dir / "docs" / dst_name
        if not dst_doc.exists() or force:
            dst_doc.parent.mkdir(parents=True, exist_ok=True)
            dst_doc.write_text(render_template((docs_tpl / tpl_name).read_text(encoding="utf-8"), stack), encoding="utf-8")

    tm_tpl = HARNESS_ROOT / "templates" / "workspace" / "kb" / "THREAT_MODEL.template.md"
    tm_dst = target_dir / "workspace" / "kb" / "THREAT_MODEL.md"
    if tm_tpl.is_file() and (not tm_dst.exists() or force):
        tm_dst.parent.mkdir(parents=True, exist_ok=True)
        tm_dst.write_text(render_template(tm_tpl.read_text(encoding="utf-8"), stack), encoding="utf-8")


def _resolve_hooks_dir(target_dir: Path) -> Path | None:
    dot_git = target_dir / ".git"
    if not dot_git.exists():
        return None
    if dot_git.is_dir():
        return dot_git / "hooks"
    match = re.search(r"^gitdir:\s+(.+)$", dot_git.read_text(encoding="utf-8"), re.MULTILINE)
    if not match:
        return None
    resolved = (target_dir / match.group(1).strip()).resolve()
    norm = str(resolved).replace("\\", "/")
    norm_root = str(target_dir.resolve()).replace("\\", "/")
    if not norm.startswith(f"{norm_root}/") and "/.git/worktrees/" not in norm:
        return None
    return resolved / "hooks"


def install_git_pre_commit_hook(target_dir: Path, force: bool = False) -> None:
    hooks_dir = _resolve_hooks_dir(target_dir)
    if hooks_dir is None:
        return
    hooks_dir.mkdir(parents=True, exist_ok=True)
    hook_file = hooks_dir / "pre-commit"
    if hook_file.exists() and not force:
        return
    lines = [
        "#!/usr/bin/env sh",
        "# Aegis Harness — Pre-commit Dual-Runtime (GF-05 safe)",
        'if command -v node >/dev/null 2>&1 && [ -f "scripts/aegis-hook-guard.mjs" ]; then',
        "  exec node scripts/aegis-hook-guard.mjs --pre-commit",
        'elif command -v python >/dev/null 2>&1 && python --version >/dev/null 2>&1 && [ -f "scripts/aegis-hook-guard.py" ]; then',
        "  exec python scripts/aegis-hook-guard.py --pre-commit",
        'elif command -v python3 >/dev/null 2>&1 && python3 --version >/dev/null 2>&1 && [ -f "scripts/aegis-hook-guard.py" ]; then',
        "  exec python3 scripts/aegis-hook-guard.py --pre-commit",
        "else",
        '  echo "Aegis Pre-Commit: instale Node.js (>=20) ou Python (>=3.10)." >&2',
        "  exit 1",
        "fi",
        "",
    ]
    hook_file.write_text("\n".join(lines), encoding="utf-8", newline="\n")
    hook_file.chmod(0o755)


def _backfill_missing_gates(cfg_path: Path, stack: dict[str, Any]) -> None:
    try:
        existing = json.loads(cfg_path.read_text(encoding="utf-8"))
        if isinstance(existing, dict) and (not isinstance(existing.get("gates"), list) or len(existing["gates"]) == 0):
            cfg_path.write_text(json.dumps({**existing, "gates": stack["gates"]}, indent=2), encoding="utf-8")
    except Exception:
        pass


def _write_constitution_files(target_dir: Path, stack: dict[str, Any], force: bool, host: str, upgrade: bool = False) -> None:
    force_motor = force or upgrade
    agent_dir = target_dir / ".agent" if (target_dir / ".agent").exists() else target_dir / ".agents"
    copy_flat_files(HARNESS_ROOT / "templates" / "rules", agent_dir / "rules", force_motor, ".md")
    cfg_path = target_dir / "harness.config.json"
    if not cfg_path.exists() or force:
        payload = {
            "harness": "aegis-harness", "version": "2.0.0", "agentHost": host,
            "language": stack["language"], "stackSummary": stack["stackSummary"],
            "testDomains": stack["testDomains"], "blastRadius": {"securityPatterns": []},
            "gates": stack["gates"],
        }
        cfg_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    elif upgrade:
        _backfill_missing_gates(cfg_path, stack)
    agents_md = target_dir / "AGENTS.md"
    if not agents_md.exists() or force_motor:
        tpl = (HARNESS_ROOT / "templates" / "AGENTS.template.md").read_text(encoding="utf-8")
        agents_md.write_text(render_template(tpl, stack), encoding="utf-8")


def install_bridges_and_constitution(target_dir: Path, stack: dict[str, Any], opts: dict[str, Any], host: str) -> None:
    force = bool(opts["force"])
    upgrade = bool(opts.get("upgrade", False))
    force_motor = force or upgrade
    runtime = str(opts["runtime"])
    _write_constitution_files(target_dir, stack, force, host, upgrade)
    if host in ("claude", "all"):
        claude_dst = target_dir / "CLAUDE.md"
        claude_tpl = HARNESS_ROOT / "templates" / "CLAUDE.template.md"
        if claude_tpl.is_file() and (not claude_dst.exists() or force_motor):
            claude_dst.write_text(render_template(claude_tpl.read_text(encoding="utf-8"), stack), encoding="utf-8")
        copy_flat_files(HARNESS_ROOT / "templates" / "claude-agents", target_dir / ".claude" / "agents", force_motor, ".md")
        _write_hook_json(HARNESS_ROOT / "templates" / "claude-settings.template.json", target_dir / ".claude" / "settings.json", force_motor, runtime)
    if host in ("opencode", "all"):
        copy_flat_files(HARNESS_ROOT / "templates" / "opencode" / "plugins", target_dir / ".opencode" / "plugins", force_motor, ".mjs")
        copy_flat_files(HARNESS_ROOT / "templates" / "opencode" / "agents", target_dir / ".opencode" / "agents", force_motor, ".md")
    if host in ("kiro", "all"):
        copy_flat_files(HARNESS_ROOT / "templates" / "kiro" / "steering", target_dir / ".kiro" / "steering", force_motor, ".md")
    if host in ("cursor", "all"):
        _write_hook_json(HARNESS_ROOT / "templates" / "cursor" / "hooks.json", target_dir / ".cursor" / "hooks.json", force_motor, runtime)


def main(argv: list[str] | None = None) -> int:
    opts = parse_cli_options(argv)
    force_motor = bool(opts["force"]) or bool(opts.get("upgrade", False))
    target_dir: Path = opts["target"]
    host = detect_agent_host(target_dir, str(opts["agent"]))
    stack = detect_project_stack(target_dir)
    manifest = json.loads((HARNESS_ROOT / "sources.manifest.json").read_text(encoding="utf-8"))
    global_names = collect_global_skill_names()

    skills_root = target_dir / (".agent" if (target_dir / ".agent").exists() else ".agents") / "skills"
    skills_root.mkdir(parents=True, exist_ok=True)
    for upstream in manifest.get("upstreams") or []:
        sync_upstream_skills(upstream, skills_root, {**opts, "globalSkillNames": global_names})
    if not opts["allSkills"]:
        consolidate_skill_hubs(skills_root)

    copy_template_scripts(target_dir, force_motor)
    install_docs_and_configs(target_dir, stack, bool(opts["force"]), str(opts["runtime"]))
    install_bridges_and_constitution(target_dir, stack, opts, host)
    install_git_pre_commit_hook(target_dir, force_motor)
    cli_print(f"🎉 [Aegis Harness v2.1 Python | host={host} | stack={stack['language']}] {'Upgrade do motor concluído' if opts.get('upgrade') else 'Instalação concluída'} em {target_dir}!")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

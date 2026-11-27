import sys
from pathlib import Path

def check_lockfile_sync(root_dir: Path) -> tuple[bool, list[str]]:
    errors = []
    
    # Python
    pyproject = root_dir / "pyproject.toml"
    uv_lock = root_dir / "uv.lock"
    requirements = root_dir / "requirements.txt"
    if pyproject.exists() and not uv_lock.exists():
        errors.append("[LOCKFILE] pyproject.toml existe mas uv.lock não foi gerado/commitado.")
    if uv_lock.exists() and pyproject.exists():
        if pyproject.stat().st_mtime > uv_lock.stat().st_mtime:
            errors.append("[LOCKFILE] uv.lock desatualizado em relação a pyproject.toml (Regra 1.13).")
            
    # Composer (PHP)
    composer_json = root_dir / "composer.json"
    composer_lock = root_dir / "composer.lock"
    if composer_json.exists() and composer_lock.exists():
        if composer_json.stat().st_mtime > composer_lock.stat().st_mtime:
            errors.append("[LOCKFILE] composer.lock desatualizado em relação a composer.json.")

    return len(errors) == 0, errors

def main() -> int:
    root = Path.cwd()
    ok, errors = check_lockfile_sync(root)
    if not ok:
        for err in errors:
            sys.stderr.write(f"{err}\n")
        return 1
    sys.stdout.write("OK - Lockfiles sincronizados.\n")
    return 0

if __name__ == "__main__":
    sys.exit(main())
"""Run server/.importlinter (import-linter) on Picky's flat server/ layout.

    import_contract.py <worktree>      exit 0 = contracts kept

grimp only graphs packages, and server/ is ~200 top-level modules. So: build a temp dir where each server/X.py is
symlinked as X/__init__.py (one-file package; `import X` resolves the same) and eval/ is linked as is, fill
root_packages with every module, expand fnmatch patterns like test_* in the contract's module lists, then run the
stock lint-imports CLI on that config. Runs from the separate lint venv (never the live one).
"""
import configparser
import fnmatch
import os
import subprocess
import sys
import tempfile
from pathlib import Path

LISTS = ("source_modules", "forbidden_modules")


def main() -> int:
    server = Path(sys.argv[1] if len(sys.argv) > 1 else ".").resolve() / "server"
    mods = sorted(p.stem for p in server.glob("*.py")) + ["eval"]
    cfg = configparser.ConfigParser(inline_comment_prefixes=None)
    cfg.read(server / ".importlinter")
    cfg["importlinter"]["root_packages"] = "\n" + "\n".join(mods)
    for sec in cfg.sections():
        for key in LISTS:
            if key in cfg[sec]:
                out = []
                for item in cfg[sec][key].split():
                    out += sorted(fnmatch.filter(mods, item)) if any(c in item for c in "*?[") else [item]
                cfg[sec][key] = "\n" + "\n".join(out)
    with tempfile.TemporaryDirectory(prefix="picky-imports-") as tmp:
        pkgs = Path(tmp) / "pkgs"
        pkgs.mkdir()
        for m in mods[:-1]:
            (pkgs / m).mkdir()
            (pkgs / m / "__init__.py").symlink_to(server / f"{m}.py")
        (pkgs / "eval").symlink_to(server / "eval")
        ini = Path(tmp) / "importlinter.ini"
        with open(ini, "w") as f:
            cfg.write(f)
        lint = Path(sys.executable).parent / "lint-imports"
        env = dict(os.environ, PYTHONPATH=str(pkgs))
        return subprocess.run([str(lint), str(ini), "--no-cache"], cwd=pkgs, env=env).returncode


if __name__ == "__main__":
    sys.exit(main())

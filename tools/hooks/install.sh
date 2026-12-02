#!/bin/sh
# Link tools/hooks/pre-commit into this clone's shared hooks dir (covers every worktree). No global core.hooksPath.
set -e
TOP=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
HOOKS="$(git -C "$TOP" rev-parse --path-format=absolute --git-common-dir)/hooks"
mkdir -p "$HOOKS"
if [ -e "$HOOKS/pre-commit" ] && [ ! -L "$HOOKS/pre-commit" ]; then
  echo "install: $HOOKS/pre-commit exists and isn't our link; left alone" >&2; exit 1
fi
ln -sfn "$TOP/tools/hooks/pre-commit" "$HOOKS/pre-commit"
echo "installed: $HOOKS/pre-commit -> $TOP/tools/hooks/pre-commit"

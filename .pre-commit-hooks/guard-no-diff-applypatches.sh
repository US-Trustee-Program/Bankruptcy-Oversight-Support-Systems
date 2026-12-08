#!/usr/bin/env bash
# Pre-commit hook: block any call into the `diff` package's applyPatches()
# while SNYK-JS-DIFF-24169313 is unpatched.
#
# applyPatches() (diff@4.0.4, all versions per Snyk) has an Uncontrolled
# Recursion bug (CVE-2026-147505): a multi-file patch with thousands of
# sections recurses synchronously without bound and crashes the process with
# a RangeError. No fixed version is published yet (the jsdiff fix landed on
# master, kpdecker/jsdiff#740, but hasn't been released).
#
# It's ignored in .snyk as unreachable: `diff` only reaches CAMS transitively
# via ts-node@10.9.2 (a devDependency of common/ and test/e2e/ that nothing
# in this repo actually invokes), and ts-node itself only ever calls
# diff.diffLines (ts-node/dist/repl.js, REPL-only), never applyPatches.
#
# This hook is the backstop that keeps that "unreachable" claim true: it
# scans every tracked JS/TS source file (not just the ones changed in this
# commit — a new caller could be added right next to an existing `diff`
# import this hook already cleared) for a combination of an import from
# `diff` and a call to applyPatches(.
#
# REMOVE THIS HOOK (and its .pre-commit-config.yaml entry, and the
# SNYK-JS-DIFF-24169313 entry in .snyk) once a fixed `diff` version is
# released and adopted.
set -euo pipefail

REPO_ROOT="$(git rev-parse --show-toplevel)"
cd "$REPO_ROOT"

violations=()
while IFS= read -r file; do
  # Check the STAGED (index) content, not the working-tree file on disk --
  # otherwise a vulnerable version staged with `git add` and then edited (but
  # not re-staged) in the working tree would pass this check while the
  # vulnerable version is what actually gets committed.
  content="$(git show ":$file" 2>/dev/null)" || continue
  if grep -qE "from ['\"]diff['\"]|require\(['\"]diff['\"]\)" <<<"$content" \
    && grep -qE "\bapplyPatches\s*\(" <<<"$content"; then
    violations+=("$file")
  fi
done < <(git ls-files -- '*.ts' '*.tsx' '*.mts' '*.cts' '*.js' '*.jsx' '*.mjs' '*.cjs' | grep -v '/node_modules/')

if [[ ${#violations[@]} -gt 0 ]]; then
  echo "ERROR: found a call to diff's applyPatches() in:" >&2
  for file in "${violations[@]}"; do
    echo "  - $file" >&2
  done
  echo >&2
  echo "applyPatches() has an unpatched Uncontrolled Recursion bug" >&2
  echo "(SNYK-JS-DIFF-24169313 / CVE-2026-147505) -- a crafted multi-file" >&2
  echo "patch can crash the process via stack-exhausting recursion. No fixed" >&2
  echo "diff version exists yet." >&2
  echo "See the comment at the top of this hook before adding this call." >&2
  exit 1
fi

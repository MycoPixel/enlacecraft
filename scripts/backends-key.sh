#!/usr/bin/env bash
# Prints the identity of a frozen-Python-backend build: a short hash of every
# tracked file under python/.
#
# Used as the tag of the "backends" release (`backends-<key>`) so that a set of
# prebuilt backends is reused until something that can affect the freeze
# changes. "Tracked" matters: python/*/dist, build/, venv/ and __pycache__ are
# gitignored build output and must not make the key drift between runs.
#
# Run from anywhere in the repo:
#     bash scripts/backends-key.sh
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

# -z / sort -z keep file names with spaces or newlines from reordering the
# hash. xargs may invoke sha256sum more than once, but it preserves argument
# order, so the combined output is still deterministic.
git ls-files -z -- python \
  | sort -z \
  | xargs -0 sha256sum \
  | sha256sum \
  | cut -c1-12

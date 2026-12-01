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
#
# LC_ALL=C is load-bearing. sort collates by the current locale, and
# en_US.UTF-8 orders "python/iupac_..." before "python/NMRGraph/..." while C
# orders the uppercase N first. Without this the same commit produced
# backends-a7dfa66ded3a on a developer machine and backends-d9dbfd8e584d on
# the runner, so the installer workflow never found the release the publish
# workflow created.
LC_ALL=C git ls-files -z -- python \
  | LC_ALL=C sort -z \
  | xargs -0 sha256sum \
  | sha256sum \
  | cut -c1-12

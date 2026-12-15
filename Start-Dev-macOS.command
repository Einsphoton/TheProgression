#!/bin/bash

# Finder may start Terminal without the Homebrew paths from an interactive shell.
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"

if ! command -v node >/dev/null 2>&1; then
  echo "[dev] Install Node.js 22 with npm, then run this launcher again." >&2
  exit 1
fi

exec node "$(dirname "$0")/start-dev.cjs"

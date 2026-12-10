#!/bin/sh
set -eu
if ! command -v deno >/dev/null 2>&1; then
  echo 'Deno 2 is required. Install Deno and retry.' >&2
  exit 1
fi
exec deno run -A "$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)/install-core.ts" "$@"

#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
export PYTHONDONTWRITEBYTECODE=1
unset AUTH_PASSWORD VNC_PASSWORD GL_TEST_OPEN GL_REQUIRE_AUTH DOCKER_MODE VNC_PORT
for f in *.js tests/*.test.js; do node --check "$f"; done
node --test tests/*.test.js
if [ "${1:-}" = "--node-only" ]; then exit 0; fi
for f in tests/*.py; do
  echo "运行 $f"
  python3 "$f"
done

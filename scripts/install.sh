#!/usr/bin/env bash
# Installs the dependencies. `@opencals/admin-sdk` normally comes from npm through the lockfile (`npm ci`). To use an
# unpublished build of it, set ADMIN_SDK_TARBALL to the file `npm pack` made; package.json and the lockfile stay as
# they are.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ -n "${ADMIN_SDK_TARBALL:-}" ]; then
	npm install --no-save --no-audit --no-fund "$ADMIN_SDK_TARBALL"
else
	npm ci --no-audit --no-fund
fi

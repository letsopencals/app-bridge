#!/usr/bin/env bash
# Builds both packages and installs the tarballs into another checkout, to try unreleased work there:
#   scripts/pack-into.sh <consumer>
# The consumer's package.json and lockfile are not changed; its next plain `npm install` puts the npm versions back.
# With ADMIN_SDK_TARBALL set, that build of @opencals/admin-sdk is installed too.
set -euo pipefail
consumer=$(cd "${1:?usage: $0 <consumer>}" && pwd)
scripts=$(cd "$(dirname "$0")" && pwd)

if [ ! -f "$consumer/package.json" ]; then
	echo "$consumer has no package.json" >&2
	exit 1
fi

tarballs=$(mktemp -d)
trap 'rm -rf "$tarballs"' EXIT

"$scripts/pack.sh" "$tarballs"

if [ -n "${ADMIN_SDK_TARBALL:-}" ]; then
	cp "$ADMIN_SDK_TARBALL" "$tarballs/"
fi

cd "$consumer"
npm install --no-save --no-audit --no-fund "$tarballs"/*.tgz
npm ls @opencals/app-bridge @opencals/app-bridge-next || {
	echo "The packages are installed, but the versions $consumer asks for don't match them (see above)." >&2
	exit 1
}

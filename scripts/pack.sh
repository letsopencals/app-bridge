#!/usr/bin/env bash
# Builds and packs both packages into a folder: scripts/pack.sh <output-folder>
set -euo pipefail
mkdir -p "${1:?usage: $0 <output-folder>}"
output=$(cd "$1" && pwd)
cd "$(dirname "$0")/.."

# Each package's prepack script builds it. app-bridge goes first: app-bridge-next is compiled against its output.
npm pack --silent -w packages/app-bridge --pack-destination "$output"
npm pack --silent -w packages/app-bridge-next --pack-destination "$output"

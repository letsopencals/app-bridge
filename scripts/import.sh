#!/usr/bin/env bash
# Replaces the source of both packages with the source at the given refs of two local checkouts:
#   scripts/import.sh <app-bridge-checkout> <ref> <app-bridge-next-checkout> <ref>
# Only the paths listed below are replaced. Manifests, READMEs, changelogs and repository config belong to this
# repository and are never touched. Review the result with `git diff` and commit it yourself.
set -euo pipefail

if [ $# -ne 4 ]; then
	echo "usage: $0 <app-bridge-checkout> <ref> <app-bridge-next-checkout> <ref>" >&2
	exit 2
fi

caller_dir=$PWD
root=$(cd "$(dirname "$0")/.." && pwd)

if [ -n "$(git -C "$root" status --porcelain)" ]; then
	echo "The working tree has changes. Commit or remove them first, so the import is the only difference." >&2
	exit 1
fi

staging=$(mktemp -d)
trap 'rm -rf "$staging"' EXIT

# Extracts one package's listed paths into the staging folder, so a wrong ref fails before anything is replaced.
extract() {
	local package=$1 checkout=$2 ref=$3 commit
	shift 3
	checkout=$(cd "$caller_dir" && cd "$checkout" && pwd)
	commit=$(git -C "$checkout" rev-parse --verify "$ref^{commit}")
	git -C "$checkout" archive --format=tar "$commit" "${@/#/packages/$package/}" >"$staging/$package.tar"
	tar -xf "$staging/$package.tar" -C "$staging"
	echo "$package: $commit"
}

replace() {
	local package=$1 path
	shift
	for path in "$@"; do
		rm -rf "$root/packages/$package/$path"
		cp -R "$staging/packages/$package/$path" "$root/packages/$package/$path"
	done
}

app_bridge_paths=(src test scripts tsconfig.json tsdown.config.ts)
app_bridge_next_paths=(src test tsconfig.json tsdown.config.ts)

extract app-bridge "$1" "$2" "${app_bridge_paths[@]}"
extract app-bridge-next "$3" "$4" "${app_bridge_next_paths[@]}"
replace app-bridge "${app_bridge_paths[@]}"
replace app-bridge-next "${app_bridge_next_paths[@]}"

if [ -z "$(git -C "$root" status --porcelain)" ]; then
	echo "Nothing changed."
else
	git -C "$root" status --short | head -20
	echo "Imported. These commits are private: don't write them into a commit message."
fi

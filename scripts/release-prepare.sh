#!/bin/sh
# Bumps the version on develop, before the develop → main pull request:
#   npm run release:prepare [patch|minor|major]   (default: patch)
# It updates package.json and package-lock.json and commits them as
# "v<version>". The release itself is made by .github/workflows/release.yml
# when the pull request is merged.
set -eu

fail() {
  echo "release:prepare: $1" >&2
  exit 1
}

bump=${1:-patch}
case $bump in
  patch | minor | major) ;;
  *) fail "unknown bump \"$bump\"; use patch, minor or major." ;;
esac

branch=$(git branch --show-current)
[ "$branch" = develop ] || fail "run it on develop, not on ${branch:-a detached HEAD}."

# Untracked files may stay (a draft of the release notes, say): only the two
# package files are committed.
[ -z "$(git status --porcelain --untracked-files=no)" ] ||
  fail "commit or stash your changes first."

npm version "$bump" --no-git-tag-version >/dev/null
version=$(node -p 'require("./package.json").version')
git add package.json package-lock.json
git commit -q -m "v$version"

echo "Version $version committed on develop. Next: push develop and open a"
echo "pull request to main, its title the release's subtitle and its"
echo "description the release notes."

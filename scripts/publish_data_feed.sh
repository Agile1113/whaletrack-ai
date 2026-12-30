#!/usr/bin/env bash
set -euo pipefail

if [[ -z "${GITHUB_REPOSITORY:-}" ]]; then
  echo "GITHUB_REPOSITORY must be set to owner/repository." >&2
  exit 2
fi
if [[ -z "${GH_TOKEN:-}" ]]; then
  echo "GH_TOKEN is required to publish the data-feed branch." >&2
  exit 2
fi
if [[ ! -f data/manifest.json || ! -d data/feed-staging ]]; then
  echo "Build data/manifest.json and data/feed-staging before publishing." >&2
  exit 2
fi

temporary_directory="$(mktemp -d)"
trap 'rm -rf "$temporary_directory"' EXIT
mkdir -p "$temporary_directory/data"
cp data/manifest.json "$temporary_directory/data/manifest.json"
cp data/feed-staging/* "$temporary_directory/data/"

for expected in \
  whaletrack-data13f.json \
  whaletrack-funds.json \
  whaletrack-prices.json \
  whaletrack.db.gz
do
  if [[ ! -s "$temporary_directory/data/$expected" ]]; then
    echo "Missing required feed payload: $expected" >&2
    exit 2
  fi
done

git -C "$temporary_directory" init --initial-branch=data-feed
git -C "$temporary_directory" config user.name "github-actions[bot]"
git -C "$temporary_directory" config user.email "41898282+github-actions[bot]@users.noreply.github.com"
git -C "$temporary_directory" add data
git -C "$temporary_directory" commit -m "Publish WhaleTrack data snapshot"

GH_TOKEN="$GH_TOKEN" gh auth setup-git
git -C "$temporary_directory" remote add origin \
  "${GITHUB_SERVER_URL:-https://github.com}/${GITHUB_REPOSITORY}.git"
git -C "$temporary_directory" push --force origin HEAD:data-feed
echo "Published one current snapshot commit to ${GITHUB_REPOSITORY}:data-feed."

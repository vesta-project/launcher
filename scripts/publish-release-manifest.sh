#!/usr/bin/env bash
set -euo pipefail

version=${1:?release version required}
attempt=${2:?original publication attempt required}
release_id=${3:?published GitHub release ID required}
checksum=${4:?manifest SHA-256 required}
if [[ ! "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-(alpha|beta)\.[0-9]+)?$ \
   || ! "$attempt" =~ ^${GITHUB_SHA:?}-${GITHUB_RUN_ID:?}-[1-9][0-9]*$ \
   || ! "$release_id" =~ ^[0-9]+$ || ! "$checksum" =~ ^[a-f0-9]{64}$ ]]; then
  echo "Invalid release publication checkpoint" >&2
  exit 1
fi

repository=${GITHUB_REPOSITORY:?}
published=$(gh api "repos/$repository/releases/$release_id" \
  --jq 'select(.draft == false and .published_at != null) | .tag_name')
if [[ "$published" != "v$version" ]]; then
  echo "The checkpoint does not identify the published release" >&2
  exit 1
fi

# An earlier run can be retried after a newer one has published. In that case
# preserve the updater pointer for the newest published launcher release.
newest=$(gh api --paginate "repos/$repository/releases" \
  --jq '.[] | select(.draft == false and .published_at != null and (.tag_name | test("^v[0-9]+\\.[0-9]+\\.[0-9]+(-(alpha|beta)\\.[0-9]+)?$"))) | [.published_at, .id] | @tsv' \
  | LC_ALL=C sort -k1,1 -k2,2n | tail -n 1 | cut -f2)
if [[ ! "$newest" =~ ^[0-9]+$ ]]; then
  echo "Could not determine the newest published launcher release" >&2
  exit 1
fi
if [[ "$newest" != "$release_id" ]]; then
  echo "A newer GitHub release already supersedes this attempt"
  exit 0
fi

endpoint=https://b30108be91a7d16a9ae5d6c87838cec0.r2.cloudflarestorage.com
base=s3://vesta-project/launcher/releases
aws s3 cp "$base/$version/$attempt/updater.json" updater-checkpoint.json \
  --region auto --endpoint-url "$endpoint"
printf '%s  updater-checkpoint.json\n' "$checksum" | sha256sum --check --status
aws s3 cp updater-checkpoint.json "$base/latest.json" \
  --region auto --endpoint-url "$endpoint"

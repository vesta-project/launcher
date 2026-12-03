#!/usr/bin/env bash
set -euo pipefail

input=${1:?artifact directory required}
attempt=${2:?build attempt required}
destination=${3:?output directory required}

mkdir -- "$destination"
shopt -s nullglob
for target in x86_64-pc-windows-msvc aarch64-pc-windows-msvc \
  x86_64-apple-darwin aarch64-apple-darwin \
  x86_64-unknown-linux-gnu aarch64-unknown-linux-gnu; do
  files=("$input/build-artifacts-$attempt-$target"/*)
  if (( ${#files[@]} == 0 )); then
    echo "Missing artifacts for $target in attempt $attempt; rerun all jobs" >&2
    exit 1
  fi
  for file in "${files[@]}"; do
    name=${file##*/}
    if [[ ! -f "$file" || -e "$destination/$name" ]]; then
      echo "Invalid or duplicate artifact: $name" >&2
      exit 1
    fi
    cp -- "$file" "$destination/$name"
  done
done

#!/usr/bin/env bash
set -euo pipefail

target=${1:?target required}
version=${2:?version required}
bundle=${3:?bundle directory required}
destination=${4:?destination required}
case "$target" in
  x86_64-pc-windows-msvc) os=windows; arch=x64 ;;
  aarch64-pc-windows-msvc) os=windows; arch=arm64 ;;
  x86_64-apple-darwin) os=macos; arch=x64 ;;
  aarch64-apple-darwin) os=macos; arch=aarch64 ;;
  x86_64-unknown-linux-gnu) os=linux; arch=x86_64; deb_arch=amd64 ;;
  aarch64-unknown-linux-gnu) os=linux; arch=aarch64; deb_arch=arm64 ;;
  *) echo "Unsupported release target: $target" >&2; exit 1 ;;
esac
if [[ ! "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-(alpha|beta)\.[0-9]+)?$ ]]; then
  echo "Invalid release version" >&2
  exit 1
fi

mkdir -- "$destination"
# Tauri writes installers and signatures directly in each bundle type directory.
# Nested files include tools such as linuxdeploy's own AppImages.
find "$bundle" -mindepth 2 -maxdepth 2 -type f -print0 | while IFS= read -r -d '' file; do
  base=${file##*/}
  sidecar=
  if [[ "$base" == *.sig ]]; then
    sidecar=.sig
    base=${base%.sig}
  fi
  case "$os:$base" in
    windows:*.msi) name="Vesta_Launcher_${version}_$arch.msi" ;;
    windows:*.msi.zip) name="Vesta_Launcher_${version}_$arch.msi.zip" ;;
    windows:*setup.exe) name="Vesta_Launcher_${version}_$arch-setup.exe" ;;
    macos:*.dmg) name="Vesta_Launcher_${version}_$arch.dmg" ;;
    macos:*.app.tar.gz) name="Vesta_Launcher_${version}_$arch.app.tar.gz" ;;
    linux:*.AppImage) name="Vesta_Launcher_${version}_$arch.AppImage" ;;
    linux:*.AppImage.tar.gz) name="Vesta_Launcher_${version}_$arch.AppImage.tar.gz" ;;
    linux:*.deb) name="vesta-launcher_${version}_$deb_arch.deb" ;;
    linux:*.rpm) name="vesta-launcher-${version}-1.$arch.rpm" ;;
    *) continue ;;
  esac
  output="$destination/$name$sidecar"
  if [[ -e "$output" ]]; then
    echo "Duplicate release artifact: $name$sidecar" >&2
    exit 1
  fi
  cp -- "$file" "$output"
done
shopt -s nullglob
outputs=("$destination"/*)
if (( ${#outputs[@]} == 0 )); then
  echo "No release artifacts were staged for $target" >&2
  exit 1
fi

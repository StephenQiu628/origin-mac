#!/bin/bash
# Verify the actual packaged application, not only its Mach-O linker signature.
set -euo pipefail
artifact="${1:?Usage: bash scripts/verify-macos-bundle.sh path/to/app-or-dmg}"
mount_dir=""
cleanup() {
  if [[ -n "$mount_dir" ]]; then
    hdiutil detach "$mount_dir" -quiet || true
    rmdir "$mount_dir" || true
  fi
}
trap cleanup EXIT
if [[ "$artifact" == *.dmg ]]; then
  hdiutil verify "$artifact"
  mount_dir="$(mktemp -d "${TMPDIR:-/tmp}/originmac-verify.XXXXXX")"
  hdiutil attach "$artifact" -readonly -nobrowse -mountpoint "$mount_dir" -quiet
  apps=("$mount_dir"/*.app)
  [[ ${#apps[@]} -eq 1 && -d "${apps[0]}" ]] || { echo 'Expected one application in the DMG' >&2; exit 1; }
  app="${apps[0]}"
else
  app="$artifact"
fi
[[ -d "$app/Contents" ]] || { echo 'Not an application bundle' >&2; exit 1; }
plutil -lint "$app/Contents/Info.plist"
codesign --verify --deep --strict --verbose=2 "$app"
codesign --display --verbose=2 "$app" 2>&1
executable=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$app/Contents/Info.plist")
file "$app/Contents/MacOS/$executable"
echo 'Bundle integrity verified. Ad-hoc signing is not Apple notarization.'

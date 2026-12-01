#!/usr/bin/env bash
# Builds EnlaceCraft-ONLYOFFICE.plugin from a production build of the app.
#
# The result is a zip with config.json at its root, the wrapper files beside
# it, and the whole built app under web/. ONLYOFFICE installs it offline:
# nothing here is hosted anywhere.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/.." && pwd)"
out="$here/EnlaceCraft-ONLYOFFICE.plugin"

cd "$root"
npm run build

rm -rf "$here/web"
cp -R "$root/dist" "$here/web"

# The plugin is loaded from inside ONLYOFFICE, not from a web server: a
# service worker there would cache an old copy of the editor and never be
# updatable, so the packaged copy drops the PWA bits entirely.
rm -f "$here/web/sw.js" "$here/web"/workbox-*.js "$here/web/registerSW.js" "$here/web/manifest.webmanifest"
sed -i '/vite-plugin-pwa:register-sw/d; /rel="manifest"/d' "$here/web/index.html"

# The editor loads ./assets/... relative to web/index.html; assert that the
# relative base survived, because an absolute base makes the plugin blank.
if grep -q 'src="/assets/' "$here/web/index.html"; then
  echo "error: dist/index.html uses absolute /assets/ paths; check vite.config.ts base" >&2
  exit 1
fi

# ONLYOFFICE expects a small menu icon and, for HiDPI screens, scale variants
# (100/125/150/175/200%). The source icon is 512x512, which works but is
# needlessly heavy; resize it when an image tool is available and fall back to
# the source file otherwise.
mkdir -p "$here/resources/img"
resize_icon() {
  local size="$1" dest="$2"
  if command -v magick >/dev/null 2>&1; then
    magick "$root/build/icon.png" -resize "${size}x${size}" "$dest"
  elif command -v convert >/dev/null 2>&1; then
    convert "$root/build/icon.png" -resize "${size}x${size}" "$dest"
  elif python3 -c 'import PIL' >/dev/null 2>&1; then
    python3 - "$root/build/icon.png" "$size" "$dest" <<'PY'
import sys
from PIL import Image
src, size, dest = sys.argv[1], int(sys.argv[2]), sys.argv[3]
Image.open(src).convert("RGBA").resize((size, size), Image.LANCZOS).save(dest, "PNG")
PY
  else
    cp "$root/build/icon.png" "$dest"
  fi
}
resize_icon 32 "$here/resources/img/icon.png"
resize_icon 40 "$here/resources/img/icon@1.25x.png"
resize_icon 48 "$here/resources/img/icon@1.5x.png"
resize_icon 56 "$here/resources/img/icon@1.75x.png"
resize_icon 64 "$here/resources/img/icon@2x.png"

# Validate before spending time zipping: an invalid config.json installs
# silently and then shows nothing in ONLYOFFICE's Plugins tab.
node "$here/check-config.mjs" --built

rm -f "$out"
cd "$here"
zip -q -r "$out" config.json index.html bridge.js insert.js plugin.js resources web

# And validate the artifact itself: ONLYOFFICE only sees the zip root, so a
# nested top-level folder is the classic "installed but no icon" failure.
node "$here/check-config.mjs" --built --zip "$out"

echo "built $out"

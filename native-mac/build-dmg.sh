#!/usr/bin/env bash
set -euo pipefail

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "[ERREUR] Ce script doit etre execute sur macOS (Darwin)." >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
APP_VERSION="$(node -p "require('${ROOT_DIR}/package.json').version")"
APP_NAME="Echo Gestion"

SKIP_WEB_BUILD="${SKIP_WEB_BUILD:-0}"
for arg in "$@"; do
  if [[ "$arg" == "--skip-web-build" ]]; then
    SKIP_WEB_BUILD="1"
  fi
done

BUILD_DIR="${SCRIPT_DIR}/build"
BIN_DIR="${SCRIPT_DIR}/bin"
APP_BUNDLE="${BIN_DIR}/${APP_NAME}.app"
DMG_STAGING="${BUILD_DIR}/dmg-staging"
OUT_RELEASE="${ROOT_DIR}/release"
DMG_PATH="${OUT_RELEASE}/${APP_NAME} ${APP_VERSION}.dmg"

echo "=== Echo Gestion macOS Native Build v${APP_VERSION} ==="

if [[ "${SKIP_WEB_BUILD}" != "1" ]] || [[ ! -f "${ROOT_DIR}/dist/index.html" ]]; then
  echo "[1/5] Build du frontend web (dist/)..."
  (cd "${ROOT_DIR}" && npm run build)
else
  echo "[1/5] Frontend dist/ existant reutilise (--skip-web-build)."
fi

rm -rf "${BUILD_DIR}" "${APP_BUNDLE}"
mkdir -p "${BUILD_DIR}" "${APP_BUNDLE}/Contents/MacOS" "${APP_BUNDLE}/Contents/Resources/www" "${OUT_RELEASE}"

echo "[2/5] Generation de l'icone macOS (.icns)..."
ICON_SRC="${ROOT_DIR}/assets/icon_source.png"
if [[ ! -f "${ICON_SRC}" ]]; then
  ICON_SRC="${ROOT_DIR}/assets/icon.png"
fi

ICONSET_DIR="${BUILD_DIR}/AppIcon.iconset"
mkdir -p "${ICONSET_DIR}"
sips -z 16 16     "${ICON_SRC}" --out "${ICONSET_DIR}/icon_16x16.png" >/dev/null
sips -z 32 32     "${ICON_SRC}" --out "${ICONSET_DIR}/icon_16x16@2x.png" >/dev/null
sips -z 32 32     "${ICON_SRC}" --out "${ICONSET_DIR}/icon_32x32.png" >/dev/null
sips -z 64 64     "${ICON_SRC}" --out "${ICONSET_DIR}/icon_32x32@2x.png" >/dev/null
sips -z 128 128   "${ICON_SRC}" --out "${ICONSET_DIR}/icon_128x128.png" >/dev/null
sips -z 256 256   "${ICON_SRC}" --out "${ICONSET_DIR}/icon_128x128@2x.png" >/dev/null
sips -z 256 256   "${ICON_SRC}" --out "${ICONSET_DIR}/icon_256x256.png" >/dev/null
sips -z 512 512   "${ICON_SRC}" --out "${ICONSET_DIR}/icon_256x256@2x.png" >/dev/null
sips -z 512 512   "${ICON_SRC}" --out "${ICONSET_DIR}/icon_512x512.png" >/dev/null
sips -z 1024 1024 "${ICON_SRC}" --out "${ICONSET_DIR}/icon_512x512@2x.png" >/dev/null
iconutil -c icns "${ICONSET_DIR}" -o "${APP_BUNDLE}/Contents/Resources/AppIcon.icns"

echo "[3/5] Copie du bundle web offline (Resources/www) et Info.plist..."
cp -R "${ROOT_DIR}/dist/." "${APP_BUNDLE}/Contents/Resources/www/"
sed "s/@APP_VERSION@/${APP_VERSION}/g" "${SCRIPT_DIR}/resources/Info.plist.in" > "${APP_BUNDLE}/Contents/Info.plist"
printf "APPL????" > "${APP_BUNDLE}/Contents/PkgInfo"

echo "[4/5] Compilation Objective-C++20 Universal (arm64 + x86_64)..."
clang++ \
  -std=c++20 \
  -O2 \
  -Wall \
  -Wextra \
  -fobjc-arc \
  -mmacosx-version-min=12.0 \
  -arch arm64 \
  -arch x86_64 \
  -DECHO_APP_VERSION="\"${APP_VERSION}\"" \
  "${SCRIPT_DIR}/src/main.mm" \
  -framework Cocoa \
  -framework WebKit \
  -framework UserNotifications \
  -o "${APP_BUNDLE}/Contents/MacOS/${APP_NAME}"

SIGN_IDENTITY="${APPLE_SIGN_IDENTITY:--}"
echo "[4b/5] Signature du bundle (.app) avec identite: ${SIGN_IDENTITY}..."
codesign --force --deep --sign "${SIGN_IDENTITY}" "${APP_BUNDLE}"

echo "[5/5] Creation de l'image disque installateur (.dmg)..."
rm -rf "${DMG_STAGING}" "${DMG_PATH}"
mkdir -p "${DMG_STAGING}"
cp -R "${APP_BUNDLE}" "${DMG_STAGING}/"
ln -s /Applications "${DMG_STAGING}/Applications"

hdiutil create \
  -volname "${APP_NAME} ${APP_VERSION}" \
  -srcfolder "${DMG_STAGING}" \
  -ov \
  -format UDZO \
  -imagekey zlib-level=9 \
  "${DMG_PATH}"

if [[ -n "${APPLE_SIGN_IDENTITY:-}" ]] && [[ "${APPLE_SIGN_IDENTITY}" != "-" ]]; then
  codesign --force --sign "${APPLE_SIGN_IDENTITY}" "${DMG_PATH}"
fi

echo ""
echo "[OK] Application macOS prete : ${APP_BUNDLE}"
echo "[OK] Setup DMG macOS pret   : ${DMG_PATH}"
ls -lh "${DMG_PATH}"

#!/bin/sh
# Builds a self-contained macOS `Larpcord Installer.app` bundle and `LarpcordInstaller-macos-universal.dmg`.
set -eu

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIST="$ROOT/dist"
APP="$DIST/Larpcord Installer.app"
DMG="$DIST/LarpcordInstaller-macos-universal.dmg"

VERSION="$(awk -F'"' '/^\[workspace\.package\]/{in_pkg=1; next} /^\[/{in_pkg=0} in_pkg && /^version[[:space:]]*=/{print $2; exit}' "$ROOT/Cargo.toml")"
if [ -z "$VERSION" ]; then
  echo "Failed to read workspace version from $ROOT/Cargo.toml" >&2
  exit 1
fi

export PATH="$HOME/.cargo/bin:$PATH"
cd "$ROOT"

echo "Building release binaries (v$VERSION)..."
cargo build --release -p larpcord-launcher -p larpcord-loader -p larpcord-installer

rm -rf "$APP" "$DMG"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"

cp "$ROOT/target/release/larpcord-installer" "$APP/Contents/MacOS/larpcord-installer"
cp "$ROOT/target/release/larpcord"           "$APP/Contents/MacOS/larpcord"
cp "$ROOT/target/release/liblarpcord.dylib"  "$APP/Contents/MacOS/liblarpcord.dylib"
cp "$ROOT/assets/Larpcord.icns"              "$APP/Contents/Resources/Larpcord.icns"
chmod +x "$APP/Contents/MacOS/larpcord-installer" "$APP/Contents/MacOS/larpcord" "$APP/Contents/MacOS/liblarpcord.dylib"

cat <<EOF > "$APP/Contents/Info.plist"
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleDevelopmentRegion</key>
    <string>en</string>
    <key>CFBundleDisplayName</key>
    <string>Larpcord Installer</string>
    <key>CFBundleExecutable</key>
    <string>larpcord-installer</string>
    <key>CFBundleIconFile</key>
    <string>Larpcord</string>
    <key>CFBundleIdentifier</key>
    <string>dev.larpcord.installer</string>
    <key>CFBundleInfoDictionaryVersion</key>
    <string>6.0</string>
    <key>CFBundleName</key>
    <string>Larpcord Installer</string>
    <key>CFBundlePackageType</key>
    <string>APPL</string>
    <key>CFBundleShortVersionString</key>
    <string>${VERSION}</string>
    <key>LSMinimumSystemVersion</key>
    <string>13.0</string>
    <key>NSHighResolutionCapable</key>
    <true/>
</dict>
</plist>
EOF

codesign --force --deep --sign - "$APP"
codesign --verify --deep --strict "$APP"

# Build styled drag-to-Applications DMG (Retina background, custom volume icon, Finder icon layout)
"$ROOT/scripts/create-dmg.sh" "$APP" "$DMG" "Larpcord Installer"

echo "Packaged:"
echo "  App: $APP"
echo "  DMG: $DMG"

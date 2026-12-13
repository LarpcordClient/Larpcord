#!/bin/sh
# Builds a self-contained Linux `LarpcordInstaller-linux-<arch>` binary (with bundled
# liblarpcord.so + larpcord) plus `larpcord-linux-<arch>.tar.gz`.
set -eu

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIST="$ROOT/dist"
TARGET="${1:-}"

VERSION="$(awk -F'"' '/^\[workspace\.package\]/{in_pkg=1; next} /^\[/{in_pkg=0} in_pkg && /^version[[:space:]]*=/{print $2; exit}' "$ROOT/Cargo.toml")"
if [ -z "$VERSION" ]; then
  echo "Failed to read workspace version from $ROOT/Cargo.toml" >&2
  exit 1
fi

if [ -n "$TARGET" ]; then
  case "$TARGET" in
    aarch64*) ARCH="aarch64" ;;
    *) ARCH="x86_64" ;;
  esac
  TARGET_DIR="$ROOT/target/$TARGET/release"
else
  case "$(uname -m)" in
    aarch64|arm64) ARCH="aarch64" ;;
    *) ARCH="x86_64" ;;
  esac
  TARGET_DIR="$ROOT/target/release"
fi

mkdir -p "$DIST"
cd "$ROOT"

echo "Building Larpcord loader & launcher v$VERSION (linux-$ARCH)..."
if [ -n "$TARGET" ]; then
  cargo build --release --target "$TARGET" -p larpcord-loader -p larpcord-launcher
else
  cargo build --release -p larpcord-loader -p larpcord-launcher
fi

LOADER_SO="$TARGET_DIR/liblarpcord.so"
LAUNCHER_BIN="$TARGET_DIR/larpcord"

echo "Building self-contained LarpcordInstaller-linux-$ARCH..."
if [ -n "$TARGET" ]; then
  LARPCORD_EMBED_LOADER_PATH="$LOADER_SO" \
  LARPCORD_EMBED_LAUNCHER_PATH="$LAUNCHER_BIN" \
    cargo build --release --target "$TARGET" -p larpcord-installer
else
  LARPCORD_EMBED_LOADER_PATH="$LOADER_SO" \
  LARPCORD_EMBED_LAUNCHER_PATH="$LAUNCHER_BIN" \
    cargo build --release -p larpcord-installer
fi

STANDALONE_OUT="$DIST/LarpcordInstaller-linux-$ARCH"
TAR_OUT="$DIST/larpcord-linux-$ARCH.tar.gz"

cp "$TARGET_DIR/larpcord-installer" "$STANDALONE_OUT"
chmod +x "$STANDALONE_OUT"
tar -czf "$TAR_OUT" -C "$TARGET_DIR" larpcord-installer larpcord liblarpcord.so

echo "Packaged:"
echo "  Standalone: $STANDALONE_OUT"
echo "  Archive:    $TAR_OUT"

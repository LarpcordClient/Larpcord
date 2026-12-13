#!/bin/sh
# Launch Discord Phoenix with the Larpcord loader (native Rust plugins).
#
# LD_PRELOAD is set for the whole process chain, but the loader only bootstraps
# inside the Phoenix host process (see is_host_process in the loader): the
# Discord launcher and the Electron client are left untouched.
#
# Build first:  cargo build --release -p larpcord-loader
# Override the launcher with LARPCORD_DISCORD_LAUNCHER=/path/to/launcher.
set -eu

here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
so="$here/target/release/liblarpcord.so"
launcher=${LARPCORD_DISCORD_LAUNCHER:-/usr/share/discord-canary/discord-canary}

if [ ! -f "$so" ]; then
    echo "larpcord-phoenix: loader not built: $so" >&2
    echo "run: cargo build --release -p larpcord-loader" >&2
    exit 1
fi

if [ ! -x "$launcher" ]; then
    echo "larpcord-phoenix: launcher not found: $launcher" >&2
    exit 1
fi

exec env LD_PRELOAD="$so${LD_PRELOAD:+:$LD_PRELOAD}" "$launcher" "$@"

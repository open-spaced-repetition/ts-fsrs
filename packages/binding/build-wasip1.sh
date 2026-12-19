#!/usr/bin/env bash
set -euo pipefail

# wasm32-wasip1 must not link against the wasi-sdk toolchain,
# otherwise pthread imports leak into the wasm module.
unset WASI_SDK_PATH

# Run via `pnpm build:wasip1`, which puts the pinned @napi-rs/cli on PATH
cd "$(dirname "$0")"
napi build --platform --release --esm --dts index.d.cts --target wasm32-wasip1 -o ./dist

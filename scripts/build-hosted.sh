#!/usr/bin/env bash
set -euo pipefail

export PATH="${CARGO_HOME:-$HOME/.cargo}/bin:$PATH"
if ! command -v rustup >/dev/null; then
  installer="$(mktemp)"
  trap 'rm -f "$installer"' EXIT
  curl --proto '=https' --tlsv1.2 --fail --silent --show-error https://sh.rustup.rs -o "$installer"
  sh "$installer" -y --profile minimal --default-toolchain stable --no-modify-path
elif ! rustc +stable --version >/dev/null 2>&1; then
  rustup toolchain install stable --profile minimal
fi
export RUSTUP_TOOLCHAIN=stable
npm run build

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
tools_dir="$(mktemp -d)"
trap 'rm -rf "$tools_dir"; if [[ -n ${installer:-} ]]; then rm -f "$installer"; fi' EXIT
case "$(uname -m)" in
  x86_64) deno_arch=x86_64 ;;
  aarch64) deno_arch=aarch64 ;;
  *) echo "Unsupported Deno architecture on Vercel" >&2; exit 1 ;;
esac
curl --proto '=https' --tlsv1.2 --fail --silent --show-error --location \
  "https://github.com/denoland/deno/releases/download/v2.9.8/deno-$deno_arch-unknown-linux-gnu.zip" \
  -o "$tools_dir/deno.zip"
unzip -q "$tools_dir/deno.zip" -d "$tools_dir"
export PATH="$tools_dir:$PATH"
if [[ "${1:-}" == setup ]]; then
  deno task setup
else
  deno task build
fi

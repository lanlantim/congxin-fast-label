#!/usr/bin/env bash
set -euo pipefail
repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
tag="${1:-v$(sed -n 's/.*<Version>\([^<]*\)<\/Version>.*/\1/p' "$repo_dir/src/WebLabel.Server/WebLabel.Server.csproj")}"
publish="$(mktemp -d)"
trap 'rm -rf -- "$publish"' EXIT
cd "$repo_dir/client"
npm ci
npm run build
cd "$repo_dir"
dotnet test tests/WebLabel.Server.Tests/WebLabel.Server.Tests.csproj -c Release
dotnet publish src/WebLabel.Server/WebLabel.Server.csproj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -o "$publish"
python3 -B scripts/package-win-x64.py "$publish" "$tag"

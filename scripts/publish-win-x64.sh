#!/usr/bin/env bash
set -euo pipefail
repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_dir/client"
npm ci
npm run build
cd "$repo_dir"
dotnet test tests/WebLabel.Server.Tests/WebLabel.Server.Tests.csproj -c Release
dotnet publish src/WebLabel.Server/WebLabel.Server.csproj -c Release -r win-x64 --self-contained true -o artifacts/win-x64
mkdir -p artifacts/win-x64/tools artifacts/win-x64/data artifacts/win-x64/logs artifacts/win-x64/fonts
cp LICENSE PROJECT_PLAN.md DESIGN.md README.md artifacts/win-x64/

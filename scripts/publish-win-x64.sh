#!/usr/bin/env bash
set -euo pipefail
repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_dir/client"
npm ci
npm run build
cd "$repo_dir"
dotnet test tests/WebLabel.Server.Tests/WebLabel.Server.Tests.csproj -c Release
dotnet publish src/WebLabel.Server/WebLabel.Server.csproj -c Release -r win-x64 --self-contained true -o artifacts/win-x64
mkdir -p artifacts/win-x64/{tools,data,logs,fonts,scripts,doc}
cp LICENSE PROJECT_PLAN.md DESIGN.md README.md scripts/{install,uninstall}-service.cmd artifacts/win-x64/
cp scripts/windows-service.ps1 artifacts/win-x64/scripts/
cp doc/OPERATIONS.md artifacts/win-x64/doc/

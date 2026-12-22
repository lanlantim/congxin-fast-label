$ErrorActionPreference = "Stop"
$RepoDir = Split-Path -Parent $PSScriptRoot
Push-Location "$RepoDir\client"
npm ci
npm run build
Pop-Location
Push-Location $RepoDir
dotnet test "tests\WebLabel.Server.Tests\WebLabel.Server.Tests.csproj" -c Release
dotnet publish "src\WebLabel.Server\WebLabel.Server.csproj" -c Release -r win-x64 --self-contained true -o "artifacts\win-x64"
New-Item -ItemType Directory -Force "artifacts\win-x64\tools", "artifacts\win-x64\data", "artifacts\win-x64\logs", "artifacts\win-x64\fonts", "artifacts\win-x64\doc", "artifacts\win-x64\scripts" | Out-Null
Copy-Item LICENSE, PROJECT_PLAN.md, DESIGN.md, README.md, "scripts\install-service.cmd", "scripts\uninstall-service.cmd" "artifacts\win-x64"
Copy-Item "scripts\windows-service.ps1" "artifacts\win-x64\scripts"
Copy-Item "doc\OPERATIONS.md" "artifacts\win-x64\doc"
Pop-Location

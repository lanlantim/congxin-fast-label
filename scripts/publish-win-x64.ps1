$ErrorActionPreference = "Stop"
$RepoDir = Split-Path -Parent $PSScriptRoot
Push-Location "$RepoDir\client"
npm ci
npm run build
Pop-Location
Push-Location $RepoDir
dotnet test "tests\WebLabel.Server.Tests\WebLabel.Server.Tests.csproj" -c Release
dotnet publish "src\WebLabel.Server\WebLabel.Server.csproj" -c Release -r win-x64 --self-contained true -o "artifacts\win-x64"
New-Item -ItemType Directory -Force "artifacts\win-x64\tools", "artifacts\win-x64\data", "artifacts\win-x64\logs", "artifacts\win-x64\fonts", "artifacts\win-x64\doc" | Out-Null
Copy-Item LICENSE, PROJECT_PLAN.md, DESIGN.md, README.md "artifacts\win-x64"
Copy-Item "doc\OPERATIONS.md" "artifacts\win-x64\doc"
Pop-Location

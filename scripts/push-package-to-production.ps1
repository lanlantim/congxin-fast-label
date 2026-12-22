param(
    [string]$ProductionHost = '',
    [string]$ProductionUser = '',
    [string]$TestRoot = (Split-Path -Parent $PSScriptRoot)
)

$ErrorActionPreference = 'Stop'
if ([string]::IsNullOrWhiteSpace($ProductionHost)) { $ProductionHost = Read-Host 'Production host IP or name' }
if ([string]::IsNullOrWhiteSpace($ProductionUser)) { $ProductionUser = Read-Host 'Production username' }
if ([string]::IsNullOrWhiteSpace($ProductionHost) -or [string]::IsNullOrWhiteSpace($ProductionUser)) { throw 'Production host and username are required.' }

$packageName = 'congxin-fast-label-update-{0:yyyyMMdd-HHmmss}' -f (Get-Date)
$localStage = Join-Path $env:TEMP $packageName
$target = "${ProductionUser}@${ProductionHost}"

try {
    if (-not (Get-Command scp -ErrorAction SilentlyContinue)) { throw 'scp.exe was not found. Install Windows OpenSSH Client.' }
    if (-not (Test-Path (Join-Path $TestRoot 'CongxinFastLabel.exe'))) { throw "CongxinFastLabel.exe was not found in test root: $TestRoot" }

    Write-Host "Preparing package: $packageName"
    New-Item -ItemType Directory -Force -Path $localStage | Out-Null
    $excludedDirectories = @(
        (Join-Path $TestRoot 'data'), (Join-Path $TestRoot 'tools'),
        (Join-Path $TestRoot 'fonts'), (Join-Path $TestRoot 'logs'),
        (Join-Path $TestRoot 'tmp'), (Join-Path $TestRoot 'backups'),
        (Join-Path $TestRoot 'artifacts'), (Join-Path $TestRoot 'node_modules'),
        (Join-Path $TestRoot '.git')
    )
    & robocopy $TestRoot $localStage /E /R:2 /W:1 /NFL /NDL /NJH /NJS /NP /XD $excludedDirectories /XF 'appsettings.json'
    if ($LASTEXITCODE -gt 7) { throw "Preparing package failed. Robocopy exit code: $LASTEXITCODE" }
    Copy-Item (Join-Path $PSScriptRoot 'update-production.ps1') $localStage -Force

    $remotePackage = "D:/congxin-fast-label/tmp/$packageName"
    Write-Host "Uploading package to: $remotePackage"
    & scp -r $localStage "${target}:$remotePackage"
    if ($LASTEXITCODE -ne 0) { throw "Upload failed. Exit code: $LASTEXITCODE" }
    Write-Host "Package uploaded. On production, run: D:\congxin-fast-label\tmp\$packageName\update-production.ps1" -ForegroundColor Green
}
catch {
    Write-Host ('PACKAGE UPLOAD FAILED: ' + $_.Exception.Message) -ForegroundColor Red
}
finally {
    if (Test-Path $localStage) { Remove-Item -LiteralPath $localStage -Recurse -Force }
    Read-Host 'Press Enter to close'
}

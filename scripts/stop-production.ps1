$ErrorActionPreference = "Stop"
$AppDirectory = Split-Path -Parent $PSScriptRoot
$Executable = Join-Path $AppDirectory "CongxinFastLabel.exe"
$Existing = Get-Process -Name "CongxinFastLabel" -ErrorAction SilentlyContinue
if (-not $Existing) {
    Write-Output "CongxinFastLabel is not running."
    exit 0
}
$Existing | ForEach-Object { Stop-Process -Id $_.Id -Force }
Write-Output "CongxinFastLabel stopped."

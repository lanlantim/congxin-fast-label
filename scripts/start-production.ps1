$ErrorActionPreference = "Stop"
$AppDirectory = Split-Path -Parent $PSScriptRoot
$Executable = Join-Path $AppDirectory "CongxinFastLabel.exe"
$LogDirectory = Join-Path $AppDirectory "logs"
New-Item -ItemType Directory -Force $LogDirectory | Out-Null
$Existing = Get-Process -Name "CongxinFastLabel" -ErrorAction SilentlyContinue
if ($Existing) {
    Write-Output "CongxinFastLabel is already running. PID: $($Existing.Id -join ', ')"
    exit 0
}
$Process = Start-Process -FilePath $Executable -WorkingDirectory $AppDirectory -RedirectStandardOutput (Join-Path $LogDirectory "stdout.log") -RedirectStandardError (Join-Path $LogDirectory "stderr.log") -PassThru
Write-Output "CongxinFastLabel started. PID: $($Process.Id)"

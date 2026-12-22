param(
    [string]$PackageRoot = (Split-Path -Parent $MyInvocation.MyCommand.Path),
    [string]$ProductionRoot = 'D:\congxin-fast-label',
    [string]$ServiceName = 'CongxinFastLabel'
)

$ErrorActionPreference = 'Stop'
$service = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
$wasRunning = $service -and $service.Status -ne 'Stopped'
$backup = Join-Path $ProductionRoot ('backups\' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-data')

try {
    if (-not (Test-Path (Join-Path $PackageRoot 'CongxinFastLabel.exe'))) { throw "CongxinFastLabel.exe was not found in package: $PackageRoot" }
    if ($wasRunning) {
        Write-Host "Stopping service: $ServiceName"
        Stop-Service -Name $ServiceName -Force
        $service.WaitForStatus('Stopped', [TimeSpan]::FromSeconds(30))
    }

    Write-Host "Backing up data to: $backup"
    New-Item -ItemType Directory -Force -Path $backup | Out-Null
    if (Test-Path (Join-Path $ProductionRoot 'data')) {
        Copy-Item -LiteralPath (Join-Path $ProductionRoot 'data') -Destination $backup -Recurse -Force
    }

    Write-Host 'Updating application files'
    & robocopy $PackageRoot $ProductionRoot /E /R:2 /W:1 /NFL /NDL /NJH /NJS /NP /XD 'data' 'tools' 'fonts' 'logs' 'backups' 'tmp' /XF 'appsettings.json'
    if ($LASTEXITCODE -gt 7) { throw "Updating application files failed. Robocopy exit code: $LASTEXITCODE" }

    if ($wasRunning) {
        Write-Host "Starting service: $ServiceName"
        Start-Service -Name $ServiceName
    }
    Write-Host 'Production update completed.' -ForegroundColor Green
    Write-Host "Data backup: $backup"
}
catch {
    Write-Host ('PRODUCTION UPDATE FAILED: ' + $_.Exception.Message) -ForegroundColor Red
    if ($wasRunning) {
        Write-Host 'The service was running before the update. Start it manually after checking the files.' -ForegroundColor Yellow
    }
}
finally {
    Read-Host 'Press Enter to close'
}

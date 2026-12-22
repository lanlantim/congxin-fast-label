param(
    [string]$ProductionHost = '',

    [string]$ProductionUser = '',

    [string]$TestRoot = (Split-Path -Parent $PSScriptRoot),
    [string]$ProductionRoot = 'D:\congxin-fast-label',
    [string]$ServiceName = 'CongxinFastLabel',
    [switch]$ServiceAlreadyStopped
)

$ErrorActionPreference = 'Stop'
if ([string]::IsNullOrWhiteSpace($ProductionHost)) {
    $ProductionHost = Read-Host 'Production host IP or name'
}
if ([string]::IsNullOrWhiteSpace($ProductionUser)) {
    $ProductionUser = Read-Host 'Production username'
}
if ([string]::IsNullOrWhiteSpace($ProductionHost) -or [string]::IsNullOrWhiteSpace($ProductionUser)) {
    throw 'Production host and username are required.'
}
$deployId = "deploy-{0:yyyyMMdd-HHmmss}" -f (Get-Date)
$localStage = Join-Path $env:TEMP "congxin-fast-label-$deployId"
$remoteStage = "$ProductionRoot/tmp/$deployId"
$remoteTarget = "${ProductionUser}@${ProductionHost}"

function Invoke-RemotePowerShell([string]$script) {
    $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($script))
    $output = & ssh $remoteTarget "cmd.exe /c powershell.exe -NoProfile -NonInteractive -EncodedCommand $encoded" 2>&1
    $output | ForEach-Object { Write-Host $_ }
    if ($LASTEXITCODE -ne 0) { throw "Remote command failed. Exit code: $LASTEXITCODE" }
}

try {
    if (-not (Get-Command ssh -ErrorAction SilentlyContinue)) { throw 'ssh.exe was not found. Install Windows OpenSSH Client.' }
    if (-not (Get-Command scp -ErrorAction SilentlyContinue)) { throw 'scp.exe was not found. Install Windows OpenSSH Client.' }
    if (-not (Test-Path (Join-Path $TestRoot 'CongxinFastLabel.exe'))) { throw "CongxinFastLabel.exe was not found in test root: $TestRoot" }

    Write-Host "Preparing package: $deployId"
    New-Item -ItemType Directory -Force -Path $localStage | Out-Null

    # Copy application files only; exclude runtime data and local configuration.
    $excludedDirectories = @(
        (Join-Path $TestRoot 'data'),
        (Join-Path $TestRoot 'tools'),
        (Join-Path $TestRoot 'fonts'),
        (Join-Path $TestRoot 'logs'),
        (Join-Path $TestRoot 'tmp'),
        (Join-Path $TestRoot 'backups'),
        (Join-Path $TestRoot 'artifacts'),
        (Join-Path $TestRoot 'node_modules'),
        (Join-Path $TestRoot '.git')
    )
    & robocopy $TestRoot $localStage /E /R:2 /W:1 /NFL /NDL /NJH /NJS /NP /XD $excludedDirectories /XF 'appsettings.json'
    if ($LASTEXITCODE -gt 7) { throw "Preparing package failed. Robocopy exit code: $LASTEXITCODE" }

    Write-Host "Creating remote staging directory: $remoteStage (SSH will ask for the password)"
    $remoteStageForCommand = $remoteStage.Replace('/', '\')
    $createOutput = & ssh $remoteTarget "cmd.exe /c mkdir `"$remoteStageForCommand`"" 2>&1
    $createOutput | ForEach-Object { Write-Host $_ }
    if ($LASTEXITCODE -ne 0) { throw "Cannot create remote staging directory: $remoteStage. Exit code: $LASTEXITCODE" }

    Write-Host 'Uploading package (SCP will ask for the password)'
    & scp -r "$localStage\." "${remoteTarget}:$($remoteStage.Replace('\', '/'))/"
    if ($LASTEXITCODE -ne 0) { throw "Upload failed. Exit code: $LASTEXITCODE" }

    Write-Host 'Backing up data and updating production'
    $remoteRoot = $ProductionRoot.Replace("'", "''")
    $remoteService = $ServiceName.Replace("'", "''")
    $skipServiceControl = if ($ServiceAlreadyStopped) { '$true' } else { '$false' }
    $remoteScript = @"
`$ErrorActionPreference = 'Stop'
`$root = '$remoteRoot'
`$source = Join-Path `$root 'tmp\$deployId'
`$statusLog = Join-Path `$root 'tmp\deploy-status-$deployId.log'
`$backup = Join-Path `$root ('backups\' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-data')
`$skipServiceControl = $skipServiceControl
`$service = if (`$skipServiceControl) { `$null } else { Get-Service -Name '$remoteService' -ErrorAction SilentlyContinue }
function Write-Status([string]`$message) { Add-Content -LiteralPath `$statusLog -Value ((Get-Date -Format 's') + ' ' + `$message) }
Write-Status 'START'
`$wasRunning = `$service -and `$service.Status -ne 'Stopped'
try {
if (`$wasRunning) {
    Write-Status 'STOP_SERVICE'
    Stop-Service -Name '$remoteService' -Force
    `$service.WaitForStatus('Stopped', [TimeSpan]::FromSeconds(30))
}
if (-not `$service) {
    `$processes = Get-Process -Name 'CongxinFastLabel' -ErrorAction SilentlyContinue
    if (`$processes -and -not `$skipServiceControl) { Write-Status 'STOP_PROCESS'; `$processes | Stop-Process -Force }
}
Write-Status 'BACKUP_DATA'
New-Item -ItemType Directory -Force -Path `$backup | Out-Null
if (Test-Path (Join-Path `$root 'data')) { Copy-Item -LiteralPath (Join-Path `$root 'data') -Destination `$backup -Recurse -Force }
Write-Status 'COPY_PROGRAM'
Get-ChildItem -LiteralPath `$source | Where-Object {
    `$_.Name -notin @('appsettings.json','data','tools','fonts','logs','backups','tmp')
} | Copy-Item -Destination `$root -Recurse -Force
Write-Status 'COPY_DONE'
Remove-Item -LiteralPath `$source -Recurse -Force -ErrorAction SilentlyContinue
Write-Status 'CLEANUP_DONE'
Write-Output ('BACKUP=' + `$backup)
Write-Output 'UPDATE_OK'
}
catch {
    Write-Status ('ERROR ' + `$_.Exception.Message)
    Write-Output ('REMOTE_ERROR=' + `$_.Exception.Message)
    throw
}
finally {
    if (`$wasRunning) { Write-Status 'START_SERVICE'; Start-Service -Name '$remoteService' }
}
"@
    Invoke-RemotePowerShell $remoteScript
    if ($ServiceAlreadyStopped) {
        Write-Host 'Production update completed. Data backup was kept; the service remains stopped.' -ForegroundColor Green
    } else {
        Write-Host 'Production update completed. Data backup was kept and the service was restarted.' -ForegroundColor Green
    }
}
catch {
    Write-Host ''
    Write-Host ('PRODUCTION UPDATE FAILED: ' + $_.Exception.Message) -ForegroundColor Red
    Write-Host 'If the remote update had started, the remote script attempted to restore the previous service state.' -ForegroundColor Yellow
}
finally {
    if (Test-Path $localStage) { Remove-Item -LiteralPath $localStage -Recurse -Force }
    Write-Host ''
    Read-Host 'Press Enter to close'
}

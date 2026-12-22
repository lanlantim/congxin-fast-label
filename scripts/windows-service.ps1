#Requires -Version 5.1
#Requires -RunAsAdministrator
param(
    [Parameter(Mandatory)]
    [ValidateSet('Install', 'Uninstall')]
    [string]$Action
)

$ErrorActionPreference = 'Stop'
$serviceName = 'CongxinFastLabel'
$appDirectory = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $appDirectory 'CongxinFastLabel.exe'
$binaryPath = '"' + $exe + '"'
$service = Get-CimInstance Win32_Service -Filter "Name='$serviceName'"
$timeout = [TimeSpan]::FromSeconds(30)

if ($service -and $service.PathName -ne $binaryPath -and $service.PathName -ne $exe) {
    throw "Service $serviceName belongs to another installation: $($service.PathName)"
}

if ($Action -eq 'Install') {
    if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw "Missing $exe. Extract the full Windows ZIP first." }
    if (-not $service) {
        & icacls.exe $appDirectory /grant '*S-1-5-19:(OI)(CI)RX' | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'Could not grant Local Service access to the application directory.' }
        foreach ($directory in 'data', 'logs') {
            $path = Join-Path $appDirectory $directory
            New-Item -ItemType Directory -Force $path | Out-Null
            & icacls.exe $path /grant '*S-1-5-19:(OI)(CI)M' | Out-Null
            if ($LASTEXITCODE -ne 0) { throw "Could not grant Local Service write access to $path." }
        }
        $result = Invoke-CimMethod -ClassName Win32_Service -MethodName Create -Arguments @{
            Name = $serviceName
            DisplayName = 'Congxin Fast Label'
            PathName = $binaryPath
            ServiceType = [byte]16
            ErrorControl = [byte]1
            StartMode = 'Automatic'
            StartName = 'NT AUTHORITY\LocalService'
        }
        if ($result.ReturnValue -ne 0) { throw "Could not register $serviceName (Windows error $($result.ReturnValue))." }
    }
    $controller = Get-Service -Name $serviceName
    try {
        if ($controller.Status -ne 'Running') { Start-Service -Name $serviceName }
        $controller.WaitForStatus('Running', $timeout)
    } finally { $controller.Dispose() }
    Write-Host 'Service started. Open http://localhost:57081/ on this computer.'
} elseif ($service) {
    $controller = Get-Service -Name $serviceName
    if ($controller.Status -ne 'Stopped') { Stop-Service -Name $serviceName }
    $controller.WaitForStatus('Stopped', $timeout)
    $controller.Dispose()
    $result = Invoke-CimMethod -InputObject $service -MethodName Delete
    if ($result.ReturnValue -ne 0) { throw "Could not unregister $serviceName (Windows error $($result.ReturnValue))." }
    Write-Host 'Service removed. Application files and data were kept.'
} else {
    Write-Host 'Service is not installed. No files were changed.'
}

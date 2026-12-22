#Requires -Version 7.0
#Requires -RunAsAdministrator
param([Parameter(Mandatory)][string]$Archive)

$ErrorActionPreference = 'Stop'
$destination = Join-Path $env:RUNNER_TEMP 'Congxin Fast Label Test'
Expand-Archive -LiteralPath $Archive -DestinationPath $destination
$exe = Join-Path $destination 'CongxinFastLabel.exe'
$serviceScript = Join-Path $destination 'scripts\windows-service.ps1'
$base = 'http://localhost:57081'
$password = [guid]::NewGuid().ToString('N').Substring(0, 6)
$printer = 'Congxin Test PDF'
$port = 'NUL:'

function Wait-ForWeb {
    curl.exe --silent --show-error --fail --retry 20 --retry-delay 1 --retry-connrefused "$base/api/health"
    if ($LASTEXITCODE -ne 0) { throw 'The application did not start serving HTTP.' }
    if (!(Invoke-WebRequest $base).Content.Contains('<title>Congxin Fast Label')) { throw 'The packaged workbench did not load.' }
}

if (Get-ChildItem $destination -Filter '*.dll' -File) { throw 'Loose DLLs in the release root.' }
$sumatra = Join-Path $destination 'third-party\SumatraPDF.exe'
if ((Get-Item $sumatra).VersionInfo.FileVersion -notmatch '^3\.6\.1\b') { throw 'Unexpected SumatraPDF version.' }
if ((Get-AuthenticodeSignature $sumatra).Status -ne 'Valid') { throw 'Invalid official SumatraPDF Authenticode signature.' }

$console = Start-Process $exe -WorkingDirectory $env:RUNNER_TEMP -PassThru
try {
    Wait-ForWeb
    $setup = Invoke-RestMethod "$base/api/auth/setup"
    if (-not $setup.required -or -not $setup.local) { throw 'Fresh launch did not allow local setup.' }
} finally {
    Stop-Process -InputObject $console -ErrorAction SilentlyContinue
    $console.WaitForExit()
}

# Exercise importing the pre-bundle configuration without a custom executable.
$configPath = Join-Path $destination 'appsettings.json'
$config = Get-Content -Raw $configPath | ConvertFrom-Json -AsHashtable
$config['SumatraPdfPath'] = 'tools/SumatraPDF.exe'
$config | ConvertTo-Json | Set-Content $configPath

# Pause a private queue so a real spooled job can be inspected without a physical printer.
Start-Service Spooler
$driver = 'Microsoft Print To PDF'
if (-not (Get-PrinterDriver -Name $driver -ErrorAction SilentlyContinue)) {
    Enable-WindowsOptionalFeature -Online -FeatureName Printing-PrintToPDFServices-Features -All -NoRestart | Out-Null
    Add-PrinterDriver -Name $driver
}
if (-not (Get-PrinterPort -Name $port -ErrorAction SilentlyContinue)) { Add-PrinterPort -Name $port }
Add-Printer -Name $printer -DriverName $driver -PortName $port
try {
    $queue = Get-CimInstance Win32_Printer -Filter "Name='$printer'"
    $paused = Invoke-CimMethod -InputObject $queue -MethodName Pause
    if ($paused.ReturnValue -ne 0) { throw "Cannot pause virtual printer (Windows error $($paused.ReturnValue))." }
    & $serviceScript -Action Install
    Wait-ForWeb
    $user = Invoke-RestMethod "$base/api/auth/setup" -Method Post -ContentType 'application/json' -Body (@{password=$password} | ConvertTo-Json)
    if ($user.role -ne 'admin' -or $user.mustChangePassword) { throw 'Setup did not create an active administrator.' }
    Restart-Service CongxinFastLabel
    Wait-ForWeb
    $user = Invoke-RestMethod "$base/api/auth/login" -Method Post -ContentType 'application/json' -Body (@{username='admin';password=$password} | ConvertTo-Json) -SessionVariable session
    if ($user.role -ne 'admin') { throw 'Administrator did not survive service restart.' }
    $installed = (Invoke-RestMethod "$base/api/system/printers" -WebSession $session) | Where-Object name -eq $printer
    if (-not $installed.paperNames) { throw 'The Windows service cannot see the virtual printer.' }
    $profile = Invoke-RestMethod "$base/api/printers" -Method Post -WebSession $session -ContentType 'application/json' -Body (@{
        name='Virtual PDF'; printerName=$printer; paperName=$installed.paperNames[0]; scaleMode='fit'; orientation='auto';
        centered=$false; monochrome=$false; defaultCopies=1; extraSettings=''; enabled=$true
    } | ConvertTo-Json)

    $inputPdf = Join-Path $env:RUNNER_TEMP 'Print Input.pdf'
    $stream = '0 0 0 rg 40 40 40 40 re f'
    $objects = @(
        '<</Type/Catalog/Pages 2 0 R>>',
        '<</Type/Pages/Count 1/Kids[3 0 R]>>',
        '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Resources<<>>/Contents 4 0 R>>',
        "<</Length $($stream.Length)>>`nstream`n$stream`nendstream"
    )
    $pdf = "%PDF-1.4`n"
    $rows = "0000000000 65535 f `n"
    for ($i = 0; $i -lt $objects.Count; $i++) {
        $rows += '{0:D10} 00000 n ' -f $pdf.Length
        $rows += "`n"
        $pdf += "$($i + 1) 0 obj`n$($objects[$i])`nendobj`n"
    }
    $xref = $pdf.Length
    $pdf += "xref`n0 5`n${rows}trailer`n<</Size 5/Root 1 0 R>>`nstartxref`n$xref`n%%EOF`n"
    [System.IO.File]::WriteAllText($inputPdf, $pdf, [System.Text.Encoding]::ASCII)
    $job = Invoke-RestMethod "$base/api/print" -Method Post -WebSession $session -Form @{
        printerProfileId=[string]$profile.id; pdf=(Get-Item $inputPdf)
    }
    $deadline = [DateTime]::UtcNow.AddSeconds(30)
    do {
        $status = (Invoke-RestMethod "$base/api/print-jobs" -WebSession $session) | Where-Object id -eq $job.id
        if ($status.status -eq 'failed') { throw "SumatraPDF failed: $($status | ConvertTo-Json -Compress)" }
        $spooled = Get-PrintJob -PrinterName $printer
        if ($status.status -eq 'submitted' -and $spooled) { break }
        Start-Sleep -Milliseconds 500
    } while ([DateTime]::UtcNow -lt $deadline)
    if ($status.status -ne 'submitted' -or -not $spooled) { throw 'SumatraPDF did not submit a job to the Windows spooler.' }
} finally {
    & $serviceScript -Action Uninstall
    Remove-Printer -Name $printer
}
& $serviceScript -Action Uninstall
if (Get-Service CongxinFastLabel -ErrorAction SilentlyContinue) { throw 'Service was not removed.' }
if (-not (Test-Path (Join-Path $destination 'data\congxin-fast-label.db'))) { throw 'Removing the service deleted the database.' }

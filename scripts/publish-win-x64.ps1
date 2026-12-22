param([string]$Tag)

$ErrorActionPreference = 'Stop'
$RepoDir = Split-Path -Parent $PSScriptRoot
$Server = 'src\WebLabel.Server\WebLabel.Server.csproj'
$Publish = Join-Path ([System.IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString('N'))

function Invoke-Checked([string]$Command, [string[]]$Arguments) {
    & $Command @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Command failed with exit code $LASTEXITCODE." }
}

Push-Location $RepoDir
try {
    if (-not $Tag) { $Tag = 'v' + ([xml](Get-Content $Server -Raw)).Project.PropertyGroup.Version }
    Invoke-Checked npm @('--prefix', 'client', 'ci')
    Invoke-Checked npm @('--prefix', 'client', 'run', 'build')
    Invoke-Checked dotnet @('test', 'tests\WebLabel.Server.Tests\WebLabel.Server.Tests.csproj', '-c', 'Release')
    Invoke-Checked dotnet @('publish', $Server, '-c', 'Release', '-r', 'win-x64', '--self-contained', 'true', '-p:PublishSingleFile=true', '-p:IncludeNativeLibrariesForSelfExtract=true', '-o', $Publish)
    Invoke-Checked python @('-B', 'scripts\package-win-x64.py', $Publish, $Tag)
} finally {
    Pop-Location
    if (Test-Path -LiteralPath $Publish) { Remove-Item -LiteralPath $Publish -Recurse -Force }
}

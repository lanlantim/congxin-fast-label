@echo off
setlocal
set "LABEL_SERVICE_SCRIPT=%~dp0scripts\windows-service.ps1"
powershell.exe -NoProfile -Command "try { $command = 'try { & ''' + $env:LABEL_SERVICE_SCRIPT.Replace('''','''''') + ''' -Action Uninstall } catch { Write-Error $_; exit 1 }'; $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($command)); $p = Start-Process powershell.exe -Verb RunAs -Wait -PassThru -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-EncodedCommand',$encoded; exit $p.ExitCode } catch { Write-Error $_; exit 1 }"
set "RESULT=%ERRORLEVEL%"
echo.
pause
exit /b %RESULT%

@echo off
setlocal
rem Double-click to choose an OPJU, or drag one OPJU onto this file.
rem No execution-policy change, no administrator rights, no existing Origin attachment.
if "%~1"=="" (
  powershell.exe -NoLogo -NoProfile -STA -File "%~dp0origin-reference.ps1"
) else (
  powershell.exe -NoLogo -NoProfile -STA -File "%~dp0origin-reference.ps1" -InputPath "%~1"
)
set "origin_reference_exit=%ERRORLEVEL%"
echo.
echo Collector exit code: %origin_reference_exit%
echo 0=extracted, 1=failed, 2=extracted with explicit issues, 3=cancelled.
echo If Windows execution policy blocks the script, report that exact message.
pause
exit /b %origin_reference_exit%

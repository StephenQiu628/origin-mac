@echo off
setlocal
rem Locked sample task: source path and SHA-256 are in the UTF-8 JSON task file.
rem No execution-policy override and no administrator privileges are requested.
echo Step 1 of 2: validate collector before starting Origin.
powershell.exe -NoLogo -NoProfile -STA -File "%~dp0origin-reference.ps1" -SelfTest
if errorlevel 1 goto selftest_failed
echo.
echo Step 2 of 2: collect the locked kinetics project in a separate read-only Origin instance.
powershell.exe -NoLogo -NoProfile -STA -File "%~dp0origin-reference.ps1" -TaskFile "%~dp0kinetics-reference.task.json"
set "origin_reference_exit=%ERRORLEVEL%"
echo.
echo Collector exit code: %origin_reference_exit%
echo 0=extracted, 1=failed, 2=extracted with explicit issues.
echo Results: origin-mac\validation\origin-reference\latest-run.txt
echo This result is extraction only, not a Mac compatibility pass.
goto done
:selftest_failed
set "origin_reference_exit=%ERRORLEVEL%"
echo.
echo Self-test or script startup failed. Origin was not started.
echo If Windows execution policy blocked the script, report that exact message.
:done
echo.
pause
exit /b %origin_reference_exit%

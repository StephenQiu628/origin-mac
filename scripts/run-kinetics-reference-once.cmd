@echo off
setlocal
rem PREPARED ONLY: run after explicit approval of the one-process policy override.
rem This does not call Set-ExecutionPolicy, change the registry, or request elevation.
rem The collector runs its self-test before creating its isolated Origin instance.
for %%I in ("%~dp0..\validation\origin-reference") do set "origin_reference_log_root=%%~fI"
if not exist "%origin_reference_log_root%\" mkdir "%origin_reference_log_root%"
if not exist "%origin_reference_log_root%\" goto log_directory_failed
:choose_log
set "origin_reference_log=%origin_reference_log_root%\launcher_once_%RANDOM%_%RANDOM%.log"
if exist "%origin_reference_log%" goto choose_log
> "%origin_reference_log%" echo Origin kinetics reference collector - temporary process policy override
if errorlevel 1 goto log_directory_failed
>> "%origin_reference_log%" echo Started: %DATE% %TIME%
>> "%origin_reference_log%" echo ExecutionPolicy Bypass applies only to this powershell.exe process.
>> "%origin_reference_log%" echo The collector self-test runs first; failed self-test cannot start Origin.
>> "%origin_reference_log%" echo Task: kinetics-reference.task.json
>> "%origin_reference_log%" echo Expected source SHA-256: e0cade3a562409c85e6fa868a79efb00504fc46111d13edf8931c0bcbe1fdde3
echo This run temporarily permits only this PowerShell process to run the collector.
echo Running self-test, then read-only reference extraction in a separate Origin instance.
echo Startup, stdout and stderr log:
echo %origin_reference_log%
echo.
powershell.exe -NoLogo -NoProfile -STA -ExecutionPolicy Bypass -File "%~dp0origin-reference.ps1" -TaskFile "%~dp0kinetics-reference.task.json" >> "%origin_reference_log%" 2>&1
set "origin_reference_exit=%ERRORLEVEL%"
>> "%origin_reference_log%" echo Finished: %DATE% %TIME%
>> "%origin_reference_log%" echo Collector exit code: %origin_reference_exit%
> "%origin_reference_log%.exitcode.txt" echo %origin_reference_exit%
echo.
type "%origin_reference_log%"
echo.
echo 0=extracted, 1=failed, 2=extracted with explicit issues.
echo Extraction is not a Mac compatibility pass.
echo No persistent execution-policy change was made.
goto done
:log_directory_failed
set "origin_reference_exit=4"
echo Unable to create a shared startup log. PowerShell and Origin were not started.
echo Check access to: %origin_reference_log_root%
:done
echo.
pause
exit /b %origin_reference_exit%

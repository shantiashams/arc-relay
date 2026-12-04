@echo off
setlocal
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0Sensor startup.ps1"
set "startupResult=%ERRORLEVEL%"
if not "%startupResult%"=="0" pause
exit /b %startupResult%

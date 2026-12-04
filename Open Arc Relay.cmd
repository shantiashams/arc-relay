@echo off
setlocal
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0Open Arc Relay.ps1" %*
set "arcResult=%ERRORLEVEL%"
if not "%arcResult%"=="0" pause
exit /b %arcResult%

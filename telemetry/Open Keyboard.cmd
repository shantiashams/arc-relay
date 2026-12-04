@echo off
setlocal
start "" /wait "%~dp0ArcRelayTelemetry.exe" --keyboard
if errorlevel 1 (
  echo Start Arc Relay Telemetry, click the weather or command field, then open this shortcut again.
  pause
)

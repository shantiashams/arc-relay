@echo off
setlocal
pushd "%~dp0"
set "metadata=%WINDIR%\System32\WinMetadata"
"%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /optimize+ /target:winexe /platform:x64 /out:"..\ArcRelayTelemetry.exe" /r:System.Management.dll /r:System.Web.Extensions.dll /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:System.Runtime.dll /r:System.Runtime.WindowsRuntime.dll /r:System.Runtime.InteropServices.WindowsRuntime.dll /r:"%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\WPF\System.Speech.dll" /r:"%metadata%\Windows.Foundation.winmd" /r:"%metadata%\Windows.Devices.winmd" /r:"%metadata%\Windows.Media.winmd" /r:"%metadata%\Windows.Networking.winmd" Bridge.cs Hardware.cs Sensors.cs Displays.cs Recorder.cs KeyboardInput.cs Devices.cs Ethernet.cs Volumes.cs WelcomeVoice.cs SettingsWheel.cs
set "result=%errorlevel%"
popd
exit /b %result%

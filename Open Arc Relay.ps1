[CmdletBinding()]
param([switch]$Preview)

$ErrorActionPreference = 'Stop'

function Find-RunningEngine {
    $session = (Get-Process -Id $PID).SessionId
    Get-Process -Name wallpaper32, wallpaper64 -ErrorAction SilentlyContinue |
        Where-Object { $_.SessionId -eq $session -and $_.Path } |
        Select-Object -First 1
}

function Find-EngineExecutable {
    $uninstallKey = 'Microsoft\Windows\CurrentVersion\Uninstall\Steam App 431960'
    $registryKeys = @("HKLM:\SOFTWARE\$uninstallKey", "HKLM:\SOFTWARE\WOW6432Node\$uninstallKey", "HKCU:\SOFTWARE\$uninstallKey")
    $candidates = foreach ($key in $registryKeys) {
        (Get-ItemProperty -LiteralPath $key -Name InstallLocation -ErrorAction SilentlyContinue).InstallLocation
    }

    $steamRoots = @(
        (Get-ItemProperty -LiteralPath 'HKCU:\Software\Valve\Steam' -ErrorAction SilentlyContinue).SteamPath
        (Get-ItemProperty -LiteralPath 'HKLM:\Software\WOW6432Node\Valve\Steam' -ErrorAction SilentlyContinue).InstallPath
        (Get-ItemProperty -LiteralPath 'HKLM:\Software\Valve\Steam' -ErrorAction SilentlyContinue).InstallPath
        (Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Steam')
        (Join-Path ([Environment]::GetFolderPath('ProgramFiles')) 'Steam')
    ) | Where-Object { $_ } | Select-Object -Unique
    $libraries = foreach ($root in $steamRoots) {
        $root
        $vdf = [IO.Path]::Combine($root, 'steamapps\libraryfolders.vdf')
        if (Test-Path -LiteralPath $vdf -PathType Leaf) {
            foreach ($line in [IO.File]::ReadLines($vdf)) {
                if ($line -match '^\s*"(?:path|\d+)"\s+"((?:[a-z]:[/\\]|\\\\)[^"]+)"') {
                    $matches[1].Replace('\\', '\')
                }
            }
        }
    }
    $candidates = @($candidates) + @($libraries | Select-Object -Unique | ForEach-Object {
        [IO.Path]::Combine($_, 'steamapps\common\wallpaper_engine')
    })
    foreach ($dir in $candidates) {
        if (!$dir) { continue }
        foreach ($binary in 'wallpaper32.exe', 'wallpaper64.exe') {
            $path = [IO.Path]::Combine($dir, $binary)
            if (Test-Path -LiteralPath $path -PathType Leaf) { return (Get-Item -LiteralPath $path).FullName }
        }
    }
    throw 'Wallpaper Engine could not be located. Start it in Steam and run this launcher again.'
}

try {
    $project = (Get-Item -LiteralPath (Join-Path $PSScriptRoot 'project.json')).FullName
    $bridge = (Get-Item -LiteralPath (Join-Path $PSScriptRoot 'telemetry\ArcRelayTelemetry.exe')).FullName
    $engine = Find-RunningEngine
    if ($engine) {
        $engineExe = $engine.Path
    } else {
        $engineExe = Find-EngineExecutable
        $engine = Start-Process -FilePath $engineExe -WorkingDirectory (Split-Path -LiteralPath $engineExe) -WindowStyle Hidden -PassThru
        try { [void]$engine.WaitForInputIdle(15000) } catch [InvalidOperationException] {}
        Start-Sleep -Milliseconds 1200
        $running = Find-RunningEngine
        if (!$running) { throw 'Wallpaper Engine did not start. Open it from Steam, then run this launcher again.' }
        $engineExe = $running.Path
    }

    $sessionId = (Get-Process -Id $PID).SessionId
    $bundledVersion = [Version](Get-Item -LiteralPath $bridge).VersionInfo.FileVersion
    $previous = Get-Process -Name ArcRelayTelemetry -ErrorAction SilentlyContinue |
        Where-Object { $_.SessionId -eq $sessionId -and $_.Path -and $_.MainModule.FileVersionInfo.ProductName -eq 'Arc Relay' -and [Version]$_.MainModule.FileVersionInfo.FileVersion -lt $bundledVersion } |
        Select-Object -First 1
    if ($previous) {
        $null = Start-Process -FilePath $bridge -ArgumentList '--stop' -WindowStyle Hidden -Wait
        if (!$previous.WaitForExit(10000)) { throw 'The previous Arc Relay companion is still saving its session. Run the launcher again in a moment.' }
    }
    $bridgeProcess = Start-Process -FilePath $bridge -WorkingDirectory (Split-Path -LiteralPath $bridge) -WindowStyle Hidden -PassThru
    $control = '-control openWallpaper -file "' + $project + '"'
    if ($Preview) { $control += ' -playInWindow "Arc Relay Launcher Preview" -width 1280 -height 720' }
    $request = Start-Process -FilePath $engineExe -ArgumentList $control -WorkingDirectory (Split-Path -LiteralPath $engineExe) -WindowStyle Hidden -PassThru
    if ($request.WaitForExit(6000) -and $request.ExitCode -ne 0) {
        throw "Wallpaper Engine returned exit code $($request.ExitCode)."
    }

    $readyBy = [DateTime]::UtcNow.AddSeconds(10)
    do {
        try {
            $snapshot = Invoke-RestMethod -Uri 'http://127.0.0.1:47831/telemetry' -TimeoutSec 2 -UseBasicParsing
            if ($snapshot.version -eq 1 -and $snapshot.cpu -and $snapshot.devices.streamId) { return }
        } catch {}
        if ($bridgeProcess.HasExited -and $bridgeProcess.ExitCode -ne 0) { break }
        Start-Sleep -Milliseconds 250
    } while ([DateTime]::UtcNow -lt $readyBy)
    throw 'Arc Relay opened, but its sensor bridge did not return a sample. Run telemetry\Start Telemetry.cmd to reconnect it.'
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Yellow
    exit 1
}

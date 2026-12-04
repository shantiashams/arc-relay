[CmdletBinding()]
param(
    [ValidateSet('Menu', 'Enable', 'Disable')]
    [string]$Action = 'Menu',
    [string]$StartupDirectory = [Environment]::GetFolderPath('Startup')
)

$ErrorActionPreference = 'Stop'
try {
    $bridge = Join-Path $PSScriptRoot 'ArcRelayTelemetry.exe'
    $shortcutFile = Join-Path $StartupDirectory 'Arc Relay Sensors.lnk'
    $label = 'Start the Arc Relay wallpaper sensor bridge at sign-in.'
    $shell = New-Object -ComObject WScript.Shell
    $exists = Test-Path -LiteralPath $shortcutFile -PathType Leaf
    $shortcut = $shell.CreateShortcut($shortcutFile)
    if ($exists -and $shortcut.Description -ne $label) {
        throw "An existing shortcut already uses $shortcutFile. Rename it before continuing."
    }
    if ($Action -eq 'Menu') {
        $status = if ($exists) { 'enabled' } else { 'disabled' }
        Write-Host "Arc Relay sensors at Windows sign-in are $status."
        Write-Host 'E = enable, D = disable, Enter = close'
        switch ((Read-Host 'Your choice').Trim().ToUpperInvariant()) {
            'E' { $Action = 'Enable' }
            'D' { $Action = 'Disable' }
            default { return }
        }
    }
    if ($Action -eq 'Enable') {
        if (!(Test-Path -LiteralPath $bridge -PathType Leaf)) { throw "Could not find $bridge" }
        [void][IO.Directory]::CreateDirectory($StartupDirectory)
        $shortcut.TargetPath = $bridge
        $shortcut.WorkingDirectory = $PSScriptRoot
        $shortcut.Description = $label
        $shortcut.Save()
        Write-Host 'Arc Relay sensors will start at your next Windows sign-in.'
    } else {
        if ($exists) { Remove-Item -LiteralPath $shortcutFile }
        Write-Host 'Automatic sensor startup is disabled.'
    }
    if (!$PSBoundParameters.ContainsKey('Action')) { [void](Read-Host 'Press Enter to close') }
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
}

# Upgrade an already-enabled installation. No setup, credentials or key changes.
$ErrorActionPreference = 'Stop'
$install = Join-Path $env:LOCALAPPDATA 'MYLIB-Backup'
$cfg = Get-Content -LiteralPath (Join-Path $install 'config.json') -Raw | ConvertFrom-Json
if (-not $cfg.Enabled -or $cfg.RetentionEnabled) { throw 'Expected an enabled existing backup with automatic retention disabled' }
$task = Get-ScheduledTask -TaskName 'MYLIB Daily Backup'
if ($task.State -eq 'Running') { throw 'Wait for the running backup to finish before installing the update' }
$files = @('engine.mjs','supabase-source.mjs','backup-monitor.mjs','fixtures.mjs','local-onedrive.mjs','local-cli.mjs','verify-cloud-test.mjs','Run-MYLIBBackup.ps1','Recover-MYLIBBackup.ps1','Setup-MYLIBBackup.ps1','README-Windows.md','Install-MYLIBBackupUpdate.ps1','Verify-MYLIBCloudBackup.ps1')
foreach ($name in $files) {
    if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot $name) -PathType Leaf)) { throw ('Missing reviewed file: ' + $name) }
}
function Read-PrivateValue([string]$name) {
    $s = (Get-Content -LiteralPath (Join-Path $install $name) -Raw).Trim() | ConvertTo-SecureString
    $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
    try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
}
try {
    $env:MYLIB_LOCAL_ONEDRIVE_ROOT = $cfg.OneDriveRoot
    $env:MYLIB_BACKUP_KEY = Read-PrivateValue 'backup-key.dpapi'
    $env:MYLIB_SUPABASE_ANON_KEY = $cfg.SupabasePublicKey
    $env:MYLIB_BACKUP_SOURCE_EMAIL = Read-PrivateValue 'source-email.dpapi'
    $env:MYLIB_BACKUP_SOURCE_PASSWORD = Read-PrivateValue 'source-password.dpapi'
    # Check actual credentials and authoritative inventory BEFORE replacing scripts.
    $result = & $cfg.NodeExecutable (Join-Path $PSScriptRoot 'local-cli.mjs') validate-source
    if ($LASTEXITCODE -ne 0) { throw 'Updated source completeness check failed; installation unchanged' }
    $inventory = $result | ConvertFrom-Json
    if ($inventory.identity -ne 'verified') { throw 'Updated source validation did not pass' }
    Disable-ScheduledTask -TaskName 'MYLIB Daily Backup' | Out-Null
    if ((Get-ScheduledTask -TaskName 'MYLIB Daily Backup').State -eq 'Running') { throw 'Task started during the update; wait and retry' }
    $kit = Join-Path $cfg.OneDriveRoot 'MYLIB-Recovery-Kit'
    New-Item -ItemType Directory -Path $kit -Force | Out-Null
    # No config.json, key, passwords or encrypted backup files are copied or removed.
    foreach ($name in $files) {
        $src = Join-Path $PSScriptRoot $name
        $dest = Join-Path $install $name
        if ((Resolve-Path -LiteralPath $src).Path -ne $dest) { Copy-Item -LiteralPath $src -Destination $dest -Force }
        Copy-Item -LiteralPath $dest -Destination (Join-Path $kit $name) -Force
    }
    Enable-ScheduledTask -TaskName 'MYLIB Daily Backup' | Out-Null
    Write-Host ('Updated backup source validated: ' + $inventory.buckets + ' buckets, ' + $inventory.files + ' files.')
    Write-Host 'MYLIB backup update installed. Original recovery key and credentials unchanged.'
    Write-Host ('New destination: ' + (Join-Path $cfg.OneDriveRoot 'MYLIB-Encrypted-Backups-Verified'))
    # Backfill the latest committed recovery point without exporting from Supabase.
    $reported = & $cfg.NodeExecutable (Join-Path $install 'local-cli.mjs') report-existing
    if ($LASTEXITCODE -eq 0) {
        Write-Host ('Backup monitoring registration: ' + $reported)
    } else { Write-Warning 'Backup installation is enabled, but registration is pending. A later scheduled retry will report the point.' }
    Write-Host 'Existing encrypted backup history has been preserved. No new backup download is required today.'
} finally {
    foreach ($name in @('MYLIB_LOCAL_ONEDRIVE_ROOT','MYLIB_BACKUP_KEY','MYLIB_SUPABASE_ANON_KEY','MYLIB_BACKUP_SOURCE_EMAIL','MYLIB_BACKUP_SOURCE_PASSWORD')) {
        Remove-Item "Env:$name" -ErrorAction SilentlyContinue
    }
}

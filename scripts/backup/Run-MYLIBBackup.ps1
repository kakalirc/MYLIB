# Runs only in the installing user's logged-on Windows session.
$ErrorActionPreference = 'Stop'
$folder = $PSScriptRoot
$configPath = Join-Path $folder 'config.json'
$status = Join-Path $folder 'LastBackupStatus.json'
$diagnostic = Join-Path $folder 'LastBackupDiagnostic.txt'
$nodeStarted = $false
$preflightCategory = 'local_preflight'
function Read-PrivateValue([string]$name) {
    $s = (Get-Content -LiteralPath (Join-Path $folder $name) -Raw).Trim() | ConvertTo-SecureString
    $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
    try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
}
try {
    $cfg = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
    if (-not $cfg.Enabled) { throw 'Backup has not been enabled' }
    $env:MYLIB_LOCAL_ONEDRIVE_ROOT = $cfg.OneDriveRoot
    $env:MYLIB_BACKUP_KEY = Read-PrivateValue 'backup-key.dpapi'
    $env:MYLIB_SUPABASE_ANON_KEY = $cfg.SupabasePublicKey
    $env:MYLIB_BACKUP_SOURCE_EMAIL = Read-PrivateValue 'source-email.dpapi'
    $env:MYLIB_BACKUP_SOURCE_PASSWORD = Read-PrivateValue 'source-password.dpapi'
    $env:MYLIB_LOCAL_BACKUP_ENABLED = 'true'
    $env:MYLIB_LOCAL_RETENTION_ENABLED = if ($cfg.RetentionEnabled) { 'true' } else { 'false' }
    $preflightCategory = 'onedrive_unavailable'
    if (-not (Test-Path -LiteralPath $cfg.OneDriveRoot -PathType Container)) { throw 'OneDrive folder unavailable' }
    if (-not (Get-Process OneDrive -ErrorAction SilentlyContinue)) { throw 'OneDrive sync client not running' }
    $preflightCategory = 'runner_failed'
    $nodeStarted = $true
    # Only child process environment; no key or password on the command line.
    $result = & $cfg.NodeExecutable (Join-Path $folder 'local-cli.mjs') backup 2> $diagnostic
    if ($LASTEXITCODE -ne 0) { throw 'Backup failed; no recovery point was reported as successful' }
    $summary = $result | ConvertFrom-Json
    @{ CheckedAt = (Get-Date).ToString('o'); Result = $summary } | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $status -Encoding UTF8
    exit 0
} catch {
    # Node reports its own failures; report a pre-Node error only where the
    # dedicated credentials were already available. Missing network = overdue alert.
    if (-not $nodeStarted -and $env:MYLIB_LOCAL_BACKUP_ENABLED -eq 'true' -and $env:MYLIB_BACKUP_SOURCE_PASSWORD) {
        try { & $cfg.NodeExecutable (Join-Path $folder 'local-cli.mjs') report-preflight-failure $preflightCategory 2>$null | Out-Null } catch {}
    }
    @{ CheckedAt = (Get-Date).ToString('o'); Error = 'Backup unavailable or failed. Check OneDrive sync, network and local configuration. Older recovery points were not pruned by a failed backup.' } | ConvertTo-Json | Set-Content -LiteralPath $status -Encoding UTF8
    exit 1
} finally {
    foreach ($name in @('MYLIB_LOCAL_ONEDRIVE_ROOT','MYLIB_BACKUP_KEY','MYLIB_SUPABASE_ANON_KEY','MYLIB_BACKUP_SOURCE_EMAIL','MYLIB_BACKUP_SOURCE_PASSWORD','MYLIB_LOCAL_BACKUP_ENABLED','MYLIB_LOCAL_RETENTION_ENABLED')) {
        Remove-Item "Env:$name" -ErrorAction SilentlyContinue
    }
}

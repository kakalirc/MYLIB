# Read-only pilot. Never edits the current backup task, config, encrypted data,
# Supabase account, or recovery key. One-time Microsoft consent is interactive.
param([string]$Date)
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT' -or $PSVersionTable.PSEdition -ne 'Desktop') { throw 'Run this test in Windows PowerShell 5.1 on the backup laptop.' }
if ($Date -and $Date -notmatch '^\d{4}-\d{2}-\d{2}$') { throw 'Use -Date YYYY-MM-DD.' }
$install = Join-Path $env:LOCALAPPDATA 'MYLIB-Backup'
$cfg = Get-Content -LiteralPath (Join-Path $install 'config.json') -Raw | ConvertFrom-Json
if (-not $cfg.Enabled -or $cfg.RetentionEnabled) { throw 'Expected the existing enabled backup with retention disabled.' }
if ((Get-ScheduledTask -TaskName 'MYLIB Daily Backup').State -ne 'Ready') { throw 'Wait until MYLIB Daily Backup is Ready.' }
if (-not (Test-Path -LiteralPath (Join-Path $cfg.OneDriveRoot 'MYLIB-Encrypted-Backups-Verified') -PathType Container)) { throw 'Original encrypted OneDrive folder is missing.' }
if (Get-ChildItem Env:RCLONE_* -ErrorAction SilentlyContinue) { throw 'Close this PowerShell and use a fresh session without RCLONE environment overrides.' }
$rclone = (Get-Command rclone.exe -ErrorAction Stop).Source
$version = & $rclone version
$versionMatch = [regex]::Match([string]($version | Select-Object -First 1), '^rclone v(\d+)\.(\d+)')
if ($LASTEXITCODE -ne 0 -or -not $versionMatch.Success) { throw 'Install the current official rclone Windows release first.' }
if ([int]$versionMatch.Groups[1].Value -lt 1 -or ([int]$versionMatch.Groups[1].Value -eq 1 -and [int]$versionMatch.Groups[2].Value -lt 64)) { throw 'Install the current rclone version; version 1.64 or newer is required.' }

# V2 intentionally never reuses the revoked V1 OAuth configuration.
$private = Join-Path $install 'cloud-verifier-v2'
$conf = Join-Path $private 'rclone.conf'
$passFile = Join-Path $private 'cloud-config-pass.dpapi'
$statusFile = Join-Path $private 'CloudPilotStatus.json'
$consentFile = Join-Path $private 'ReadOnlyConsent.txt'
# Keep OAuth credentials only in the local user profile; never in OneDrive.
New-Item -ItemType Directory -Path $private -Force | Out-Null
if ((Get-Item -LiteralPath $private).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'The cloud verifier folder must not be a junction or symlink.' }
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$acl = New-Object System.Security.AccessControl.DirectorySecurity
$acl.SetOwner($identity.User)
$acl.SetAccessRuleProtection($true,$false)
$rule = New-Object System.Security.AccessControl.FileSystemAccessRule($identity.User,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
$acl.AddAccessRule($rule)
# Apply only the modified owner/DACL, not the audit ACL (SACL).
[System.IO.Directory]::SetAccessControl($private, $acl)
$actualAcl = [System.IO.Directory]::GetAccessControl($private, [Security.AccessControl.AccessControlSections]'Access,Owner')
$actualRules = @($actualAcl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]))
if (-not $actualAcl.AreAccessRulesProtected -or $actualAcl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $identity.User.Value -or
    $actualRules.Count -ne 1 -or $actualRules[0].IdentityReference.Value -ne $identity.User.Value -or
    $actualRules[0].AccessControlType -ne 'Allow' -or $actualRules[0].FileSystemRights -ne 'FullControl') {
    throw 'Could not verify private configuration folder permissions.'
}
foreach ($f in @($conf,$passFile,$consentFile,$statusFile)) {
    if ((Test-Path -LiteralPath $f) -and ((Get-Item -LiteralPath $f).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Verifier files must not be symlinks.' }
}
function Read-DpapiValue([string]$path) {
    (Get-Content -LiteralPath $path -Raw).Trim() | ConvertTo-SecureString
}
function SecretText([Security.SecureString]$secret) {
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
    try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}
try {
    if (-not (Test-Path -LiteralPath $conf) -or (Get-Item -LiteralPath $conf).Length -eq 0) {
        if (Test-Path -LiteralPath $passFile) { throw 'Existing verifier password has no matching config. Stop and investigate rather than overwrite.' }
        Write-Host 'Create a NEW separate password for the encrypted rclone configuration (at least 16 characters). Do not use the MY LIB recovery key.'
        if (-not (Test-Path -LiteralPath $conf)) { New-Item -ItemType File -Path $conf | Out-Null }
        & $rclone config encryption set --config $conf
        if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $conf -PathType Leaf)) { throw 'Could not create encrypted rclone config. No Microsoft access was requested.' }
    }
    if ((Get-Item -LiteralPath $conf).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Rclone config must be a regular local file.' }
    if (Test-Path -LiteralPath $passFile -PathType Leaf) {
        $secret = Read-DpapiValue $passFile
    } else {
        $secret = Read-Host 'Re-enter your new rclone configuration password (NOT the recovery key)' -AsSecureString
        if ($secret.Length -lt 16) { throw 'Use a strong separate password of at least 16 characters.' }
    }
    $env:RCLONE_CONFIG_PASS = SecretText $secret
    & $rclone config encryption check --config $conf --ask-password=false | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Rclone configuration encryption could not be verified. No sign-in or read-back attempted.' }
    if (-not (Test-Path -LiteralPath $passFile)) {
        $secret | ConvertFrom-SecureString | Set-Content -LiteralPath $passFile -Encoding ASCII
    }
    $remotes = @(& $rclone listremotes --config $conf --ask-password=false)
    if ($LASTEXITCODE -ne 0) { throw 'Cannot verify the dedicated rclone configuration.' }
    if ($remotes.Count -gt 1 -or ($remotes.Count -eq 1 -and $remotes[0] -ne 'mylibverify:')) { throw 'Use only the dedicated MY LIB verification remote.' }
    if ($remotes.Count -eq 0) {
        # Important: disable_site_permission=true overrides custom scopes with
        # rclone's built-in read/write scope set. Explicitly keep it false.
        # Non-interactive creation stops at a question, before any sign-in.
        # Reconnect then opens the INTERACTIVE drive picker, rather than
        # repeatedly accepting the first (possibly invalid) drive.
        $init = & $rclone config create mylibverify onedrive access_scopes 'Files.Read offline_access' disable_site_permission false --non-interactive --config $conf --ask-password=false
        if ($LASTEXITCODE -ne 0) { throw 'Could not initialize the read-only remote.' }
        $first = ($init -join "`n") | ConvertFrom-Json
        if ($first.Option.Name -ne 'config_is_local' -or -not $first.State -or $first.Error) { throw 'Unexpected rclone initial configuration state. Stop before sign-in.' }
        Remove-Variable init,first -ErrorAction SilentlyContinue
    }
    # Inspect only redacted configuration and never print its contents.
    $review = (& $rclone config redacted mylibverify --config $conf --ask-password=false) -join "`n"
    if ($LASTEXITCODE -ne 0 -or $review -notmatch '(?m)^\s*type\s*=\s*onedrive\s*$' -or
        $review -notmatch '(?m)^\s*access_scopes\s*=\s*Files\.Read\s+offline_access\s*$' -or
        $review -notmatch '(?m)^\s*disable_site_permission\s*=\s*false\s*$') {
        throw 'The read-only scope configuration was not confirmed. Do not sign in.'
    }
    if (-not (Test-Path -LiteralPath $consentFile -PathType Leaf)) {
        Write-Host 'Microsoft sign-in will open. Choose the SAME personal OneDrive account.'
        Write-Host 'The requested authorization is Files.Read and offline access. It may cover other files. Cancel if Microsoft requests write, edit, delete, or broad organizational access.'
        Write-Host 'If asked to refresh the token or use the browser, choose yes.'
        Write-Host 'Choose OneDrive Personal or Business, then select the entry named OneDrive (personal), not Personal Vault, archive, or other drives.'
        if ((Read-Host 'Proceed with this read-only authorization? Type READONLY') -cne 'READONLY') { throw 'Sign-in cancelled.' }
        & $rclone config reconnect mylibverify: --config $conf --ask-password=false --onedrive-access-scopes 'Files.Read offline_access' --onedrive-disable-site-permission=false
        if ($LASTEXITCODE -ne 0) { throw 'Microsoft sign-in or drive selection failed. No backup task changes.' }
        if ((Read-Host 'Confirm Microsoft authorization was read-only and you selected your personal OneDrive. Type READONLY') -cne 'READONLY') { throw 'Authorization not confirmed. Revoke rclone access in your Microsoft account before retrying.' }
        'Read-only Microsoft consent confirmed for pilot v2' | Set-Content -LiteralPath $consentFile -Encoding ASCII
    }
    $review = (& $rclone config redacted mylibverify --config $conf --ask-password=false) -join "`n"
    if ($LASTEXITCODE -ne 0 -or $review -notmatch '(?m)^\s*type\s*=\s*onedrive\s*$' -or
        $review -notmatch '(?m)^\s*drive_type\s*=\s*personal\s*$' -or
        $review -notmatch '(?m)^\s*drive_id\s*=\s*\S+\s*$' -or
        $review -notmatch '(?m)^\s*access_scopes\s*=\s*Files\.Read\s+offline_access\s*$' -or
        $review -notmatch '(?m)^\s*disable_site_permission\s*=\s*false\s*$') {
        throw 'The dedicated remote was not confirmed as personal OneDrive with the requested read-only scopes. Stop; do not grant wider access.'
    }
    if ((Get-ScheduledTask -TaskName 'MYLIB Daily Backup').State -ne 'Ready') { throw 'The regular backup is currently running. Retry this pilot after it finishes.' }
    $env:MYLIB_LOCAL_ONEDRIVE_ROOT = $cfg.OneDriveRoot
    $env:MYLIB_BACKUP_KEY = SecretText (Read-DpapiValue (Join-Path $install 'backup-key.dpapi'))
    $env:MYLIB_RCLONE_EXE = $rclone
    $env:MYLIB_RCLONE_CONFIG = $conf
    Write-Host 'Verifying encrypted files from the OneDrive cloud using independent SHA-256 byte downloads. This may take several minutes. No data is downloaded from Supabase.'
    $argsForNode = @((Join-Path $PSScriptRoot 'cloud-readback-cli.mjs'))
    if ($Date) { $argsForNode += $Date }
    $result = & $cfg.NodeExecutable @argsForNode
    if ($LASTEXITCODE -ne 0) { throw 'Cloud read-back has not passed. No production changes or deletions were made.' }
    $receipt = $result | ConvertFrom-Json
    if ($receipt.cloudBackup -ne 'verified' -or $receipt.method -ne 'onedrive_sha256_readback') { throw 'Invalid cloud verification result.' }
    $result | Set-Content -LiteralPath $statusFile -Encoding UTF8
    Write-Host 'Independent OneDrive cloud verification PASSED. Original backup task and all recovery points are unchanged.'
    Write-Output $result
} finally {
    foreach ($name in @('RCLONE_CONFIG_PASS','MYLIB_LOCAL_ONEDRIVE_ROOT','MYLIB_BACKUP_KEY','MYLIB_RCLONE_EXE','MYLIB_RCLONE_CONFIG')) {
        Remove-Item "Env:$name" -ErrorAction SilentlyContinue
    }
    Remove-Variable secret,review -ErrorAction SilentlyContinue
}

# Run from the reviewed source/recovery kit, on the designated Windows laptop.
# Default: prepare portable recovery key + synthetic test; do NOT schedule production.
param(
    [switch]$Enable,
    [switch]$EnableRetention,
    [string]$OneDriveRoot,
    [string]$CloudTestFolder
)
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'This installer requires Windows and the OneDrive desktop sync application' }
if ($EnableRetention) { throw 'Automatic retention is disabled until a reliable automatic cloud verification method is available. No backup files were removed.' }
if (-not (Get-Process OneDrive -ErrorAction SilentlyContinue)) { throw 'Start OneDrive and sign in to your personal account first' }
$knownRoots = @($env:OneDriveConsumer,$env:OneDrive) | Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Container) } | Select-Object -Unique
if (-not $OneDriveRoot) { $OneDriveRoot = if ($env:OneDriveConsumer) { $env:OneDriveConsumer } else { $env:OneDrive } }
if (-not $OneDriveRoot -or -not (Test-Path -LiteralPath $OneDriveRoot -PathType Container)) { throw 'Personal OneDrive sync root was not detected' }
$OneDriveRoot = (Resolve-Path -LiteralPath $OneDriveRoot).Path
$approved = $false
foreach ($r in $knownRoots) { if ((Resolve-Path -LiteralPath $r).Path -eq $OneDriveRoot) { $approved = $true } }
if (-not $approved) { throw 'Select the root of the installed personal OneDrive account, not an arbitrary folder' }
Write-Host ('OneDrive destination: ' + (Join-Path $OneDriveRoot 'MYLIB-Encrypted-Backups-Verified'))
$answer = Read-Host 'Confirm this is your own intended Personal OneDrive account (type YES)'
if ($answer -cne 'YES') { throw 'Destination was not confirmed' }
$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $node) { throw 'Install Node.js 22 LTS or newer from https://nodejs.org/en/download, then run setup again' }
$ver = & $node --version
if ([int]($ver -replace '^v([0-9]+).*','$1') -lt 22) { throw 'Node.js 22 or newer is required' }
$install = Join-Path $env:LOCALAPPDATA 'MYLIB-Backup'
$cfgFile = Join-Path $install 'config.json'
$keyPath = Join-Path $install 'backup-key.dpapi'
$kit = Join-Path $OneDriveRoot 'MYLIB-Recovery-Kit'
$kid = Join-Path $kit 'Recovery-Key-ID.txt'
$backupFolder = Join-Path $OneDriveRoot 'MYLIB-Encrypted-Backups-Verified'
$hadConfig = Test-Path -LiteralPath $cfgFile
if ($hadConfig) {
    $old = Get-Content -LiteralPath $cfgFile -Raw | ConvertFrom-Json
    if ($old.OneDriveRoot -ne $OneDriveRoot) { throw 'Existing installation uses a different OneDrive root. Do not replace its configuration.' }
    if ($old.Enabled -and -not $Enable) { throw 'This laptop is already enabled. Existing configuration was left unchanged.' }
}
if ($Enable -and (Get-ScheduledTask -TaskName 'MYLIB Daily Backup' -ErrorAction SilentlyContinue)) {
    $task = Get-ScheduledTask -TaskName 'MYLIB Daily Backup'
    if ($task.State -eq 'Running') { throw 'A backup is currently running; wait before updating the configuration' }
}
New-Item -ItemType Directory -Path $install -Force | Out-Null
function Read-PlainSecure($secure) {
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}
function Confirm-Key([string]$key) {
    if ($key -notmatch '^[a-fA-F0-9]{64}$') { throw 'Recovery key must contain exactly 64 hexadecimal characters' }
    $key.ToLowerInvariant()
}
function Get-KeyID([string]$key) {
    $h = [Security.Cryptography.SHA256]::Create()
    try { ([BitConverter]::ToString($h.ComputeHash([Text.Encoding]::UTF8.GetBytes($key)))).Replace('-','').ToLowerInvariant() }
    finally { $h.Dispose() }
}
$persisted = Test-Path -LiteralPath $keyPath
$legacyFolder = Join-Path $OneDriveRoot 'MYLIB-Encrypted-Backups'
$legacyHistory = (Test-Path -LiteralPath $legacyFolder -PathType Container) -and @(Get-ChildItem -LiteralPath $legacyFolder -Force -Filter '*.enc').Count -gt 0
$remoteHistory = (Test-Path -LiteralPath $backupFolder -PathType Container) -and @(Get-ChildItem -LiteralPath $backupFolder -Force -Filter '*.enc').Count -gt 0
if ($persisted) {
    $key = Confirm-Key (Read-PlainSecure ((Get-Content -LiteralPath $keyPath -Raw).Trim() | ConvertTo-SecureString))
} elseif ($legacyHistory -or $remoteHistory -or (Test-Path -LiteralPath $kid)) {
    # Replacement laptop: NEVER generate new keys when encrypted backup history exists.
    $key = Confirm-Key (Read-PlainSecure (Read-Host 'Enter the original recovery key from your password manager/offline copy' -AsSecureString))
} else {
    $bytes = New-Object byte[] 32
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    $key = ([BitConverter]::ToString($bytes)).Replace('-','').ToLowerInvariant()
    [Array]::Clear($bytes,0,$bytes.Length)
    Write-Host ''
    Write-Host 'NEW RECOVERY KEY — displayed only on this laptop. Do not send it in chat or email.'
    Write-Host $key
    Write-Host 'Save it in your password manager AND a separate secure offline copy (e.g. sealed paper in a safe).'
}
if ((Test-Path -LiteralPath $kid) -and ((Get-Content -LiteralPath $kid -Raw).Trim() -ne (Get-KeyID $key))) { throw 'The key does not match the existing recovery key identifier' }
$verification = Confirm-Key (Read-PlainSecure (Read-Host 'Re-enter the key FROM YOUR SEPARATE RECOVERY COPY to verify it' -AsSecureString))
if ($verification -cne $key) { throw 'Recovery copy failed verification; no source backup or scheduled task was enabled' }
Remove-Variable verification -ErrorAction SilentlyContinue
$confirm = Read-Host 'Have you saved the key in two secure locations independent of this laptop? Type SAVED'
if ($confirm -cne 'SAVED') { throw 'Save the recovery key first; setup stopped safely' }
$files = @('engine.mjs','supabase-source.mjs','backup-monitor.mjs','fixtures.mjs','local-onedrive.mjs','local-cli.mjs','verify-cloud-test.mjs','Run-MYLIBBackup.ps1','Recover-MYLIBBackup.ps1','Setup-MYLIBBackup.ps1','README-Windows.md','Install-MYLIBBackupUpdate.ps1','Verify-MYLIBCloudBackup.ps1')
foreach ($f in $files) {
    $src = Join-Path $PSScriptRoot $f
    if (-not (Test-Path -LiteralPath $src -PathType Leaf)) { throw ('Reviewed setup file is missing: ' + $f) }
    if ((Resolve-Path -LiteralPath $src).Path -ne (Join-Path $install $f)) { Copy-Item -LiteralPath $src -Destination (Join-Path $install $f) -Force }
}
try {
    $env:MYLIB_BACKUP_KEY = $key
    $env:MYLIB_LOCAL_ONEDRIVE_ROOT = $OneDriveRoot
    # Validate all existing manifests with the supplied key before touching config.
    $history = & $node (Join-Path $install 'local-cli.mjs') status
    if ($LASTEXITCODE -ne 0) { throw 'Existing recovery history did not validate. No new key will be installed.' }
    $current = $history | ConvertFrom-Json
    if ($remoteHistory -and @($current.history).Count -eq 0 -and -not (Test-Path -LiteralPath $kid)) { throw 'Existing encrypted files have no valid recovery point or key identifier. Resolve before continuing.' }
    # Preserve the already verified recovery key before the synthetic test so an
    # interrupted setup can resume with the same key rather than generate another.
    if (-not $persisted) {
        ConvertTo-SecureString $key -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -LiteralPath $keyPath -Encoding ASCII
    }
    # Actual local recovery verification with synthetic data and the chosen key.
    $test = & $node (Join-Path $install 'local-cli.mjs') integration
    if ($LASTEXITCODE -ne 0) { throw 'Local encrypted recovery test failed' }
    $testResult = $test | ConvertFrom-Json
    if ($testResult.test -ne 'verified') { throw 'Synthetic recovery test did not report success' }
    # No key, password, or actual backup data is copied into the recovery kit.
    New-Item -ItemType Directory -Path $kit -Force | Out-Null
    foreach ($f in $files) { Copy-Item -LiteralPath (Join-Path $install $f) -Destination (Join-Path $kit $f) -Force }
    if (-not (Test-Path -LiteralPath $kid)) { Get-KeyID $key | Set-Content -LiteralPath $kid -Encoding ASCII }
    $cfg = @{ OneDriveRoot=$OneDriveRoot; NodeExecutable=$node; Enabled=$false; RetentionEnabled=$false; SupabasePublicKey=''; Schedule='11:00 IST; retries 14:00, 17:00, 20:00 and logon' }
    if (-not $hadConfig) { $cfg | ConvertTo-Json | Set-Content -LiteralPath $cfgFile -Encoding UTF8 }
    Write-Host 'Local encrypted recovery test passed.'
    Write-Host 'Automatic local sync confirmation is unavailable. Download the integration-test folder from OneDrive web to verify the cloud copy.'
    if (-not $Enable) { Write-Host 'Preparation complete. Production backup and Task Scheduler remain disabled.'; return }
    if (-not $CloudTestFolder) { $CloudTestFolder = Read-Host 'Enter the separate local folder containing the extracted MYLIB-Backup-Integration-Test download from OneDrive web' }
    if (-not (Test-Path -LiteralPath $CloudTestFolder -PathType Container)) { throw 'The downloaded cloud test folder is missing. No production backup was enabled.' }
    $origin = Read-Host 'Confirm the folder was downloaded from OneDrive web, not copied from local OneDrive (type CLOUDDOWNLOAD)'
    if ($origin -cne 'CLOUDDOWNLOAD') { throw 'Cloud download origin was not confirmed. No production backup was enabled.' }
    $cloudCheck = & $node (Join-Path $install 'local-cli.mjs') verify-cloud-test $CloudTestFolder
    if ($LASTEXITCODE -ne 0 -or ($cloudCheck | ConvertFrom-Json).cloudTest -ne 'verified') { throw 'Cloud round-trip recovery test failed. No production backup was enabled.' }
    Write-Host 'Downloaded OneDrive test files match the local encrypted files, and a recovery using your saved key passed.'
    $cfg.SupabasePublicKey = Read-Host 'Enter MY LIB Supabase publishable/anon key (NOT service-role key)'
    $sourceEmail = Read-Host 'Enter dedicated backup identity email' -AsSecureString
    $sourcePassword = Read-Host 'Enter dedicated backup identity password' -AsSecureString
    $env:MYLIB_SUPABASE_ANON_KEY = $cfg.SupabasePublicKey
    $env:MYLIB_BACKUP_SOURCE_EMAIL = Read-PlainSecure $sourceEmail
    $env:MYLIB_BACKUP_SOURCE_PASSWORD = Read-PlainSecure $sourcePassword
    $check = & $node (Join-Path $install 'local-cli.mjs') validate-source
    if ($LASTEXITCODE -ne 0 -or ($check | ConvertFrom-Json).identity -ne 'verified') { throw 'Dedicated backup identity was not verified; production was not enabled' }
    $sourceEmail | ConvertFrom-SecureString | Set-Content -LiteralPath (Join-Path $install 'source-email.dpapi') -Encoding ASCII
    $sourcePassword | ConvertFrom-SecureString | Set-Content -LiteralPath (Join-Path $install 'source-password.dpapi') -Encoding ASCII
    $cfg.Enabled = $true; $cfg.RetentionEnabled = $false
    $user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
    $powerShell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $action = New-ScheduledTaskAction -Execute $powerShell -Argument ('-NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File "' + (Join-Path $install 'Run-MYLIBBackup.ps1') + '"') -WorkingDirectory $install
    $triggers = @()
    foreach ($hour in @(11,14,17,20)) { $triggers += New-ScheduledTaskTrigger -Daily -At ((Get-Date).Date.AddHours($hour)) }
    $triggers += New-ScheduledTaskTrigger -AtLogOn -User $user
    $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 2) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    $null = Register-ScheduledTask -TaskName 'MYLIB Daily Backup' -Action $action -Trigger $triggers -Principal $principal -Settings $settings -Description 'Encrypted MY LIB backup to personal OneDrive; retry missed run at logon; no duplicate daily points' -Force
    $cfg | ConvertTo-Json | Set-Content -LiteralPath $cfgFile -Encoding UTF8
    if ((Get-TimeZone).Id -ne 'India Standard Time') { Write-Host 'Reminder: scheduled trigger times follow Windows local time. Set your preferred local daytime; IST cutoff is still checked.' }
    Write-Host 'MYLIB Daily Backup installed. Production is enabled. Retention: ' $cfg.RetentionEnabled
    Write-Host ('Status file: ' + (Join-Path $install 'LastBackupStatus.json'))
} finally {
    foreach ($name in @('MYLIB_BACKUP_KEY','MYLIB_LOCAL_ONEDRIVE_ROOT','MYLIB_SUPABASE_ANON_KEY','MYLIB_BACKUP_SOURCE_EMAIL','MYLIB_BACKUP_SOURCE_PASSWORD')) {
        Remove-Item "Env:$name" -ErrorAction SilentlyContinue
    }
    Remove-Variable key,sourceEmail,sourcePassword -ErrorAction SilentlyContinue
}

# Recovery requires only OneDrive access, trusted scripts and the original key.
# It never signs in to the source Supabase project or runs a database restore.
param(
    [string]$Date,
    [string]$Output,
    [switch]$List,
    [string]$OneDriveRoot
)
$ErrorActionPreference = 'Stop'
if (-not $OneDriveRoot) { $OneDriveRoot = if ($env:OneDriveConsumer) { $env:OneDriveConsumer } else { $env:OneDrive } }
if (-not $OneDriveRoot -or -not (Test-Path -LiteralPath (Join-Path $OneDriveRoot 'MYLIB-Encrypted-Backups-Verified') -PathType Container)) {
    throw 'Cannot find the original OneDrive backup folder. Sign in to OneDrive and sync the backup folder first.'
}
$node = (Get-Command node.exe -ErrorAction Stop).Source
$version = & $node --version
if ([int]($version -replace '^v([0-9]+).*','$1') -lt 22) { throw 'Node.js 22 or newer is required' }
$secret = Read-Host 'Enter the original 64-character recovery key from your password manager or offline copy' -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
try {
    $env:MYLIB_BACKUP_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
    $env:MYLIB_LOCAL_ONEDRIVE_ROOT = $OneDriveRoot
    if ($List) { & $node (Join-Path $PSScriptRoot 'local-cli.mjs') status }
    else {
        if (-not $Date -or -not $Output) { throw 'Specify -Date YYYY-MM-DD and -Output a new absolute non-OneDrive .json.gz file, or use -List' }
        & $node (Join-Path $PSScriptRoot 'local-cli.mjs') restore $Date $Output
    }
    if ($LASTEXITCODE -ne 0) { throw 'Recovery verification failed. Check the original key and sync completeness.' }
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
    Remove-Item Env:MYLIB_BACKUP_KEY,Env:MYLIB_LOCAL_ONEDRIVE_ROOT -ErrorAction SilentlyContinue
}

# Verify a genuine web download using the independent recovery key. No plaintext output.
param([Parameter(Mandatory=$true)][string]$CloudFolder,[string]$OneDriveRoot)
$ErrorActionPreference='Stop'
if (-not $OneDriveRoot) { $OneDriveRoot = if ($env:OneDriveConsumer) { $env:OneDriveConsumer } else { $env:OneDrive } }
if (-not $OneDriveRoot) { throw 'OneDrive root unavailable' }
if ((Read-Host 'Confirm this was downloaded from OneDrive web and extracted outside OneDrive (type CLOUDDOWNLOAD)') -cne 'CLOUDDOWNLOAD') { throw 'Cloud verification cancelled' }
$secret=Read-Host 'Enter original recovery key from your independent secure copy' -AsSecureString
$ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
try {
    $env:MYLIB_BACKUP_KEY=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
    $env:MYLIB_LOCAL_ONEDRIVE_ROOT=$OneDriveRoot
    $node=(Get-Command node.exe -ErrorAction Stop).Source
    & $node (Join-Path $PSScriptRoot 'local-cli.mjs') verify-cloud-production $CloudFolder
    if ($LASTEXITCODE -ne 0) { throw 'Cloud recovery verification failed' }
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
    Remove-Item Env:MYLIB_BACKUP_KEY,Env:MYLIB_LOCAL_ONEDRIVE_ROOT -ErrorAction SilentlyContinue
}

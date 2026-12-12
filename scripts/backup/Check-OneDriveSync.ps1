# Read-only Windows Cloud Files API: unknown or unsynced is NEVER confirmation.
param(
    [Parameter(Mandatory=$true)][string]$Root,
    [Parameter(Mandatory=$true)][string]$FileList
)
$ErrorActionPreference = 'Stop'
try {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
public static class MyLibCloudFile {
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, ExactSpelling=true, SetLastError=true)]
  static extern SafeFileHandle CreateFileW(string name, uint access, uint share, IntPtr security, uint disposition, uint flags, IntPtr template);
  [DllImport("cldapi.dll", ExactSpelling=true)]
  static extern int CfGetPlaceholderInfo(SafeFileHandle handle, int infoClass, IntPtr buffer, uint length, out uint returned);
  public static bool InSync(string path) {
    // FILE_READ_ATTRIBUTES; FILE_SHARE_READ | WRITE | DELETE; OPEN_EXISTING.
    using (var handle = CreateFileW(path, 0x80, 7, IntPtr.Zero, 3, 0, IntPtr.Zero)) {
      if(handle.IsInvalid) return false;
      IntPtr buffer = Marshal.AllocHGlobal(16384);
      try {
        uint returned;
        int hr = CfGetPlaceholderInfo(handle, 0, buffer, 16384, out returned);
        // BASIC_INFO begins with 32-bit PinState, followed by InSyncState.
        return hr >= 0 && returned >= 8 && Marshal.ReadInt32(buffer, 4) == 1;
      } finally { Marshal.FreeHGlobal(buffer); }
    }
  }
}
'@
    $items = @(Get-Content -LiteralPath $FileList -Raw | ConvertFrom-Json)
    if ($items.Count -lt 1) { throw 'No files to check' }
    foreach ($name in $items) {
        if ($name -cnotmatch '^(snap-\d{4}-\d{2}-\d{2}|(blob|db)-[a-f0-9]{64})\.enc$') { throw 'Invalid backup name' }
        $path = Join-Path $Root $name
        if (-not (Test-Path -LiteralPath $path -PathType Leaf) -or -not [MyLibCloudFile]::InSync($path)) {
            Write-Output 'SYNC_PENDING'
            exit 0
        }
    }
    Write-Output 'SYNC_CONFIRMED'
} catch {
    Write-Output 'SYNC_UNKNOWN'
    exit 0
}

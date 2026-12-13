# MY LIB independent OneDrive cloud verification pilot v2

This is an additive **read-only test** for the installed Windows V5 backup system.
It does not replace your backup scripts, change the scheduled task, run a
Supabase backup or restore, or delete anything.

## Before running

1. Install the current official Windows rclone release. In PowerShell:
   `winget install --id Rclone.Rclone --exact`
   Official instructions: https://rclone.org/install/#winget
   Reopen PowerShell when the installation completes. Run `rclone version`.
   Stop if the security software warns; never disable or bypass it.
2. If you attempted the first pilot, stop it and revoke rclone in your Microsoft connected apps before using v2. V2 uses a fresh private configuration and never uses the previous token.
   Extract this pilot ZIP into a new local folder, e.g. C:\MYLIBCLOUD7.
3. Check that MYLIB Daily Backup is Ready, and wait for OneDrive synchronization.
4. From the extracted, reviewed kit, run `./Test-MYLIBCloudVerification.ps1`.
   If permitted, use RemoteSigned for this PowerShell process and unblock only
   the verified downloaded pilot script. Do not make a permanent execution
   policy change.
5. Rclone asks for a NEW separate configuration password; use a strong password
   of at least 16 characters (not the MY LIB recovery key). Re-enter it securely
   when asked. It protects the local OAuth config, not the backup data.
6. When prompted, type READONLY. Choose Yes for browser sign-in and token refresh if prompted. Choose OneDrive Personal or Business and then the entry named OneDrive (personal); do not choose Personal Vault, archive, or other drive IDs. Confirm the drive and complete the second READONLY confirmation only if the consent screen actually requested read-only access. On the Microsoft browser sign-in page choose
   the **same personal OneDrive account** as the installed backup client.
   Rclone requests Files.Read and offline_access (refreshable read-only access).
   The legacy disable_site_permission option is explicitly false because true overrides custom scopes with read/write permissions. The provider permission may cover other personal files; MY LIB limits its
   commands to the encrypted backup folder. Cancel if Microsoft requests
   write/edit/delete or broad organizational access. Never share tokens,
   passwords, the encryption key, or screenshots containing them.
7. Wait until the independent read-back reports PASSED. Share only the final
   numeric JSON receipt; no credentials or file contents are needed.

The original recovery key is read from the existing Windows DPAPI-protected
copy without printing it. Rclone's separate OAuth configuration is encrypted
and kept under `%LOCALAPPDATA%\MYLIB-Backup\cloud-verifier-v2`, not OneDrive,
Personal Vault, GitHub or the recovery kit. Its password is protected by
Windows DPAPI. A replacement laptop reauthorizes rclone; the original
MY LIB recovery process continues to work without rclone.

## What is verified

The test first authenticates and decrypts the local manifest, database snapshot,
and all unique Storage blobs for the latest complete point. It computes SHA-256
over those exact encrypted bytes, then rclone directly downloads every required
encrypted cloud file and verifies the SHA-256. A complete matching-file report
is mandatory. A missing, corrupt, mismatched, or inaccessible file fails closed.
Rclone does not inherit the recovery key or Supabase credentials.

This does NOT transfer any data from Supabase. It reads the encrypted backup from
OneDrive (roughly 300 MB for the initial point, plus database/manifest overhead),
so it uses your internet connection. No plaintext package is written.
The real OneDrive OAuth/remote integration must pass this laptop pilot before
a scheduled verifier is enabled. This pilot has no scheduled verifier yet.

## Retention

The result includes a read-only preview of the newest 30 successful dates and
older candidate dates. It cannot delete old snapshots or shared Storage blobs.
Automatic deletion is still disabled. A future retention implementation must
independently verify the exact union of encrypted files referenced by the
newest 30 points, pass an isolated recovery drill, and be explicitly enabled.
A missing or unverified dependency must block recycling.

## Retry

If the test fails, leave the V5 scheduled backup intact. Wait for sync or
resolve the read-only authorization with the developer; rerun only this pilot.
If you no longer wish to authorize rclone, revoke its access in your Microsoft
account's connected app permissions. Never delete files in the encrypted backup
folder to resolve a verification failure.

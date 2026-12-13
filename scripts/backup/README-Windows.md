# MY LIB Windows OneDrive Backup & Recovery Kit

## Keep this independently of one laptop

Download the reviewed code from the private repository:
https://github.com/kakalirc/MYLIB-backup-private

Use the files in `scripts/backup/`. The installation copies only trusted scripts and these instructions into `OneDrive/MYLIB-Recovery-Kit` and copies the runner to `%LOCALAPPDATA%\MYLIB-Backup`. The kit contains a key **identifier** (fingerprint), never the encryption key or credentials. Keep an offline copy of the trusted kit as well. Before executing a synced kit on a replacement laptop, compare it with the reviewed repository or your trusted offline copy.

The encrypted recovery points are in `OneDrive/MYLIB-Encrypted-Backups-Verified`. In OneDrive, mark the encrypted backup folder "Always keep on this device" on the designated laptop and let it fully synchronise before using it. No Microsoft Entra registration is required; the existing OneDrive sync client is used.

## The recovery key — important

The first setup creates a random 256-bit key (64 hexadecimal characters) on your own laptop. It is displayed locally once and must be saved in **two independent secure locations**:
- Your password manager (a secure note labelled MY LIB Backup Recovery Key).
- An offline secure copy such as a sealed printed copy in a safe or an encrypted offline drive.

The script requires you to re-enter the number FROM YOUR SEPARATE COPY and verifies it. Windows also stores a DPAPI-encrypted copy bound to your Windows account/computer in `%LOCALAPPDATA%\MYLIB-Backup\backup-key.dpapi` for unattended runs. That DPAPI file **cannot be used on a different laptop**. Never email, chat, commit, upload or otherwise share the unencrypted key. If all key copies are lost, AES-256 encrypted backups are unrecoverable.

The separate Supabase backup account password is also protected by Windows DPAPI, not written to OneDrive or GitHub. The password is not needed to decrypt or reconstruct an already existing backup.

## Monitoring upgrade (v5)

If the v4 complete backup is already installed and verified, extract the v5 update into a new local folder and run `Install-MYLIBBackupUpdate.ps1` when the scheduled task is Ready. The update preserves the same encrypted OneDrive folder, config, original key, source credentials, schedule, and retention setting. It checks the latest existing encrypted manifest and reports its metadata to MY LIB; it does not download the database or Storage again. Open Superadmin → Automated Backup Monitoring to see the overview, recovery points, and attempt history. Paste the JSON result of the already completed offline check to record the manual OneDrive confirmation.

The monitoring API accepts only numeric totals, recovery date, type, timestamp, and enumerated diagnostic categories. No backup file paths, student records, credentials or encryption key are sent. Status reporting is best-effort: failure to report does not invalidate a locally completed backup; a later same-day retry can register the existing recovery point without re-downloading. If the laptop is offline the app may show overdue or unreported, not a fabricated failure.

Automatic cloud verification and automatic recycling are still disabled. A manual cloud receipt applies only to its matching recovery point, not other dates. The dashboard is not a live listing of OneDrive; private metadata is separate from the public-table backup.

## Upgrade from the original backup installation

The original `MYLIB-Encrypted-Backups` folder is retained without changes because it may omit files that were hidden by a restrictive Storage policy. The new `MYLIB-Encrypted-Backups-Verified` folder starts a fresh full recovery history. The original recovery key, credentials, and task schedule continue unchanged.

After the server-side migration is deployed, extract the reviewed update into a **new** local folder. When the existing task is not running, run `./Install-MYLIBBackupUpdate.ps1`. It validates the already saved backup identity and compares the entire visible inventory with privileged authoritative bucket counts before updating the installed scripts and non-secret recovery kit. If installation reports an error, stop and investigate rather than re-running setup or changing credentials. No retention is enabled. Start the existing task manually; the first full backup must include all available Storage objects.

After the new backup completes and syncs, download the entire **MYLIB-Encrypted-Backups-Verified** folder from OneDrive web to a separate local directory, extract it, and run `./Verify-MYLIBCloudBackup.ps1 -CloudFolder "C:\MYLIBCLOUDVERIFIED"` (adjust to the folder directly holding the encrypted files). It uses the independent recovery key, matches the latest encrypted manifest to the local one, verifies every required encrypted dependency and database count, and does not write plaintext to disk. This is an independent cloud recovery validation, not an automatic proof for later backups or permission to prune.

## First-time setup

1. Make sure personal OneDrive is installed and signed in. Install Node.js 22 LTS or newer from https://nodejs.org/en/download if not already installed.
2. Obtain the reviewed code and execute `Setup-MYLIBBackup.ps1` from its `scripts/backup` directory. Inspect the source; do not bypass Windows security policy. If permitted by your organisation, set only the current PowerShell process to RemoteSigned (`Set-ExecutionPolicy -Scope Process -ExecutionPolicy RemoteSigned`) and unblock only the verified downloaded scripts in the extracted kit if Windows marks them as downloaded from the internet. The scheduled task uses RemoteSigned for its own process; no persistent policy change is made.
3. Confirm the correct OneDrive root. Save and verify both independent recovery key copies. Setup verifies a synthetic encrypted backup and local recovery package, copies the non-secret recovery kit to OneDrive and saves the protected local key. Preparation does not schedule or access production data.
4. After OneDrive syncs, independently download the entire `MYLIB-Backup-Integration-Test` folder from OneDrive on the web. Extract it outside any OneDrive folders (for example `C:\MYLIBCLOUDTEST`); point setup at the folder that directly contains the four `.enc` files. Do not substitute a local copy of the synced folder. The dedicated Supabase identity must be provisioned and tested first.
5. Run `Setup-MYLIBBackup.ps1 -Enable -CloudTestFolder "C:\MYLIBCLOUDTEST"` (adjust the path as needed). Setup confirms the web-download origin, compares the downloaded encrypted bytes to the local test files and reconstructs a test recovery using your original key. Only then does it ask for the scoped backup account and install the task.
6. Automatic recycling is currently disabled. The previous on-device runtime compilation sync checker was retired after a security-product detection. Do not restore or run the quarantined helper or disable antivirus; it is not included or used in this kit. A reliable automatic cloud verification method and isolated full recovery drill are required before automatic deletion can be enabled.

The Windows task runs at 11 AM (IST on an India-time-zone laptop), retries at 2 PM, 5 PM and 8 PM and on logon. It runs in the installing user's interactive Windows session, so OneDrive can synchronise. Missed days are caught up as soon as the user next logs in and OneDrive and internet are available. Already-completed dates are never downloaded twice. If the laptop is switched off all day, that day cannot be backed up retroactively.

The task result is saved locally at `%LOCALAPPDATA%\MYLIB-Backup\LastBackupStatus.json`. A locally verified point is **not** yet proof of cloud sync. The status deliberately reports cloud sync pending or unknown until separately verified through OneDrive web. The task copies encrypted data into the OneDrive client folder and does not remove recovery points automatically. Check the cloud folder and periodically reconstruct a downloaded recovery point outside the OneDrive root; older files accumulate safely until a reviewed retention method is available.

## Change laptops / emergency recovery

1. On the old laptop, disable the 'MYLIB Daily Backup' task if possible and let OneDrive finish syncing. Only one laptop should be designated as the backup writer. Do not delete the OneDrive folder.
2. On the new laptop, sign in to the **same** OneDrive account, allow the backup folder/kit to sync, and install Node.js 22 or newer.
3. Obtain the reviewed recovery kit from GitHub or your verified offline copy (the non-secret kit is also in OneDrive). Run the following in PowerShell from its directory:
   - `./Recover-MYLIBBackup.ps1 -List` to verify the existing recovery history.
   - `./Recover-MYLIBBackup.ps1 -Date 2026-12-13 -Output C:\SecureRecovery\MYLIB-recovered.json.gz` (replace date and use an existing private, non-OneDrive destination). Enter your original recovery key when prompted. The tool refuses to overwrite an existing file and verifies database/file checksums.
4. Recover to an isolated Supabase project first; never restore to production without explicit approval. The logical package retains public tables and Storage objects, but not Supabase Auth passwords, excluded secrets, or the complete database schema. Corresponding Auth users and repo migrations are separately needed.
5. To continue backups on the replacement laptop, run setup, enter the original recovery key, re-enter it from the recovery copy, verify the existing manifest, and reconfigure the dedicated source identity. The same encrypted Storage blobs and prior recovery points are reused. No new encryption key is generated when old backups or key ID exist.
6. If the previous laptop is stolen, revoke its dedicated database credentials; reconfigure a replacement identity/password. Key rotation is a separate planned operation and must not discard the key required for old recovery points.

Do not rely only on a local OneDrive folder; periodically verify files in the OneDrive web interface and test a recovery with your independent key copy.

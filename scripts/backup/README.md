# MY LIB daily encrypted recovery points

**Status:** implementation and fixture tests; production scheduling remains off. No production data, source user, Microsoft consent, Cloudflare token store, or GitHub secrets are created by this code. The production SQL candidate is outside the Supabase migrations directory and is not applied by a web deployment.

## Design

- 11:00 India time daily (`30 5 * * *` UTC): consistent, credential-redacted snapshot of every public app table using the existing backup API. Required app schema and migrations remain in GitHub.
- Sunday (or after a missed full run, as soon as seven days have elapsed): download and hash every Storage file. On other days, fetch only new or changed objects using both ETag and modification timestamp plus metadata; ambiguous metadata forces download. Deleted objects are absent from the new point but kept for prior points.
- Each date has a complete encrypted manifest, a daily logical DB snapshot, and references to content-addressed encrypted file blobs. Unchanged files are stored only once, not copied 30 times. All new uploads are read back and verified before publishing the manifest.
- AES-256-GCM with random nonce and authenticated object name; independent HKDF-derived encryption and keyed naming keys. No original student/file names are visible in OneDrive. Keep a separate safe copy of the backup encryption key in a password manager or other offline secure store. Without it, backups cannot be recovered.
- The 30 newest successful dates are retained when retention is explicitly enabled; a failed backup never triggers deletion. Every retained manifest and referenced object is checked before cleanup. Only recognized encrypted backup names in the dedicated app folder can be removed. No ordinary OneDrive files are accessed.
- PostgreSQL tables are consistent with one another. Storage is a separate service, so there is no cross-service transaction. The inventory is checked before and after transfer; if it changes, the run fails and leaves prior recovery points untouched.
- Restore reconstructs a standard MY LIB `.json.gz` package locally, verifying each file; it does not call production restore. Supabase Auth identities/password hashes and excluded secrets are not part of this logical application backup. Recovery to a brand-new Supabase project needs corresponding Auth users, the repository migrations and separately secured integration credentials. Test actual restore in isolation before relying on it.
- Scheduled GitHub runs may be delayed by the platform. Configure failure notifications and check daily recovery history; a skipped/failing day is not a recovery point.

## Windows laptop alternative

If the user has personal OneDrive installed on Windows, use [the portable Windows backup and recovery kit](README-Windows.md). This avoids Microsoft Entra OAuth; the Windows task runs at 11 AM and retries during the day or upon logon. The cloud-hosted workflow remains disabled.

## One-time installation — private runner only

MYLIB is a public source repository. **Never put production credentials into public repository variables or commit them to any repository.** The workflow refuses production execution in a public repository even if the enable variable is set. Create a dedicated private backup repository or equivalent private trusted runner; copy this reviewed `scripts/backup/` bundle and `.github/workflows/mylib-onedrive-backup.yml` there from a pinned reviewed commit. Restrict write/admin access to the owner. Use private-repository Actions secrets, no collaborators with workflow write access, and only trusted main-branch workflow execution. Private-repository deployment environments require paid GitHub plans, so this runner deliberately does not depend on them. Confirm GitHub Actions usage limits; no paid runner is required for the intended workload but confirm actual minutes.

1. Verify the isolated PostgreSQL and JavaScript tests. Audit any existing Auth/RLS policies and RPCs accessible to a user without a profile. Apply `automation-principal.sql` only after that release review and an isolated Supabase-compatible permission test. It grants only backup start/page/finish and Storage SELECT to a separately allowlisted Auth identity; explicitly denies that reserved identity Storage mutations. It preserves the existing Superadmin path and never provisions an account. Do not use an existing Superadmin login or the service-role key.
2. Securely create a dedicated Auth account with a strong generated password, no app profile, and allowlist its user UUID in `backup_private.automation_principals`. Confirm its identity helper, Storage reads, denied Storage mutations, snapshot ownership, and lack of application write permissions.
3. In Microsoft Entra, register an application for personal Microsoft accounts only, allow public-client device authorization, and request only delegated `Files.ReadWrite.AppFolder` and `offline_access`. Authorize it using **your own** Microsoft account. Do not grant full-drive scopes. The app folder appears in OneDrive under Apps / the registered application name.
4. Deploy the dedicated `token-state-worker.mjs` to a Cloudflare Worker named `mylib-backup-token-state`, bound to a separate KV namespace as `BACKUP_TOKEN_STATE`. Set a random 64-character hex secret `MYLIB_STATE_TOKEN` on the Worker through the secure secret UI. It exposes only one encrypted KV value at `/v1/refresh` and denies all access before the secret is set. The runner never receives an account-wide Cloudflare API credential. Generate two further independent 32-byte hex keys securely (e.g. `openssl rand -hex 32` three times total). Never paste tokens or keys into chat or logs.
5. Provide the variables/secrets below through a private local environment for the one-time connection. Run `node scripts/backup/cli.mjs connect` locally and complete Microsoft device authorization. It stores the rotated refresh token encrypted and displays the app-root ID. Verify that the folder is in your intended personal OneDrive; set the app-root ID to bind future runs to that exact destination. Run `node scripts/backup/cli.mjs integration` with only non-production fixture data (isolated OneDrive test folder), and verify the package and app-folder permission. If consent or an AppFolder API call fails, do not broaden scope automatically.
6. Configure the private runner's repository Actions secrets and variables. Run one manually approved non-retention production backup after verifying the exact identity, project and destination. Inspect `node scripts/backup/cli.mjs status` locally with secrets loaded, test recovery to a new secure local file, and verify application restore on an isolated Supabase project. Only then set enable and retention flags. Retention is independently gated, so keep it false until recovery and retention are approved.
7. Monitor successful backups, Microsoft authorization expiry/revocation, storage, GitHub runner minutes, and overall Supabase egress before changing the Supabase plan.

## Environment configuration

Non-secret private-runner variables:

- `MYLIB_SUPABASE_URL`: the MY LIB project URL (exactly `https://kqkojscbaycolaioyarh.supabase.co` for production CLI).
- `MYLIB_ONEDRIVE_CLIENT_ID`, `MYLIB_ONEDRIVE_APP_ROOT_ID`.
- `MYLIB_CF_STATE_URL`: the dedicated Worker HTTPS endpoint ending in `/v1/refresh`.
- `MYLIB_ONEDRIVE_BACKUP_ENABLED`: false until verification; switch to true for the first authorized production run.
- `MYLIB_ONEDRIVE_BACKUP_RETENTION_ENABLED`: false until successful test and authorization; switch to true for rolling cleanup.

Private repository Actions secrets (never commit or print):

- `MYLIB_SUPABASE_ANON_KEY` (publishable/anon only, not service-role).
- `MYLIB_BACKUP_SOURCE_EMAIL`, `MYLIB_BACKUP_SOURCE_PASSWORD`: dedicated account only.
- `MYLIB_BACKUP_KEY` and `MYLIB_ONEDRIVE_TOKEN_KEY`: independent random 32-byte hexadecimal keys.
- `MYLIB_CF_STATE_TOKEN`: the same narrow Worker secret `MYLIB_STATE_TOKEN`; not a Cloudflare API token.

Do not store a personal administrator password or OneDrive access/refresh token directly in the repository. OAuth rotates the refresh token and the encrypted KV state is saved on every exchange. Revocation/expiry stops the run rather than deleting any backups; the owner can reconnect locally.

## Commands

- `node scripts/backup/check.mjs`: synthetic encryption, changes, dates, integrity, failed-run safety, 30-day retention and reconstruction tests.
- `node scripts/backup/check-adapters.mjs`: mock Supabase / Graph / KV protocol and permission checks.
- `node scripts/backup/cli.mjs connect`: one-time local interactive Microsoft app-folder consent.
- `node scripts/backup/cli.mjs integration`: synthetic OneDrive upload + recovery, no Supabase data.
- `node scripts/backup/cli.mjs backup`: gated real daily backup on trusted private runner.
- `node scripts/backup/cli.mjs status`: private verified history with file/download/reuse counts.
- `node scripts/backup/cli.mjs restore YYYY-MM-DD /secure/path/MYLIB-recovered.json.gz`: local verified recovery package; refuses overwrite. Keep the decrypted file secure; never upload or commit it into GitHub.

The CI workflow tests the actual candidate SQL in a disposable PostgreSQL service with mocked Supabase identity/Storage fixtures. This is not a substitute for testing the real Supabase Auth, PostgREST and Storage policies with a dedicated isolated identity, and does not enable production automation.

# MY LIB cloud dashboard reporting add-on

Prerequisites: V5 backup and the successful, automatically scheduled V1 cloud
verifier (installed under `%LOCALAPPDATA%\MYLIB-Backup\cloud-verifier-v2\automatic-v1`).
The Superadmin dashboard and scoped server migration must be deployed first.

This is a **third, separate scheduled task**. No modifications to the V5 backup
or its task, the cloud verifier or its task, the recovery points, OneDrive
credentials, or retention. The reporter does not connect to Microsoft, perform
a database backup, upload data, or need the recovery key. It reuses the existing
dedicated Supabase backup identity and publishable key; its password is read
on the laptop from Windows DPAPI only during the task. It only sends the
whitelisted receipt totals, timestamps, enumerations and schedule observation
to the dedicated telemetry RPC. No new consent or credentials are requested.

In a fresh Windows PowerShell 5.1 window, extract the reviewed kit into a new
local folder, e.g. C:\MYLIBCLOUD9, then:

    cd C:\MYLIBCLOUD9
    Set-ExecutionPolicy -Scope Process -ExecutionPolicy RemoteSigned
    Get-ChildItem -Filter *.ps1 | Unblock-File
    .\Install-MYLIBCloudReporting.ps1

After one minute:

    .\Get-MYLIBCloudReportingStatus.ps1

Wait for Ready and LastTaskResult 0 with Report.State reported. Code 2 means
one or more typed reports remain pending (the recovery point metadata may not
yet have been registered by V5); a later attempt retries. Code 1 means network,
authorization or local setup failure. In all cases V5 and cloud verification
continue independently.

In MY LIB open Superadmin → Automated Backup Monitoring → Cloud verification.
The first receipt may be labelled "laptop test" (the unattended acceptance
test); future receipts are labelled scheduled verification. A prior verified
receipt is historical evidence and not proof every cloud file remains available
now. Manual receipts are separate.

The reporter runs every 30 minutes from 10:10 through 23:40 IST and on logon
while the laptop is logged on. It also starts immediately when installed.
An unavailable/stale report is never presented as fresh proof. It retains a
local acknowledgement journal to retry undelivered dated receipts; the server
matches each receipt against an already-reported local recovery point and
rejects conflicts. Attempt history contains observed statuses, not every
possible intermediate attempt. No automatic deletion.

To pause reporting only:

    Disable-ScheduledTask -TaskName 'MYLIB Cloud Dashboard Reporting'

It skips reporting when V5 is running, to avoid interfering with the dedicated backup identity’s active session. This does not pause the other two tasks. The standalone reporter cannot restore
or test disaster recovery. An independent isolated restore drill remains pending.


## Existing installation: one-time maintenance dashboard update

Run Update-MYLIBCloudReporting.ps1 from the extracted update on the backup laptop.
It replaces only the existing dashboard reporter code, keeps the existing
30-minute daytime/logon schedule and acknowledgement journal, and starts the
reporting task. If the task is running, wait for it to finish.
Get-MYLIBCloudReportingStatus.ps1 should show State reported and Maintenance reported.
The server update must already be deployed. A pending/unavailable maintenance
report does not mean backup or cloud verification has failed.

The new snapshot is bounded operational metadata: D: total/available capacity,
local encrypted manifest counts/date ranges, archive directory/ACL health,
retention task state, pending journal indicators, and fixed historical test
receipt outcomes/dates. It never sends file paths, ciphertext, recovery keys,
passwords, tokens, source rows, raw status JSON, or free-text errors.
Inventory does not read, hydrate or hash recovery file contents. It is not
recovery proof. The existing maintenance lock avoids conflicting inventory
observations. If unavailable or busy, unknown counts remain unknown.
The report is read-only on the app; no additional backup or deletion task.
A receipt older than 90 minutes is marked stale; this can be normal overnight
or while the laptop is off. No daily manual operation is required.

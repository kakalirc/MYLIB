# Separate metadata reporter; never starts or modifies V5/cloud verification.
$ErrorActionPreference='Stop'
$verifier=Join-Path $env:LOCALAPPDATA 'MYLIB-Backup\cloud-verifier-v2\automatic-v1'
. (Join-Path $verifier 'CloudVerifierCommon.ps1')
$reporter=Join-Path $verifier 'dashboard-reporter-v1'
$status=Join-Path $reporter 'LastReportingStatus.json'
$ready=$false
$code=1
try {
    Assert-Windows
    Assert-AutoFolder
    Assert-RealPath $reporter $true
    if ($PSScriptRoot -ne $reporter) { throw 'Run the installed reporter only.' }
    $acl=[IO.Directory]::GetAccessControl($reporter,[Security.AccessControl.AccessControlSections]'Access,Owner')
    $rules=@($acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]))
    if ($acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $UserIdentity.User.Value -or $rules.Count -ne 1 -or $rules[0].IdentityReference.Value -ne $UserIdentity.User.Value -or $rules[0].AccessControlType -ne 'Allow' -or $rules[0].FileSystemRights -ne 'FullControl') { throw 'Reporter directory permissions invalid.' }
    $ready=$true
    # Do not create a fresh Auth session while V5's source session is in use.
    # Also avoid the exact daily V5 trigger minute and a new logon race.
    $v5=Get-ScheduledTask -TaskName $BackupTaskName -ErrorAction SilentlyContinue
    $ist=Get-IstNow
    if ($v5 -and ($v5.State -eq 'Running' -or ($ist.Hour -in @(11,14,17,20) -and $ist.Minute -lt 3))) {
        Write-SafeJson $status @{CheckedAtUtc=[DateTime]::UtcNow.ToString('o');State='waiting_for_backup_task'}
        exit 2
    }
    $cfg=Read-SafeJson (Join-Path $InstallRoot 'config.json')
    if ($cfg.Enabled -ne $true -or $cfg.RetentionEnabled -ne $false -or -not [IO.Path]::IsPathRooted([string]$cfg.NodeExecutable) -or -not (Test-Path -LiteralPath $cfg.NodeExecutable -PathType Leaf)) { throw 'Existing V5 configuration not available.' }
    $task=Get-ScheduledTask -TaskName $CloudTaskName -ErrorAction SilentlyContinue
    $state=if($task){([string]$task.State).ToLowerInvariant()}else{'missing'}
    if ($state -notin @('ready','running','disabled','missing')) { $state='other' }
    $enabled=[bool]($task -and $state -in @('ready','running') -and @($task.Triggers | Where-Object { $_ -and $_.Enabled }).Count -gt 0)
    # Collect metadata before reading any credential. No recovery key is used.
    $env:MYLIB_MAINTENANCE_REPORT=''
    try {
        . (Join-Path $reporter 'Collect-MYLIBMaintenance.ps1')
        $env:MYLIB_MAINTENANCE_REPORT=Get-MYLIBMaintenanceReport $cfg | ConvertTo-Json -Compress -Depth 4
    } catch {}
    $env:MYLIB_CLOUD_TASK_STATE=$state
    $env:MYLIB_CLOUD_SCHEDULE_ENABLED=if($enabled){'true'}else{'false'}
    $env:MYLIB_CLOUD_VERIFIER_ROOT=$verifier
    $env:MYLIB_CLOUD_REPORTER_ROOT=$reporter
    $env:MYLIB_CLOUD_PUBLIC_KEY=$cfg.SupabasePublicKey
    $env:MYLIB_CLOUD_REPORT_EMAIL=Read-Secret (Join-Path $InstallRoot 'source-email.dpapi')
    $env:MYLIB_CLOUD_REPORT_PASSWORD=Read-Secret (Join-Path $InstallRoot 'source-password.dpapi')
    $result=& $cfg.NodeExecutable (Join-Path $reporter 'cloud-telemetry-cli.mjs') 2>$null
    $code=$LASTEXITCODE
    if ($code -notin @(0,2)) { throw 'Reporting failed.' }
    $summary=($result -join "`n") | ConvertFrom-Json
    if ($summary.state -notin @('reported','reporting_pending')) { throw 'Invalid reporter result.' }
    # Common atomic writer stages temporary files within the same private volume.
    Write-SafeJson $status @{CheckedAtUtc=[DateTime]::UtcNow.ToString('o');State=$summary.state;Submitted=$summary.submitted;Pending=$summary.pending;Maintenance=$summary.maintenance}
} catch {
    $code=1
    if($ready){try { Write-SafeJson $status @{CheckedAtUtc=[DateTime]::UtcNow.ToString('o');State='reporting_unavailable'} } catch {}}
} finally {
    foreach($name in @('MYLIB_MAINTENANCE_REPORT','MYLIB_CLOUD_TASK_STATE','MYLIB_CLOUD_SCHEDULE_ENABLED','MYLIB_CLOUD_VERIFIER_ROOT','MYLIB_CLOUD_REPORTER_ROOT','MYLIB_CLOUD_PUBLIC_KEY','MYLIB_CLOUD_REPORT_EMAIL','MYLIB_CLOUD_REPORT_PASSWORD')) { Remove-Item "Env:$name" -ErrorAction SilentlyContinue }
}
exit $code

# MY LIB archive repair v1. Windows PowerShell 5.1. No network or backup-key use.
# Default: read-only check. -Repair: recreate only a missing, proven-unused archive.
[CmdletBinding()]
param([switch]$Repair,[switch]$SelfTest)
$ErrorActionPreference = 'Stop'
$fixedArchive = 'D:\MYLIB-Encrypted-Retired-Recovery-Points-v2'
function Is-TrueBool($v) { return ($v -is [bool] -and $v -eq $true) }
function Is-FalseBool($v) { return ($v -is [bool] -and $v -eq $false) }
function Is-ZeroInteger($n) {
    return (($n -is [int] -or $n -is [long]) -and $n -eq 0)
}
function Is-ValidPointCount($n) {
    return (($n -is [int] -or $n -is [long]) -and $n -ge 1 -and $n -le 30)
}
function Get-RepairDecision($install,$inventory,$lastRun,[string[]]$recordNames,[string]$archive) {
    # Any history of archival/cleanup is sufficient to block recreation. A malformed
    # journal name is suspicious too. Never parse or rewrite journals to make them pass.
    if (@($recordNames | Where-Object { $_ -match '^(?i:Retirement(?:Pending|Completed)|ArchiveCleanup(?:Pending|Completed|Plan))' }).Count -gt 0) { return 'retirement_or_cleanup_history_present' }
    if ($null -eq $install -or $install.State -cne 'automatic_retention_enabled' -or $install.Stage -cne 'completed' -or $install.ArchiveRoot -cne $archive -or -not (Is-TrueBool $install.SyntheticWindowsTestPassed) -or -not (Is-TrueBool $install.RetentionEnabled) -or -not (Is-FalseBool $install.PermanentPurgeEnabled) -or -not (Is-FalseBool $install.ProductionAccess) -or -not (Is-ZeroInteger $install.RealActiveCopiesRetired) -or $install.ScheduledAcceptance.State -cne 'acceptance_passed' -or $install.ScheduledAcceptance.ArchiveRoot -cne $archive -or -not (Is-TrueBool $install.ScheduledAcceptance.Report.ArchiveDirectoryVerified) -or -not (Is-ZeroInteger $install.ScheduledAcceptance.Report.ActiveCopiesRetired) -or -not (Is-ZeroInteger $install.ScheduledAcceptance.Report.EligibleOlderPoints) -or -not (Is-ValidPointCount $install.ScheduledAcceptance.Report.ActiveRecoveryPoints)) { return 'installation_history_missing_or_uncertain' }
    if ($null -eq $inventory -or $inventory.State -cne 'archive_inventory_checked' -or $inventory.ArchiveRoot -cne $archive -or -not (Is-ZeroInteger $inventory.ArchivePoints) -or -not (Is-ZeroInteger $inventory.ArchiveBytes) -or -not (Is-FalseBool $inventory.PendingJournal) -or -not (Is-FalseBool $inventory.RetirementPending) -or -not (Is-TrueBool $inventory.SyntheticWindowsTestPassed) -or -not (Is-FalseBool $inventory.ProductionAccess) -or -not (Is-FalseBool $inventory.ActiveBackupsModified) -or -not (Is-FalseBool $inventory.AutomaticPurgeEnabled)) { return 'last_archive_inventory_not_verified_empty' }
    try {
        $installTime=[DateTimeOffset]::Parse([string]$install.CheckedAtUtc,[Globalization.CultureInfo]::InvariantCulture)
        $emptyTime=[DateTimeOffset]::Parse([string]$inventory.CheckedAtUtc,[Globalization.CultureInfo]::InvariantCulture)
        if($emptyTime -lt $installTime -or $emptyTime -gt [DateTimeOffset]::UtcNow.AddMinutes(5)){return 'archive_inventory_timestamp_uncertain'}
    }catch{return 'archive_inventory_timestamp_uncertain'}
    if ($null -eq $lastRun -or $lastRun.ArchiveRoot -cne $archive -or -not (Is-FalseBool $lastRun.ProductionAccess) -or -not (Is-FalseBool $lastRun.PermanentPurgeEnabled) -or $lastRun.LegacyV5RetentionEnabled -ne $false) { return 'last_retention_status_missing_or_uncertain' }
    switch -CaseSensitive ($lastRun.State) {
        'acceptance_passed' { if ($lastRun.Stage -cne 'completed' -or $lastRun.Mode -cne 'acceptance_only' -or -not (Is-ZeroInteger $lastRun.Report.ActiveCopiesRetired) -or -not (Is-ZeroInteger $lastRun.Report.EligibleOlderPoints) -or -not (Is-ValidPointCount $lastRun.Report.ActiveRecoveryPoints) -or -not (Is-TrueBool $lastRun.Report.ArchiveDirectoryVerified)) { return 'last_acceptance_uncertain' } }
        'below_retention_threshold' { if ($lastRun.Stage -cne 'threshold' -or $lastRun.Mode -cne 'automatic_local_quarantine' -or -not (Is-ZeroInteger $lastRun.Report.ActiveCopiesRetired) -or -not (Is-ValidPointCount $lastRun.Report.SuccessfulPoints)) { return 'last_retirement_uncertain' } }
        'retention_stopped_safely' { if ($lastRun.Stage -cne 'preflight' -or $lastRun.Mode -cne 'automatic_local_quarantine' -or -not (Is-FalseBool $lastRun.Report.PendingJournal)) { return 'last_retirement_uncertain' } }
        default { return 'last_retirement_uncertain' }
    }
    return 'missing_empty_archive_repair_eligible'
}
function Invoke-RepairSelfTest {
    $a=$fixedArchive
    $install=[pscustomobject]@{State='automatic_retention_enabled';Stage='completed';ArchiveRoot=$a;CheckedAtUtc='2024-12-19T05:24:19.2303569Z';SyntheticWindowsTestPassed=$true;RetentionEnabled=$true;PermanentPurgeEnabled=$false;ProductionAccess=$false;RealActiveCopiesRetired=0;ScheduledAcceptance=[pscustomobject]@{State='acceptance_passed';ArchiveRoot=$a;Report=[pscustomobject]@{ArchiveDirectoryVerified=$true;ActiveCopiesRetired=0;EligibleOlderPoints=0;ActiveRecoveryPoints=6}}}
    $inventory=[pscustomobject]@{State='archive_inventory_checked';ArchiveRoot=$a;CheckedAtUtc='2024-12-19T09:38:03.2152626Z';ArchivePoints=0;ArchiveBytes=0;PendingJournal=$false;RetirementPending=$false;SyntheticWindowsTestPassed=$true;ProductionAccess=$false;ActiveBackupsModified=$false;AutomaticPurgeEnabled=$false}
    $last=[pscustomobject]@{State='acceptance_passed';Stage='completed';Mode='acceptance_only';ArchiveRoot=$a;ProductionAccess=$false;PermanentPurgeEnabled=$false;LegacyV5RetentionEnabled=$false;Report=$install.ScheduledAcceptance.Report}
    $ok='missing_empty_archive_repair_eligible';$cases=0
    function Expect-Decision($i,$v,$l,[string[]]$n,[string]$want) { if ((Get-RepairDecision $i $v $l $n $a) -cne $want) { throw ('Self-test decision mismatch: '+$want) } }
    Expect-Decision $install $inventory $last @() $ok; $cases++
    foreach($name in @('RetirementPending.json','RetirementCompleted-abcd.json','RetirementCompleted-bad-name','ArchiveCleanupPending.json','ArchiveCleanupCompleted-abcd.json','ArchiveCleanupPlan-xyz.json')) { Expect-Decision $install $inventory $last @($name) 'retirement_or_cleanup_history_present'; $cases++ }
    Expect-Decision $null $inventory $last @() 'installation_history_missing_or_uncertain'; $cases++
    Expect-Decision $install $null $last @() 'last_archive_inventory_not_verified_empty'; $cases++
    Expect-Decision $install $inventory $null @() 'last_retention_status_missing_or_uncertain'; $cases++
    $inventory.ArchivePoints=1; Expect-Decision $install $inventory $last @() 'last_archive_inventory_not_verified_empty'; $cases++; $inventory.ArchivePoints=0
    $inventory.ArchiveBytes=128; Expect-Decision $install $inventory $last @() 'last_archive_inventory_not_verified_empty'; $cases++; $inventory.ArchiveBytes=0
    $inventory.ArchivePoints=$null; Expect-Decision $install $inventory $last @() 'last_archive_inventory_not_verified_empty'; $cases++; $inventory.ArchivePoints=0
    $inventory.ArchivePoints='0'; Expect-Decision $install $inventory $last @() 'last_archive_inventory_not_verified_empty'; $cases++; $inventory.ArchivePoints=0
    $inventory.CheckedAtUtc='bad-date'; Expect-Decision $install $inventory $last @() 'archive_inventory_timestamp_uncertain'; $cases++; $inventory.CheckedAtUtc='2024-12-19T09:38:03.2152626Z'
    $inventory.CheckedAtUtc='2024-12-18T00:00:00Z'; Expect-Decision $install $inventory $last @() 'archive_inventory_timestamp_uncertain'; $cases++; $inventory.CheckedAtUtc='2024-12-19T09:38:03.2152626Z'
    $inventory.PendingJournal='False'; Expect-Decision $install $inventory $last @() 'last_archive_inventory_not_verified_empty'; $cases++; $inventory.PendingJournal=$false
    $inventory.RetirementPending=$true; Expect-Decision $install $inventory $last @() 'last_archive_inventory_not_verified_empty'; $cases++; $inventory.RetirementPending=$false
    $last.State='below_retention_threshold';$last.Stage='threshold';$last.Mode='automatic_local_quarantine';$last.Report=[pscustomobject]@{ActiveCopiesRetired=0;SuccessfulPoints=7}
    Expect-Decision $install $inventory $last @() $ok; $cases++
    $last.Report.SuccessfulPoints=31; Expect-Decision $install $inventory $last @() 'last_retirement_uncertain'; $cases++;$last.Report.SuccessfulPoints=7
    $last.State='retention_stopped_safely';$last.Stage='preflight';$last.Report=[pscustomobject]@{PendingJournal=$false}
    Expect-Decision $install $inventory $last @() $ok; $cases++
    $last.Stage='verified_active_copy_retirement'; Expect-Decision $install $inventory $last @() 'last_retirement_uncertain'; $cases++
    $last.Stage='preflight';$last.Report.PendingJournal=$true; Expect-Decision $install $inventory $last @() 'last_retirement_uncertain'; $cases++
    $last.State='archived_local_cloud_sync_pending'; Expect-Decision $install $inventory $last @() 'last_retirement_uncertain'; $cases++
    $install.RealActiveCopiesRetired=1; Expect-Decision $install $inventory $last @() 'installation_history_missing_or_uncertain'; $cases++
    [pscustomobject]@{State='repair_policy_self_test_passed';Cases=$cases;FilesystemModified=$false;WindowsAclTested=$false}
}
if($SelfTest){if($Repair){throw 'Do not combine -SelfTest and -Repair.'};Invoke-RepairSelfTest | ConvertTo-Json;return}
$lock=$null;$state='repair_blocked';$reason='preflight_failed';$created=$false;$stage='preflight'
try {
    if($env:OS -ne 'Windows_NT' -or $PSVersionTable.PSEdition -ne 'Desktop' -or $PSVersionTable.PSVersion.Major -ne 5 -or $PSVersionTable.PSVersion.Minor -lt 1){throw 'windows_powershell_5_1_required'}
    # Verify the already-installed exact V2 helpers BEFORE dot-sourcing them.
    $root=Join-Path $env:LOCALAPPDATA 'MYLIB-Backup'
    $pilot=Join-Path $root 'cloud-verifier-v2'
    $auto=Join-Path $pilot 'automatic-v1'
    $retire=Join-Path $auto 'automatic-retention-v2'
    foreach($p in @($root,$pilot,$auto,$retire)) {
        $item=Get-Item -LiteralPath $p -Force
        if(-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'unexpected_install_directory'}
    }
    $fixedHashes=@{
        (Join-Path $retire 'RetirementCommon.ps1')=@('2953e946ef3b7fa446ecef7dc9256441445745c94b64a960ecb2d8c8ef1c7db3','19f075c8c29089e0469e0a09af6bebe704180765250a368044390748d4263bf3')
        (Join-Path $auto 'CloudVerifierCommon.ps1')='df1aab1d0b6e4e40a1cb55f52c8e987eb105523303b730ca858dffa2f316d07e'
        (Join-Path $auto 'MYLIBMaintenanceLock.ps1')='7a83c3ca501c4bc4c3add247e2ad868ff7b36899288ef2700103cc6498673e0d'
        (Join-Path $retire 'coordination-manifest.json')='9e05b6f9ca48e0cad0a7f42a2c92d3dc13c2bfc21e4a2715a4d444e5b867a716'
        (Join-Path $retire 'Run-MYLIBAutomaticRetention.ps1')='504d0c9be16fbca1570e6d864c1bb71668c1d82f42d335391e3a4d618b2af1e0'
    }
    foreach($h in $fixedHashes.GetEnumerator()) {
        $item=Get-Item -LiteralPath $h.Key -Force
        if($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or @($h.Value) -cnotcontains (Get-FileHash -LiteralPath $h.Key -Algorithm SHA256).Hash.ToLowerInvariant()){throw 'installed_v2_helper_changed'}
    }
    . (Join-Path $retire 'RetirementCommon.ps1')
    if($ArchiveRoot -cne $fixedArchive -or $RetireRoot -cne $retire -or $AutoRoot -cne $auto){throw 'unexpected_fixed_paths'}
    Assert-Windows;Assert-AutoFolder;Assert-PrivateRetentionDir $RetireRoot
    $null=Assert-InstalledCoordination $RetireRoot
    $dr=Get-Item -LiteralPath 'D:\' -Force
    if(-not $dr.PSIsContainer -or ($dr.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'unexpected_d_drive_root'}
    . (Join-Path $AutoRoot 'MYLIBMaintenanceLock.ps1')
    # Prompt only before taking the lock. The reviewed policy is re-evaluated
    # under the lock immediately before creation. Explicit confirmation is not
    # a substitute for intact journals and verified-empty evidence.
    if($Repair -and -not (Test-Path -LiteralPath $ArchiveRoot)) {
        Write-Host 'Only proceed if you know this is the original D: drive and the archive never held retired recovery points.'
        $answer=Read-Host 'Type RECREATE EMPTY ARCHIVE to request repair, or Enter to cancel'
        if($answer -cne 'RECREATE EMPTY ARCHIVE'){$state='repair_cancelled';$reason='user_cancelled';return}
    }
    $lock=Enter-MYLIBMaintenanceLock
    if(-not $lock){throw 'maintenance_lock_busy'}
    Assert-NoRetirementWorkers
    $task=Get-ScheduledTask -TaskName $RetireTask
    if($task.State -notin @('Ready','Disabled')){throw 'retention_task_not_idle'}
    if(Get-Command Assert-MYLIBScheduledRunnerAction -CommandType Function -ErrorAction SilentlyContinue){
        Assert-MYLIBScheduledRunnerAction $task (Join-Path $RetireRoot 'Run-MYLIBAutomaticRetention.ps1')
    }else{
        $action=@($task.Actions)
        if($action.Count -ne 1 -or $action[0].Execute -ine $RetireExe -or $action[0].WorkingDirectory -ine $RetireRoot -or $action[0].Arguments -ine ('-NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File "'+(Join-Path $RetireRoot 'Run-MYLIBAutomaticRetention.ps1')+'"')){throw 'unexpected_retention_task_action'}
    }
    $sid=$task.Principal.UserId
    if($sid -ine $UserIdentity.Name -and $sid -ne $UserIdentity.User.Value){try{$sid=([Security.Principal.NTAccount]::new($sid)).Translate([Security.Principal.SecurityIdentifier]).Value}catch{throw 'retention_task_owner_uncertain'};if($sid -ne $UserIdentity.User.Value){throw 'retention_task_owner_uncertain'}}
    $settings=Read-SafeJson $RetireSettings
    if($settings.Policy -cne '30_verified_points_local_quarantine' -or $settings.Archive -cne $fixedArchive -or $settings.Enabled -ne $true -or $settings.PermanentPurgeEnabled -ne $false){throw 'unexpected_retention_policy'}
    $stage='archive_path'
    # A dangling junction or case-variant entry is not a missing directory.
    $entry=@(Get-ChildItem -LiteralPath 'D:\' -Force | Where-Object { $_.Name -ieq (Split-Path -Leaf $ArchiveRoot) })
    if($entry.Count -gt 0 -or (Test-Path -LiteralPath $ArchiveRoot)){
        if($entry.Count -ne 1){throw 'archive_path_uncertain'}
        Assert-PrivateRetentionDir $ArchiveRoot
        $state='archive_directory_exists';$reason='no_repair_needed';return
    }
    $stage='evidence_check'
    $names=@(Get-ChildItem -LiteralPath $AutoRoot -Force | ForEach-Object {$_.Name})
    $install=Read-SafeJson (Join-Path $AutoRoot 'AutomaticRetentionInstallStatus.json')
    $inventory=Read-SafeJson (Join-Path $AutoRoot 'LastArchiveManagementStatus.json')
    $last=Read-SafeJson $RetireStatus
    $decision=Get-RepairDecision $install $inventory $last $names $ArchiveRoot
    if($decision -cne 'missing_empty_archive_repair_eligible'){$reason=$decision;return}
    if(-not $Repair){$state=$decision;$reason='check_only_no_files_changed';return}
    if($answer -cne 'RECREATE EMPTY ARCHIVE'){throw 'confirmation_required'}
    $stage='recreate_empty_directory'
    # This is the exact already-accepted V2 ACL creation implementation.
    # No deletion, copying, overwriting, task modification, or secret access.
    New-PrivateRetentionDir $ArchiveRoot
    $created=$true
    Assert-PrivateRetentionDir $ArchiveRoot
    if(@(Get-ChildItem -LiteralPath $ArchiveRoot -Force).Count -ne 0){throw 'new_archive_not_empty'}
    $state='empty_archive_recreated';$reason='private_permissions_verified';$stage='completed'
} catch {
    $safe=[string]$_.Exception.Message
    $reason=if($safe -cmatch '^[a-z0-9_]{1,100}$'){$safe}else{'windows_or_verification_check_failed'}
} finally {
    if($lock){$lock.Dispose()}
    [pscustomobject]@{State=$state;Reason=$reason;Stage=$stage;ArchiveRoot=$fixedArchive;DirectoryCreated=$created;ProductionAccess=$false;OneDriveModified=$false;TasksModified=$false;RecoveryFilesDeleted=0;RetentionSettingsModified=$false;CheckedAtUtc=[DateTime]::UtcNow.ToString('o')} | ConvertTo-Json -Depth 4
    if($state -eq 'repair_blocked'){Write-Host 'STOP: inspect or restore the complete archive before resuming retention. Do not bypass the checks.' -ForegroundColor Yellow}
}

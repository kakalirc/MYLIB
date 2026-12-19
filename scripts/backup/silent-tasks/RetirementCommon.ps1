# Windows-only retention control. Existing backup and verifier remain unchanged.
$ErrorActionPreference='Stop'
$verifier=Join-Path $env:LOCALAPPDATA 'MYLIB-Backup\cloud-verifier-v2\automatic-v1'
. (Join-Path $verifier 'CloudVerifierCommon.ps1')
$RetireRoot=Join-Path $AutoRoot 'automatic-retention-v2'
$RetireTask='MYLIB Automatic Retention'
$PreviewTask='MYLIB Retention Preview'
$ArchiveRoot='D:\MYLIB-Encrypted-Retired-Recovery-Points-v2'
$RetireStatus=Join-Path $AutoRoot 'LastAutomaticRetention.json'
$RetirePending=Join-Path $AutoRoot 'RetirementPending.json'
$RetireSettings=Join-Path $RetireRoot 'RetentionSettings.json'
$RetireExe=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
function Assert-PrivateRetentionDir([string]$Path){
    Assert-RealPath $Path $true
    $acl=[IO.Directory]::GetAccessControl($Path,[Security.AccessControl.AccessControlSections]'Access,Owner')
    $rules=@($acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]))
    if(-not $acl.AreAccessRulesProtected -or $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $UserIdentity.User.Value -or $rules.Count -ne 1 -or $rules[0].IdentityReference.Value -ne $UserIdentity.User.Value -or $rules[0].AccessControlType -ne 'Allow' -or $rules[0].FileSystemRights -ne 'FullControl'){throw 'Expected private user-only retention directory.'}
}
function New-PrivateRetentionDir([string]$Path){
    if(Test-Path -LiteralPath $Path){throw 'Retention directory already exists; review instead of overwriting.'}
    # Create with the final protected ACL in a single Windows directory
    # creation operation. V1 created with inherited D: permissions and
    # then tried to change owner/DACL; the user was denied on that step.
    # Leave owner assignment to the current Windows token. Validate the
    # exact owner and single-rule DACL immediately; never relax permissions.
    $acl=New-Object System.Security.AccessControl.DirectorySecurity
    $acl.SetAccessRuleProtection($true,$false)
    $acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule($UserIdentity.User,'FullControl','ContainerInherit,ObjectInherit','None','Allow')))
    $null=[IO.Directory]::CreateDirectory($Path,$acl)
    Assert-PrivateRetentionDir $Path
}
function File-Sha256([string]$Path){
    Assert-RealPath $Path
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}
# Both original and approved silent actions are accepted, never an arbitrary
# executable, working directory, or argument. The compiled launcher's hash is
# recorded by the tested installer in a verified user-private directory.
function Assert-MYLIBScheduledRunnerAction($Task,[string]$Runner){
    $a=@($Task.Actions)
    $dir=Split-Path -Parent $Runner
    if($a.Count -ne 1 -or $a[0].WorkingDirectory -ine $dir){throw 'Unexpected task action.'}
    if($a[0].Execute -ieq $RetireExe -and $a[0].Arguments -ieq ('-NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File "'+$Runner+'"')){return}
    $mode=$null
    if($Task.TaskName -ceq $BackupTaskName -and $Runner -ieq (Join-Path $InstallRoot 'Run-MYLIBBackup.ps1')){$mode='backup'}
    elseif($Task.TaskName -ceq $CloudTaskName -and $Runner -ieq (Join-Path $AutoRoot 'Run-MYLIBCloudVerification.ps1')){$mode='cloud'}
    elseif($Task.TaskName -ceq $RetireTask -and $Runner -ieq (Join-Path $RetireRoot 'Run-MYLIBAutomaticRetention.ps1')){$mode='retention'}
    if(-not $mode){throw 'Unexpected task action.'}
    $silent=Join-Path $AutoRoot 'silent-launcher-v2'
    $exe=Join-Path $silent 'MYLIBSilentTasks.exe'
    if($a[0].Execute -ine $exe -or $a[0].Arguments -cne $mode){throw 'Unexpected task action.'}
    Assert-PrivateRetentionDir $silent
    $record=Read-SafeJson (Join-Path $silent 'LauncherReceipt.json')
    if($record.Version -ne 2 -or $record.SourceSha256 -cne '2951955ef5dc20951edd63ec86a3a1b0b741571a8ac73a9fb48dd0380b4a0527' -or $record.SyntheticWindowsTestPassed -ne $true -or $record.LauncherSha256 -cnotmatch '^[a-f0-9]{64}$' -or (File-Sha256 $exe) -cne $record.LauncherSha256){throw 'Silent launcher verification failed.'}
}
function Assert-InstalledCoordination([string]$PackageDir){
    Assert-Windows;Assert-AutoFolder
    $proof=Read-SafeJson (Join-Path $AutoRoot 'BackupCoordinationStatus.json')
    if($proof.State -cne 'coordination_verified' -or $proof.TasksReenabled -ne $true -or $proof.RecoveryPrerequisiteDay -cne '2026-12-18' -or $proof.ProductionAccess -ne $false -or $proof.RetentionEnabled -ne $false -or @($proof.RunnerProbes).Count -ne 3 -or @($proof.RunnerProbes | Where-Object {$_.BusyBlocked -ne $true -or $_.FreeAcquired -ne $true}).Count -ne 0){throw 'Successful maintenance coordination acceptance required.'}
    $service=Read-SafeJson (Join-Path $AutoRoot 'ServiceRecoveryDrillStatus.json')
    if($service.state -cne 'real_service_recovery_verified' -or $service.day -cne '2026-12-18' -or $service.productionAccess -ne $false -or $service.temporaryDataCleanupConfirmed -ne $true){throw 'Combined recovery prerequisite missing.'}
    $manifest=Read-SafeJson (Join-Path $PackageDir 'coordination-manifest.json')
    if($manifest.version -ne 1 -or (File-Sha256 (Join-Path $AutoRoot 'MYLIBMaintenanceLock.ps1')) -cne $manifest.helperSha256){throw 'Maintenance lock changed.'}
    $runners=@(
        @{name='Run-MYLIBBackup.ps1';dir=$InstallRoot;task=$BackupTaskName},
        @{name='Run-MYLIBCloudVerification.ps1';dir=$AutoRoot;task=$CloudTaskName},
        @{name='Run-MYLIBRetentionPreview.ps1';dir=(Join-Path $AutoRoot 'retention-preview-v1');task=$PreviewTask})
    foreach($r in $runners){
        $dest=Join-Path $r.dir $r.name
        $entry=$manifest.files.PSObject.Properties[$r.name].Value
        if((File-Sha256 $dest) -cne $entry.coordinatedSha256){throw 'A coordinated runner changed.'}
        $t=Get-ScheduledTask -TaskName $r.task
        Assert-MYLIBScheduledRunnerAction $t $dest
        $principal=$t.Principal.UserId
        if($principal -ine $UserIdentity.Name -and $principal -ine $UserIdentity.User.Value){
            try{$sid=([Security.Principal.NTAccount]::new($principal)).Translate([Security.Principal.SecurityIdentifier]).Value}catch{throw 'Task owner could not be confirmed.'}
            if($sid -ne $UserIdentity.User.Value){throw 'Task owner changed.'}
        }
        if($t.Principal.LogonType -ne 'Interactive' -or $t.Principal.RunLevel -ne 'Limited'){throw 'Unexpected task principal.'}
        if($r.task -ne $PreviewTask -and $t.State -eq 'Disabled'){throw 'Backup or cloud verification disabled.'}
    }
    $cfg=Get-BackupConfig
    if(([string]$cfg.OneDriveRoot).TrimEnd('\') -ine 'D:\OneDrive'){throw 'Approved OneDrive root changed.'}
    $drive=[IO.DriveInfo]::new('D')
    if(-not $drive.IsReady -or $drive.DriveType -ne 'Fixed' -or $drive.DriveFormat -ne 'NTFS'){throw 'Expected a fixed NTFS D: drive.'}
    if($drive.AvailableFreeSpace -lt 20GB){throw 'D: free space below 20 GiB reserve.'}
    return $cfg
}
function Assert-NoRetirementWorkers {
    foreach($name in @($BackupTaskName,$CloudTaskName,$PreviewTask)){
        if((Get-ScheduledTask -TaskName $name).State -eq 'Running'){throw 'Another MY LIB task is running.'}
    }
    # Extra check for orphaned child processes after a forcibly stopped wrapper.
    $workers=@(Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction Stop)
    foreach($p in $workers){
        if($p.CommandLine -match '(?i)(local-cli\.mjs|automatic-cloud-cli\.mjs|retention-cli\.mjs|retirement-cli\.mjs|typed-recovery\.mjs|recovery-drill\.mjs|local-services\.mjs)'){throw 'Recognized MY LIB Node worker is still running.'}
    }
}
function Set-RetirementCloudEnvironment {
    if(Get-ChildItem Env:RCLONE_* -ErrorAction SilentlyContinue){throw 'Unexpected rclone environment overrides.'}
    $settings=Read-SafeJson $SettingsPath
    $rclone=[string]$settings.RcloneExecutable
    if(-not [IO.Path]::IsPathRooted($rclone)){throw 'Unexpected rclone executable.'}
    Assert-RealPath $rclone
    $conf=Join-Path $PilotRoot 'rclone.conf'
    $env:RCLONE_CONFIG_PASS=Read-Secret (Join-Path $PilotRoot 'cloud-config-pass.dpapi')
    if($env:RCLONE_CONFIG_PASS.Length -lt 16){throw 'Cloud configuration password unavailable.'}
    & $rclone config encryption check --config $conf --ask-password=false 2>$null | Out-Null
    if($LASTEXITCODE -ne 0){throw 'Encrypted configuration check failed.'}
    $remotes=@(& $rclone listremotes --config $conf --ask-password=false 2>$null)
    if($LASTEXITCODE -ne 0 -or $remotes.Count -ne 1 -or $remotes[0] -cne 'mylibverify:'){throw 'Unexpected remote.'}
    $review=(& $rclone config redacted mylibverify --config $conf --ask-password=false 2>$null) -join "`n"
    if($LASTEXITCODE -ne 0 -or $review -notmatch '(?m)^\s*type\s*=\s*onedrive\s*$' -or $review -notmatch '(?m)^\s*drive_type\s*=\s*personal\s*$' -or $review -notmatch '(?m)^\s*drive_id\s*=\s*\S+\s*$' -or $review -notmatch '(?m)^\s*access_scopes\s*=\s*Files\.Read\s+offline_access\s*$' -or $review -notmatch '(?m)^\s*disable_site_permission\s*=\s*false\s*$'){throw 'Read-only personal OneDrive configuration not confirmed.'}
    Remove-Variable review -ErrorAction SilentlyContinue
    $env:MYLIB_RCLONE_EXE=$rclone
    $env:MYLIB_RCLONE_CONFIG=$conf
}
function Invoke-LocalRetirementNode($Cfg,[string]$Command){
    $raw=@(& $Cfg.NodeExecutable (Join-Path $RetireRoot 'retirement-cli.mjs') $Command 2>$null)
    if($LASTEXITCODE -ne 0){throw ('Retirement Node step failed: '+$Command)}
    return (($raw -join "`n") | ConvertFrom-Json)
}
function Clear-RetirementEnvironment {
    foreach($n in @('MYLIB_LOCAL_ONEDRIVE_ROOT','MYLIB_BACKUP_KEY','MYLIB_RCLONE_EXE','MYLIB_RCLONE_CONFIG','RCLONE_CONFIG_PASS')){Remove-Item "Env:$n" -ErrorAction SilentlyContinue}
}

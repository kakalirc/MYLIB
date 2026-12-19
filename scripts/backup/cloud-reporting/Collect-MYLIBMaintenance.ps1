# Dot-source only from the installed private metadata reporter.
# Reads filenames, sizes, fixed status receipts and task configuration; no
# recovery key, file bytes, cloud download, deletion or task changes.
function Get-MYLIBMaintenanceReport($Cfg) {
    $r=[ordered]@{
        observedAt=[DateTime]::UtcNow.ToString('o'); inventoryState='unavailable'
        archiveHealth='unknown'; retentionTask='unknown'; retentionEnabled=$null
        diskTotalBytes=$null; diskFreeBytes=$null
        activeCount=$null; activeFirst=$null; activeLast=$null
        archiveCount=$null; archiveFirst=$null; archiveLast=$null; archiveBytes=$null
        retirementPending=$null; cleanupPending=$null
        retentionState='not_reported'; retentionCheckedAt=$null
        dataState='not_reported'; dataDay=$null; dataCheckedAt=$null
        schemaState='not_reported'; schemaDay=$null; schemaCheckedAt=$null
        typedState='not_reported'; typedDay=$null; typedCheckedAt=$null
        serviceState='not_reported'; serviceDay=$null; serviceCheckedAt=$null
        appState='not_reported'; appDay=$null; appCheckedAt=$null
        archiveTestState='not_reported'; archiveTestCheckedAt=$null
    }
    function SafeStatus([string]$Name) {
        try {
            $p=Join-Path $AutoRoot $Name
            if(-not (Test-Path -LiteralPath $p)){return $null}
            Assert-RealPath $p
            if((Get-Item -LiteralPath $p -Force).Length -gt 131072){return $null}
            return Read-SafeJson $p
        }catch{return $null}
    }
    function SafeInstant($Value) {
        try {
            if($Value -is [DateTime]){return $Value.ToUniversalTime().ToString('o')}
            if($Value -isnot [string] -or $Value -cnotmatch '^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,7})?(?:Z|[+-]\d\d:\d\d)$'){return $null}
            return [DateTimeOffset]::Parse($Value,[Globalization.CultureInfo]::InvariantCulture).UtcDateTime.ToString('o')
        }catch{return $null}
    }
    function SafeDay($Value) {
        try{if($Value -is [string] -and $Value -cmatch '^\d{4}-\d\d-\d\d$'){return [DateTime]::ParseExact($Value,'yyyy-MM-dd',[Globalization.CultureInfo]::InvariantCulture).ToString('yyyy-MM-dd')}}catch{}
        return $null
    }
    # The approved active OneDrive root and folder can carry the normal
    # Files On-Demand reparse attribute without being a junction or symlink.
    # Only inspect names; never recurse, hydrate, read or hash active files.
    function Assert-ActiveMetadataDirectory([string]$Path) {
        $item=Get-Item -LiteralPath $Path -Force -ErrorAction Stop
        if(-not $item.PSIsContainer -or $item.LinkType){throw 'Unexpected active folder link.'}
    }
    function ReadInventory([string]$Path,[bool]$IncludeBytes) {
        if($IncludeBytes){Assert-RealPath $Path $true}
        else{Assert-ActiveMetadataDirectory $Path}
        $days=New-Object 'System.Collections.Generic.List[string]'
        [long]$size=0
        foreach($f in (Get-ChildItem -LiteralPath $Path -Force -ErrorAction Stop)){
            if($IncludeBytes -and ($f.PSIsContainer -or ($f.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $f.LinkType)){throw 'Archive inventory not confirmed'}
            if($f.Name -cnotmatch '^(?:snap-\d{4}-\d\d-\d\d|(?:db|blob)-[a-f0-9]{64})\.enc$'){
                if($f.Name -match '^(?:snap-|db-|blob-)'){throw 'Unexpected encrypted name'}
                continue
            }
            # Same active path policy as the existing verified retirement
            # inventory: permit file placeholders, not linked or directory
            # objects pretending to be encrypted files.
            if($f.PSIsContainer -or $f.LinkType){throw 'Unexpected encrypted file path'}
            if($f.Name -cmatch '^snap-(\d{4}-\d\d-\d\d)\.enc$'){
                $d=SafeDay $Matches[1];if(-not $d){throw 'Invalid inventory date'}
                $days.Add($d)
            }
            if($IncludeBytes){$size+=[long]$f.Length}
        }
        $sorted=@($days|Sort-Object)
        return @{Count=$sorted.Count;First=if($sorted.Count){$sorted[0]}else{$null};Last=if($sorted.Count){$sorted[-1]}else{$null};Bytes=$size}
    }
    $archive='D:\MYLIB-Encrypted-Retired-Recovery-Points-v2'
    $lock=$null
    try {
        $drive=[IO.DriveInfo]::new('D')
        if($drive.IsReady -and $drive.DriveType -eq 'Fixed' -and $drive.DriveFormat -eq 'NTFS'){
            $r.diskTotalBytes=[long]$drive.TotalSize;$r.diskFreeBytes=[long]$drive.AvailableFreeSpace
            if(-not (Test-Path -LiteralPath $archive)){$r.archiveHealth='missing'}
            else{
                try{
                    Assert-RealPath $archive $true
                    $acl=[IO.Directory]::GetAccessControl($archive,[Security.AccessControl.AccessControlSections]'Access,Owner')
                    $rules=@($acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]))
                    if(-not $acl.AreAccessRulesProtected -or $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $UserIdentity.User.Value -or $rules.Count -ne 1 -or $rules[0].IdentityReference.Value -ne $UserIdentity.User.Value -or $rules[0].AccessControlType -ne 'Allow' -or $rules[0].FileSystemRights -ne 'FullControl'){throw 'Archive ACL'}
                    $r.archiveHealth='private_directory_ok'
                }catch{$r.archiveHealth='needs_review'}
            }
        }else{$r.archiveHealth='drive_unavailable'}
    }catch{$r.archiveHealth='drive_unavailable'}
    try {
        $t=Get-ScheduledTask -TaskName 'MYLIB Automatic Retention' -ErrorAction SilentlyContinue
        $r.retentionTask=if($t){([string]$t.State).ToLowerInvariant()}else{'missing'}
        if($r.retentionTask -notin @('ready','running','disabled','missing')){$r.retentionTask='unknown'}
        $retireRoot=Join-Path $AutoRoot 'automatic-retention-v2'
        if(Test-Path -LiteralPath $retireRoot){
            Assert-RealPath $retireRoot $true
            $settings=Read-SafeJson (Join-Path $retireRoot 'RetentionSettings.json')
            if($settings.Policy -ceq '30_verified_points_local_quarantine' -and $settings.Archive -ceq $archive -and $settings.PermanentPurgeEnabled -eq $false -and $settings.Enabled -is [bool]){
                $r.retentionEnabled=[bool]($settings.Enabled -and $r.retentionTask -in @('ready','running') -and @($t.Triggers|Where-Object {$_.Enabled}).Count -gt 0)
            }
        }
    }catch{$r.retentionEnabled=$null}
    # Lock is the existing reviewed helper. Skip inventory if busy or changed.
    try{
        $helper=Join-Path $AutoRoot 'MYLIBMaintenanceLock.ps1'
        Assert-RealPath $helper
        if((Get-FileHash -LiteralPath $helper -Algorithm SHA256).Hash.ToLowerInvariant() -cne '7a83c3ca501c4bc4c3add247e2ad868ff7b36899288ef2700103cc6498673e0d'){throw 'Maintenance helper changed'}
        . $helper
        $lock=Enter-MYLIBMaintenanceLock
        if(-not $lock){$r.inventoryState='busy'}
        else{
            $r.retirementPending=[bool](Test-Path -LiteralPath (Join-Path $AutoRoot 'RetirementPending.json'))
            $r.cleanupPending=[bool](Test-Path -LiteralPath (Join-Path $AutoRoot 'ArchiveCleanupPending.json'))
            if(([string]$Cfg.OneDriveRoot).TrimEnd('\') -ieq 'D:\OneDrive'){
                try {
                    Assert-ActiveMetadataDirectory 'D:\OneDrive'
                    $active=ReadInventory (Join-Path $Cfg.OneDriveRoot 'MYLIB-Encrypted-Backups-Verified') $false
                    $r.activeCount=$active.Count;$r.activeFirst=$active.First;$r.activeLast=$active.Last
                }catch{}
            }
            # Archive counts remain useful even when OneDrive is unavailable.
            if($r.archiveHealth -ceq 'private_directory_ok'){
                try {
                    $a=ReadInventory $archive $true
                    $r.archiveCount=$a.Count;$r.archiveFirst=$a.First;$r.archiveLast=$a.Last;$r.archiveBytes=$a.Bytes
                }catch{}
            }
            if($null -ne $r.activeCount -and $null -ne $r.archiveCount){$r.inventoryState='ok'}
        }
    }catch{$r.inventoryState='unavailable'}finally{if($lock){$lock.Dispose()}}
    $ret=SafeStatus 'LastAutomaticRetention.json'
    if($ret){
        $allowed=@('acceptance_passed','waiting_for_maintenance_lock','interrupted_retirement_review_required','waiting_for_onedrive_sync','below_retention_threshold','waiting_for_current_backup','waiting_for_current_cloud_verification','archived_local_cloud_sync_pending','retention_stopped_safely')
        $r.retentionState=if($ret.State -cin $allowed){[string]$ret.State}else{'needs_review'}
        $r.retentionCheckedAt=SafeInstant $ret.CheckedAtUtc
    }
    foreach($test in @(
        @{key='data';file='RecoveryDrillStatus.json';success='data_recovery_verified'},
        @{key='schema';file='SchemaRecoveryStatus.json';success='schema_cloud_verified'},
        @{key='typed';file='TypedRecoveryDrillStatus.json';success='typed_relational_recovery_verified'},
        @{key='service';file='ServiceRecoveryDrillStatus.json';success='real_service_recovery_verified'},
        @{key='app';file='AppRecoveryDrillStatus.json';success='application_role_recovery_verified'}
    )){
        $s=SafeStatus $test.file;if(-not $s){continue}
        $k=$test.key
        $r[$k+'Day']=SafeDay $s.day
        $r[$k+'CheckedAt']=SafeInstant $s.checkedAtUtc
        if($k -ceq 'schema'){
            $captured=SafeInstant $s.capturedAtUtc
            if($captured){$r.schemaDay=$captured.Substring(0,10)}
            $passed=$s.state -ceq $test.success -and $s.cloudVerified -eq $true -and $s.productionAccessByScript -eq $false
        }else{
            $passed=$s.state -ceq $test.success -and $s.productionAccess -eq $false -and $s.temporaryDataCleanupConfirmed -eq $true -and $r[$k+'Day'] -and $r[$k+'CheckedAt']
        }
        $r[$k+'State']=if($passed -and $r[$k+'CheckedAt']){'passed'}elseif($s.state -ceq 'running'){'running'}elseif([string]$s.state -match 'failed'){'failed'}else{'review'}
    }
    $a=SafeStatus 'LastArchiveManagementStatus.json'
    if($a){
        $r.archiveTestCheckedAt=SafeInstant $a.CheckedAtUtc
        $r.archiveTestState=if($a.SyntheticWindowsTestPassed -eq $true -and $a.ProductionAccess -eq $false -and $r.archiveTestCheckedAt){'passed'}else{'review'}
    }
    $r.observedAt=[DateTime]::UtcNow.ToString('o')
    return $r
}

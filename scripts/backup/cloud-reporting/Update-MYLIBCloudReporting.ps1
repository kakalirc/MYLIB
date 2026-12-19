# Update only the existing dashboard reporter. Do not touch backup, retention,
# cloud verification tasks, credentials, acknowledgement journal or recovery files.
$ErrorActionPreference='Stop'
# Windows PowerShell 5.1 can marshal a null string argument to an empty
# path; File.Replace needs a real backup path on .NET Framework.
function Install-MYLIBReporterFile([string]$Temporary,[string]$Destination) {
    $previous=$Temporary+'.previous'
    if(Test-Path -LiteralPath $previous){throw 'Unexpected replacement backup path.'}
    try{
        if(Test-Path -LiteralPath $Destination){[IO.File]::Replace($Temporary,$Destination,$previous)}
        else{[IO.File]::Move($Temporary,$Destination)}
    }finally{
        # The outer update transaction keeps original file bytes for rollback.
        if(Test-Path -LiteralPath $previous){Remove-Item -LiteralPath $previous -Force}
    }
}
$verifier=Join-Path $env:LOCALAPPDATA 'MYLIB-Backup\cloud-verifier-v2\automatic-v1'
. (Join-Path $verifier 'CloudVerifierCommon.ps1')
Assert-Windows;Assert-AutoFolder
$reporter=Join-Path $verifier 'dashboard-reporter-v1'
Assert-RealPath $reporter $true
$acl=[IO.Directory]::GetAccessControl($reporter,[Security.AccessControl.AccessControlSections]'Access,Owner')
$rules=@($acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]))
if(-not $acl.AreAccessRulesProtected -or $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $UserIdentity.User.Value -or $rules.Count -ne 1 -or $rules[0].IdentityReference.Value -ne $UserIdentity.User.Value -or $rules[0].AccessControlType -ne 'Allow' -or $rules[0].FileSystemRights -ne 'FullControl'){throw 'Reporter ACL not confirmed.'}
$name='MYLIB Cloud Dashboard Reporting'
$t=Get-ScheduledTask -TaskName $name
$existing=@($t.Actions)
$exe=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$runner=Join-Path $reporter 'Run-MYLIBCloudReporting.ps1'
if($existing.Count -ne 1 -or $existing[0].Execute -ine $exe -or $existing[0].WorkingDirectory -ine $reporter -or $existing[0].Arguments -ine ('-NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File "'+$runner+'"')){throw 'Unexpected reporting task action. Nothing changed.'}
if($t.Principal.LogonType -ne 'Interactive' -or $t.Principal.RunLevel -ne 'Limited'){throw 'Unexpected reporting principal.'}
$principal=$t.Principal.UserId
if($principal -ine $UserIdentity.Name -and $principal -ine $UserIdentity.User.Value){
    try{$sid=([Security.Principal.NTAccount]::new($principal)).Translate([Security.Principal.SecurityIdentifier]).Value}catch{throw 'Reporting task user could not be confirmed.'}
    if($sid -ne $UserIdentity.User.Value){throw 'Reporting task user does not match.'}
}
if($t.State -ne 'Ready'){throw 'Reporting task must be Ready. Wait for it to finish and try again.'}
$files=@('Run-MYLIBCloudReporting.ps1','cloud-telemetry.mjs','cloud-telemetry-cli.mjs','Collect-MYLIBMaintenance.ps1','maintenance-telemetry.mjs')
$manifest=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'reporting-update-manifest.json') -Raw|ConvertFrom-Json
$old=@{};$allNew=$true;$needsUpdate=New-Object 'System.Collections.Generic.List[string]'
foreach($f in $files){
    $src=Join-Path $PSScriptRoot $f;$dst=Join-Path $reporter $f
    Assert-RealPath $src
    $entry=$manifest.files.PSObject.Properties[$f].Value
    if((Get-FileHash -LiteralPath $src -Algorithm SHA256).Hash.ToLowerInvariant() -cne $entry.new){throw 'Update package hash mismatch.'}
    if(Test-Path -LiteralPath $dst){
        Assert-RealPath $dst
        $sha=(Get-FileHash -LiteralPath $dst -Algorithm SHA256).Hash.ToLowerInvariant()
        if($sha -cne $entry.new){$allNew=$false;if(((-not $entry.old) -or $sha -cne $entry.old) -and @($entry.previous) -cnotcontains $sha){throw 'Unexpected installed reporter version. No files modified.'};$needsUpdate.Add($f)}
        $old[$f]=[IO.File]::ReadAllBytes($dst)
    }else{
        $allNew=$false
        if($entry.old){throw 'Missing existing reporter file.'}
        $old[$f]=$null;$needsUpdate.Add($f)
    }
}
if($allNew){Start-ScheduledTask -TaskName $name;Write-Host 'Reporting update already installed. Refresh started.';return}
$disabled=$false;$changed=New-Object 'System.Collections.Generic.List[string]';$rollbackOK=$true
try{
    $null=Disable-ScheduledTask -TaskName $name
    $disabled=$true
    # Do not stop an existing reporter. Check both wrapper and child.
    $workers=@(Get-CimInstance Win32_Process -Filter "Name='powershell.exe' OR Name='node.exe'" -ErrorAction Stop|Where-Object {$_.ProcessId -ne $PID -and $_.CommandLine -and ($_.CommandLine -match '(?i)Run-MYLIBCloudReporting\.ps1|cloud-telemetry-cli\.mjs')})
    if($workers.Count){throw 'Reporter is still running; retry when idle.'}
    foreach($f in $needsUpdate){
        $src=Join-Path $PSScriptRoot $f;$dst=Join-Path $reporter $f
        $tmp=Join-Path $reporter ('.update-'+[guid]::NewGuid().ToString('N')+'.tmp')
        try{
            [IO.File]::WriteAllBytes($tmp,[IO.File]::ReadAllBytes($src))
            $changed.Add($f)
            Install-MYLIBReporterFile $tmp $dst
            if((Get-FileHash -LiteralPath $dst -Algorithm SHA256).Hash.ToLowerInvariant() -cne $manifest.files.PSObject.Properties[$f].Value.new){throw 'Installed update hash mismatch.'}
            if($f.EndsWith('.ps1')){Unblock-File -LiteralPath $dst}
        }finally{if(Test-Path -LiteralPath $tmp){Remove-Item -LiteralPath $tmp -Force}}
    }
}catch{
    foreach($f in $changed){
        try{
            $dst=Join-Path $reporter $f
            if($null -eq $old[$f]){
                if(Test-Path -LiteralPath $dst){Assert-RealPath $dst;Remove-Item -LiteralPath $dst -Force}
            }else{[IO.File]::WriteAllBytes($dst,$old[$f])}
        }catch{$rollbackOK=$false}
    }
    if(-not $rollbackOK){throw 'Reporting update rollback incomplete. Existing backup, cloud verification and retention tasks are unchanged. Reporting task left disabled; contact support.'}
    throw
}finally{
    if($disabled -and $rollbackOK){$null=Enable-ScheduledTask -TaskName $name}
}
Start-ScheduledTask -TaskName $name
Write-Host 'DASHBOARD REPORTING UPDATED. Backup, cloud verification, retention and archive files unchanged.'
Write-Host 'Wait one minute, then run Get-MYLIBCloudReportingStatus.ps1. Maintenance should say reported.'

# Local, transactional change to three task launch actions and one compatibility
# validator. No real recovery files or production data, passwords, or schedules.
[CmdletBinding()]
param([switch]$SelfTest,[switch]$Restore)
$ErrorActionPreference='Stop'
if($env:OS -ne 'Windows_NT' -or $PSVersionTable.PSEdition -ne 'Desktop' -or $PSVersionTable.PSVersion.Major -ne 5){throw 'Use Windows PowerShell 5.1.'}
if($SelfTest -and $Restore){throw 'Choose one mode.'}
function Hash([string]$p){
    $sha=[Security.Cryptography.SHA256]::Create()
    $stream=[IO.File]::OpenRead($p)
    try{return ([BitConverter]::ToString($sha.ComputeHash($stream))).Replace('-','').ToLowerInvariant()}
    finally{$stream.Dispose();$sha.Dispose()}
}
$sourceHash='2951955ef5dc20951edd63ec86a3a1b0b741571a8ac73a9fb48dd0380b4a0527'
$originalHash='2953e946ef3b7fa446ecef7dc9256441445745c94b64a960ecb2d8c8ef1c7db3'
$newHash='19f075c8c29089e0469e0a09af6bebe704180765250a368044390748d4263bf3'
$source=Join-Path $PSScriptRoot 'MYLIBSilentTasks.cs'
$original=Join-Path $PSScriptRoot 'RetirementCommon-original.ps1'
$new=Join-Path $PSScriptRoot 'RetirementCommon.ps1'
if((Hash $source) -cne $sourceHash -or (Hash $original) -cne $originalHash -or (Hash $new) -cne $newHash){throw 'Package hash check failed.'}
function Invoke-Launcher([string]$exe,[string]$mode,[int]$expected){
    $p=Start-Process -FilePath $exe -ArgumentList $mode -WorkingDirectory (Split-Path -Parent $exe) -Wait -PassThru
    if($p.ExitCode -ne $expected){throw ('Launcher test '+$mode+' expected '+$expected+' but got '+$p.ExitCode)}
}
function New-TestedLauncher([string]$stage){
    $root=Join-Path $stage 'MYLIB-Backup'
    $auto=Join-Path $root 'cloud-verifier-v2\automatic-v1'
    $sil=Join-Path $auto 'silent-launcher-v2'
    $ret=Join-Path $auto 'automatic-retention-v2'
    $null=New-Item -ItemType Directory -Path $sil,$ret -Force
    $exe=Join-Path $sil 'MYLIBSilentTasks.exe'
    $compiler=Join-Path ([Runtime.InteropServices.RuntimeEnvironment]::GetRuntimeDirectory()) 'csc.exe'
    if(-not (Test-Path -LiteralPath $compiler -PathType Leaf)){throw 'Built-in Windows .NET Framework compiler unavailable.'}
    & $compiler /nologo /target:winexe /platform:anycpu /optimize+ "/out:$exe" $source | Out-Host
    if($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $exe -PathType Leaf)){throw 'Launcher compile failed.'}
    $probeSrc=Join-Path $stage 'ConsoleProbe.cs'
    $probeExe=Join-Path $stage 'ConsoleProbe.exe'
    [IO.File]::WriteAllText($probeSrc,@'
using System;
using System.Runtime.InteropServices;
public static class ConsoleProbe {
    [DllImport("kernel32.dll")] static extern IntPtr GetConsoleWindow();
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    public static int Main(){
        var h=GetConsoleWindow();
        if(h!=IntPtr.Zero && IsWindowVisible(h)) return 91;
        Console.WriteLine("MYLIB-PROBE");
        return 17;
    }
}
'@)
    & $compiler /nologo /target:exe /platform:anycpu "/out:$probeExe" $probeSrc | Out-Host
    if($LASTEXITCODE -ne 0){throw 'Console probe compile failed.'}
    $runners=@(
        @{mode='backup';path=(Join-Path $root 'Run-MYLIBBackup.ps1')},
        @{mode='cloud';path=(Join-Path $auto 'Run-MYLIBCloudVerification.ps1')},
        @{mode='retention';path=(Join-Path $ret 'Run-MYLIBAutomaticRetention.ps1')})
    foreach($r in $runners){
        Copy-Item -LiteralPath $probeExe -Destination (Join-Path (Split-Path -Parent $r.path) 'ConsoleProbe.exe')
        [IO.File]::WriteAllText($r.path,@'
param([switch]$CoordinationProbe)
$ErrorActionPreference='Stop'
if((Get-Location).Path -ine $PSScriptRoot){exit 92}
$result=& (Join-Path $PSScriptRoot 'ConsoleProbe.exe') 2>$null
if($LASTEXITCODE -ne 17 -or ($result -join '') -cne 'MYLIB-PROBE'){exit 93}
if($CoordinationProbe){exit 73}
exit 17
'@)
        Invoke-Launcher $exe $r.mode 17
        if($r.mode -ne 'retention'){Invoke-Launcher $exe ($r.mode+'-probe') 73}
        foreach($expected in @(0,1,2)){[IO.File]::WriteAllText($r.path,('exit '+$expected));Invoke-Launcher $exe $r.mode $expected}
    }
    Invoke-Launcher $exe 'unknown' 1
    Remove-Item -LiteralPath $runners[2].path -Force
    Invoke-Launcher $exe 'retention' 1
    $bytes=[IO.File]::ReadAllBytes($exe);$pe=[BitConverter]::ToInt32($bytes,60)
    if([BitConverter]::ToUInt16($bytes,$pe+24+68) -ne 2){throw 'Expected GUI PE subsystem.'}
    # A cancelled launcher must terminate its PowerShell child. Use a marker
    # produced only by the disposable synthetic worker; never stop a real task.
    $fixture=$runners[0].path
    [IO.File]::WriteAllText($fixture,@'
[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'child.pid'),[string]$PID)
Start-Sleep -Seconds 60
exit 0
'@)
    $p=Start-Process -FilePath $exe -ArgumentList 'backup' -PassThru
    $marker=Join-Path $root 'child.pid'
    $childId=0
    try{
        for($i=0;$i -lt 100 -and -not (Test-Path -LiteralPath $marker);$i++){Start-Sleep -Milliseconds 100}
        if(-not (Test-Path -LiteralPath $marker)){throw 'Cancellation probe did not start.'}
        $childId=[int][IO.File]::ReadAllText($marker)
        $p.Kill();$p.WaitForExit()
        for($i=0;$i -lt 50 -and (Get-Process -Id $childId -ErrorAction SilentlyContinue);$i++){Start-Sleep -Milliseconds 100}
        if(Get-Process -Id $childId -ErrorAction SilentlyContinue){throw 'Cancellation probe left an orphan child.'}
    }finally{
        if(-not $p.HasExited){$p.Kill();$p.WaitForExit()}
        if($childId -gt 0 -and (Get-Process -Id $childId -ErrorAction SilentlyContinue)){Stop-Process -Id $childId -Force}
    }
    Write-Host 'SYNTHETIC WINDOWS TEST PASSED: all three launch routes, native child output, working directories, exit codes and cancellation.'
    return $exe
}
function Test-ActionValidator([string]$stage){
    # Import only the actual validator function AST into a disposable fixture.
    $tokens=$null;$errors=$null
    $ast=[Management.Automation.Language.Parser]::ParseFile($new,[ref]$tokens,[ref]$errors)
    if($errors.Count){throw 'Validator parse error.'}
    $fn=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Assert-MYLIBScheduledRunnerAction'},$true)
    if(-not $fn){throw 'Validator unavailable.'}
    . ([scriptblock]::Create($fn.Extent.Text))
    $InstallRoot=Join-Path $stage 'MYLIB-Backup'
    $AutoRoot=Join-Path $InstallRoot 'cloud-verifier-v2\automatic-v1'
    $RetireRoot=Join-Path $AutoRoot 'automatic-retention-v2'
    $BackupTaskName='MYLIB Daily Backup';$CloudTaskName='MYLIB Daily Cloud Verification';$RetireTask='MYLIB Automatic Retention'
    $RetireExe=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $sil=Join-Path $AutoRoot 'silent-launcher-v2'
    $xe=Join-Path $sil 'MYLIBSilentTasks.exe'
    $expectedHash=Hash $xe
    $receiptPath=Join-Path $sil 'LauncherReceipt.json'
    @{Version=2;SourceSha256=$sourceHash;SyntheticWindowsTestPassed=$true;LauncherSha256=$expectedHash}|ConvertTo-Json|Set-Content -LiteralPath $receiptPath -Encoding UTF8
    function Assert-PrivateRetentionDir([string]$p){if($p -ine $sil){throw 'wrong test path'}}
    function File-Sha256([string]$p){return (Hash $p)}
    function Read-SafeJson([string]$p){return (Get-Content -LiteralPath $p -Raw|ConvertFrom-Json)}
    function Expect-Rejected($task,[string]$runner){
        $rejected=$false
        try{Assert-MYLIBScheduledRunnerAction $task $runner}catch{$rejected=$true}
        if(-not $rejected){throw 'Unsafe action was accepted.'}
    }
    foreach($r in @(
        @{n=$BackupTaskName;path=(Join-Path $InstallRoot 'Run-MYLIBBackup.ps1');mode='backup'},
        @{n=$CloudTaskName;path=(Join-Path $AutoRoot 'Run-MYLIBCloudVerification.ps1');mode='cloud'},
        @{n=$RetireTask;path=(Join-Path $RetireRoot 'Run-MYLIBAutomaticRetention.ps1');mode='retention'})){
        $a=[pscustomobject]@{Execute=$RetireExe;Arguments=('-NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File "'+$r.path+'"');WorkingDirectory=(Split-Path -Parent $r.path)}
        $t=[pscustomobject]@{TaskName=$r.n;Actions=@($a)}
        Assert-MYLIBScheduledRunnerAction $t $r.path
        $a.Execute=$xe;$a.Arguments=$r.mode
        Assert-MYLIBScheduledRunnerAction $t $r.path
        $a.Arguments='unknown';Expect-Rejected $t $r.path;$a.Arguments=$r.mode
        $a.Execute=$xe+'.wrong';Expect-Rejected $t $r.path;$a.Execute=$xe
        $a.WorkingDirectory=$stage;Expect-Rejected $t $r.path;$a.WorkingDirectory=(Split-Path -Parent $r.path)
        $t.TaskName='MYLIB Retention Preview';Expect-Rejected $t $r.path;$t.TaskName=$r.n
        $record=Get-Content -LiteralPath $receiptPath -Raw|ConvertFrom-Json
        $record.LauncherSha256='0'*64;$record|ConvertTo-Json|Set-Content -LiteralPath $receiptPath -Encoding UTF8
        Expect-Rejected $t $r.path
        $record.LauncherSha256=$expectedHash;$record|ConvertTo-Json|Set-Content -LiteralPath $receiptPath -Encoding UTF8
    }
    Write-Host 'SILENT ACTION VALIDATOR TEST PASSED: exact original and silent routes, wrong path/arguments/task and wrong hash rejected.'
}
if($SelfTest){
    $stage=Join-Path ([IO.Path]::GetTempPath()) ('MYLIB silent tasks '+[guid]::NewGuid().ToString('N'))
    $null=New-Item -ItemType Directory -Path $stage
    try{$null=New-TestedLauncher $stage;Test-ActionValidator $stage}finally{Remove-Item -LiteralPath $stage -Recurse -Force}
    return
}
# Validate known installed baseline before loading it.
$auto=Join-Path $env:LOCALAPPDATA 'MYLIB-Backup\cloud-verifier-v2\automatic-v1'
$retire=Join-Path $auto 'automatic-retention-v2'
$common=Join-Path $retire 'RetirementCommon.ps1'
foreach($d in @((Split-Path -Parent (Split-Path -Parent $auto)),(Split-Path -Parent $auto),$auto,$retire)){
    $item=Get-Item -LiteralPath $d -Force
    if(-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Unexpected installed directory.'}
}
if((Hash (Join-Path $auto 'CloudVerifierCommon.ps1')) -cne 'df1aab1d0b6e4e40a1cb55f52c8e987eb105523303b730ca858dffa2f316d07e' -or (Hash (Join-Path $auto 'MYLIBMaintenanceLock.ps1')) -cne '7a83c3ca501c4bc4c3add247e2ad868ff7b36899288ef2700103cc6498673e0d' -or (Hash (Join-Path $retire 'coordination-manifest.json')) -cne '9e05b6f9ca48e0cad0a7f42a2c92d3dc13c2bfc21e4a2715a4d444e5b867a716'){throw 'Installed maintenance baseline changed.'}
$commonBefore=Hash $common
if($commonBefore -cnotin @($originalHash,$newHash)){throw 'Unrecognized retention validator.'}
. $common
Assert-Windows;Assert-AutoFolder;Assert-PrivateRetentionDir $RetireRoot
Assert-RealPath $common
$settings=Read-SafeJson $RetireSettings
if($settings.Policy -cne '30_verified_points_local_quarantine' -or $settings.Archive -cne $ArchiveRoot -or $settings.Enabled -ne $true -or $settings.PermanentPurgeEnabled -ne $false){throw 'Unexpected retention policy.'}
$silent=Join-Path $AutoRoot 'silent-launcher-v2'
$launcher=Join-Path $silent 'MYLIBSilentTasks.exe'
$recordPath=Join-Path $silent 'LauncherReceipt.json'
$journal=Join-Path $silent 'InstallJournal.json'
$items=@(
    @{Name=$BackupTaskName;Mode='backup';Runner=(Join-Path $InstallRoot 'Run-MYLIBBackup.ps1');Hash='45081834e0ebe0eaac5bd6a95867ae02a4b55b95595f446c6260bde5a590908e'},
    @{Name=$CloudTaskName;Mode='cloud';Runner=(Join-Path $AutoRoot 'Run-MYLIBCloudVerification.ps1');Hash='dcce306856c50f5e93c838397f5aa61845d1d8436de4603e0c953931f90aef3c'},
    @{Name=$RetireTask;Mode='retention';Runner=(Join-Path $RetireRoot 'Run-MYLIBAutomaticRetention.ps1');Hash='504d0c9be16fbca1570e6d864c1bb71668c1d82f42d335391e3a4d618b2af1e0'})
function Get-Task([string]$n){return (Get-ScheduledTask -TaskName $n -TaskPath '\')}
function Get-Signature([string]$n){
    [xml]$x=Export-ScheduledTask -TaskName $n -TaskPath '\'
    $s=$x.Task.Settings.CloneNode($true);$en=$s.SelectSingleNode("*[local-name()='Enabled']")
    if($en){$null=$s.RemoveChild($en)}
    return ($x.Task.Principals.OuterXml+'|'+$x.Task.Triggers.OuterXml+'|'+$s.OuterXml)
}
function Get-Mode($t,$r){
    $a=@($t.Actions)
    if($a.Count -ne 1 -or $a[0].WorkingDirectory -ine (Split-Path -Parent $r.Runner)){throw 'Unexpected task action.'}
    if($a[0].Execute -ieq $RetireExe -and $a[0].Arguments -ieq ('-NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File "'+$r.Runner+'"')){return 'original'}
    if($a[0].Execute -ieq $launcher -and $a[0].Arguments -ceq $r.Mode){return 'silent'}
    throw 'Unexpected task action.'
}
function Assert-Principal($t){
    if($t.Principal.LogonType -ne 'Interactive' -or $t.Principal.RunLevel -ne 'Limited'){throw 'Unexpected task principal.'}
    $sid=$t.Principal.UserId
    if($sid -ine $UserIdentity.Name -and $sid -ine $UserIdentity.User.Value){$sid=([Security.Principal.NTAccount]::new($sid)).Translate([Security.Principal.SecurityIdentifier]).Value;if($sid -ne $UserIdentity.User.Value){throw 'Task user changed.'}}
}
function Set-Mode($r,[string]$mode){
    $dir=Split-Path -Parent $r.Runner
    $a=if($mode -eq 'silent'){New-ScheduledTaskAction -Execute $launcher -Argument $r.Mode -WorkingDirectory $dir}else{New-ScheduledTaskAction -Execute $RetireExe -Argument ('-NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File "'+$r.Runner+'"') -WorkingDirectory $dir}
    $null=Set-ScheduledTask -TaskName $r.Name -TaskPath '\' -Action $a
    if((Get-Mode (Get-Task $r.Name) $r) -ne $mode){throw 'Task action verification failed.'}
}
function Set-Common([string]$src,[string]$expected){
    Assert-RealPath $common
    if((Hash $common) -ceq $expected){return}
    if((Hash $common) -cnotin @($originalHash,$newHash)){throw 'Retention validator changed unexpectedly.'}
    $tmp=Join-Path $RetireRoot ('.silent-'+[guid]::NewGuid().ToString('N')+'.tmp')
    $prev=$tmp+'.previous'
    try{
        [IO.File]::Copy($src,$tmp,$false)
        if((Hash $tmp) -cne $expected){throw 'Staged validator hash mismatch.'}
        [IO.File]::Replace($tmp,$common,$prev)
        if((Hash $common) -cne $expected){throw 'Validator replacement failed.'}
        Unblock-File -LiteralPath $common
    }finally{foreach($p in @($tmp,$prev)){if(Test-Path -LiteralPath $p){Remove-Item -LiteralPath $p -Force}}}
}
function Assert-NoWorkers{
    $procs=@(Get-CimInstance Win32_Process -Filter "Name='powershell.exe' OR Name='pwsh.exe' OR Name='node.exe' OR Name='rclone.exe' OR Name='MYLIBSilentTasks.exe'")
    foreach($p in $procs){
        if($p.ProcessId -eq $PID){continue}
        if($p.Name -ieq 'MYLIBSilentTasks.exe' -or ($p.CommandLine -and $p.CommandLine -match '(?i)(Run-MYLIB(?:Backup|CloudVerification|AutomaticRetention|RetentionPreview)\.ps1|Test-MYLIB.*Drill\.ps1|local-cli\.mjs|automatic-cloud-cli\.mjs|retirement-cli\.mjs|retention-cli\.mjs|typed-recovery\.mjs|recovery-drill\.mjs|local-services\.mjs)')){throw 'A backup, verification, retirement or recovery worker is still running.'}
    }
}
function Assert-InstalledFiles{
    foreach($r in $items){Assert-RealPath $r.Runner;if((Hash $r.Runner) -cne $r.Hash){throw 'An approved installed runner changed.'}}
}
Assert-InstalledFiles
if(Test-Path -LiteralPath $silent){Assert-PrivateRetentionDir $silent}
$prior=if(Test-Path -LiteralPath $journal){Read-SafeJson $journal}else{$null}
if($prior -and $prior.State -eq 'transaction_pending' -and -not $Restore){throw 'A previous installation was interrupted. Run this script with -Restore first.'}
$signatures=@{};$modes=@{};$states=@{}
foreach($r in $items){
    $t=Get-Task $r.Name
    Assert-Principal $t
    $modes[$r.Name]=Get-Mode $t $r
    $states[$r.Name]=[string]$t.State
    if($t.State -ne 'Ready' -and -not ($Restore -and $prior.State -eq 'transaction_pending' -and $t.State -eq 'Disabled')){throw 'Tasks must be Ready. Wait for the running task and retry.'}
    $signatures[$r.Name]=Get-Signature $r.Name
}
if(-not $Restore){
    if(@($modes.Values|Where-Object {$_ -eq 'silent'}).Count -eq 3 -and $commonBefore -ceq $newHash){
        foreach($r in $items){Assert-MYLIBScheduledRunnerAction (Get-Task $r.Name) $r.Runner}
        Write-Host 'All three tasks are already silent.';return
    }
    if(@($modes.Values|Where-Object {$_ -ne 'original'}).Count -or $commonBefore -cne $originalHash){throw 'Mixed installation state. Run -Restore first.'}
    $null=Assert-InstalledCoordination $RetireRoot
    Assert-PrivateRetentionDir $ArchiveRoot
}
. (Join-Path $AutoRoot 'MYLIBMaintenanceLock.ps1')
$stage=$null;$lock=$null;$transaction=$false;$modified=$false;$success=$false;$rollbackOk=$true
try{
    if(-not (Test-Path -LiteralPath $silent)){New-PrivateRetentionDir $silent}
    Assert-PrivateRetentionDir $silent
    if(-not $Restore){
        $stage=Join-Path $silent ('.test-'+[guid]::NewGuid().ToString('N'))
        $null=New-Item -ItemType Directory -Path $stage
        $tested=New-TestedLauncher $stage
        Test-ActionValidator $stage
        $testHash=Hash $tested
    }
    foreach($r in $items){
        $t=Get-Task $r.Name
        if((Get-Mode $t $r) -ne $modes[$r.Name] -or (Get-Signature $r.Name) -cne $signatures[$r.Name] -or [string]$t.State -ne $states[$r.Name]){throw 'Task changed or became busy; retry later.'}
    }
    Assert-NoWorkers
    $lock=Enter-MYLIBMaintenanceLock
    if(-not $lock){throw 'Maintenance busy; retry later.'}
    Write-SafeJson $journal @{State='transaction_pending';Phase=if($Restore){'restore'}else{'enable'};AllOriginallyEnabled=$true;StartedUtc=[DateTime]::UtcNow.ToString('o')}
    $transaction=$true
    foreach($r in $items){if((Get-Task $r.Name).State -ne 'Disabled'){$null=Disable-ScheduledTask -TaskName $r.Name -TaskPath '\'}}
    Assert-NoWorkers
    foreach($r in $items){if((Get-Task $r.Name).State -ne 'Disabled'){throw 'Task did not disable.'}}
    Assert-InstalledFiles
    $modified=$true
    if($Restore){
        foreach($r in $items){Set-Mode $r 'original'}
        Set-Common $original $originalHash
    }else{
        if(Test-Path -LiteralPath $launcher){
            Assert-RealPath $launcher
            [IO.File]::Replace($tested,$launcher,(Join-Path $stage 'previous.exe'))
        }else{[IO.File]::Move($tested,$launcher)}
        if((Hash $launcher) -cne $testHash){throw 'Installed launcher hash mismatch.'}
        Write-SafeJson $recordPath @{Version=2;SourceSha256=$sourceHash;LauncherSha256=$testHash;SyntheticWindowsTestPassed=$true;CheckedAtUtc=[DateTime]::UtcNow.ToString('o')}
        Set-Common $new $newHash
        foreach($r in $items){Set-Mode $r 'silent'}
        # Both real original coordinated scripts must refuse the lock through
        # the new launcher; probe mode exits before any credential/API access.
        Invoke-Launcher $launcher 'backup-probe' 73
        Invoke-Launcher $launcher 'cloud-probe' 73
        $lock.Dispose();$lock=$null
        Invoke-Launcher $launcher 'backup-probe' 0
        Invoke-Launcher $launcher 'cloud-probe' 0
        $lock=Enter-MYLIBMaintenanceLock
        if(-not $lock){throw 'Maintenance lock unavailable after probes.'}
    }
    foreach($r in $items){if((Get-Signature $r.Name) -cne $signatures[$r.Name]){throw 'Task schedule changed unexpectedly.'}}
    foreach($r in $items){$null=Enable-ScheduledTask -TaskName $r.Name -TaskPath '\'}
    . $common
    $null=Assert-InstalledCoordination $RetireRoot
    $target=if($Restore){'original'}else{'silent'}
    foreach($r in $items){
        $t=Get-Task $r.Name;Assert-Principal $t
        if((Get-Mode $t $r) -ne $target -or (Get-Signature $r.Name) -cne $signatures[$r.Name] -or $t.State -eq 'Disabled'){throw 'Final task verification failed.'}
        if(-not $Restore){Assert-MYLIBScheduledRunnerAction $t $r.Runner}
    }
    Write-SafeJson $journal @{State='transaction_completed';Mode=$target;AllOriginallyEnabled=$true;CheckedAtUtc=[DateTime]::UtcNow.ToString('o')}
    $success=$true
}catch{
    $failure=$_
    if($transaction){
        try{
            # If nothing changed, only restore enabled states. Otherwise
            # return to the exact known original action and validator.
            if($modified){
                if(-not $lock){$lock=Enter-MYLIBMaintenanceLock;if(-not $lock){throw 'Rollback lock unavailable.'}}
                foreach($r in $items){if((Get-Task $r.Name).State -eq 'Running'){throw 'Reporter/backup became active before rollback.'};$null=Disable-ScheduledTask -TaskName $r.Name -TaskPath '\'}
                Assert-NoWorkers
                foreach($r in $items){Set-Mode $r 'original'}
                Set-Common $original $originalHash
            }
            foreach($r in $items){$null=Enable-ScheduledTask -TaskName $r.Name -TaskPath '\'}
            Write-SafeJson $journal @{State='rolled_back';AllOriginallyEnabled=$true;CheckedAtUtc=[DateTime]::UtcNow.ToString('o')}
        }catch{$rollbackOk=$false}
    }
    if(-not $rollbackOk){throw 'Rollback not confirmed. Run this package with -Restore when tasks are idle; do not delete any files.'}
    throw $failure
}finally{
    if($lock){$lock.Dispose()}
    if($stage -and (Test-Path -LiteralPath $stage)){Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue}
}
if($success){
    $tasks=@{}
    foreach($r in $items){$t=Get-Task $r.Name;$tasks[$r.Name]=@{Mode=(Get-Mode $t $r);State=[string]$t.State}}
    $rep=Get-Task 'MYLIB Cloud Dashboard Reporting'
    $tasks[$rep.TaskName]=@{Mode='existing_pilot_unchanged';State=[string]$rep.State}
    @{State=if($Restore){'original_maintenance_launchers_restored'}else{'silent_maintenance_tasks_enabled'};Tasks=$tasks;SchedulesUnchanged=$true;PrincipalsUnchanged=$true;RetentionValidatorVerified=$true;RunnerFilesModified=0;RecoveryFilesModified=0;ProductionAccess=$false;PermanentPurgeEnabled=$false;ExistingRetentionPolicyUnchanged=$true;ActualScheduledRuns='await_next_normal_triggers';CheckedAtUtc=[DateTime]::UtcNow.ToString('o')}|ConvertTo-Json -Depth 6
}

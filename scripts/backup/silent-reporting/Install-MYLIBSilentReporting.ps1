# MY LIB dashboard reporting only. No backup, retention, key, or recovery file changes.
[CmdletBinding()]
param([switch]$SelfTest,[switch]$Restore)
$ErrorActionPreference='Stop'
if($env:OS -ne 'Windows_NT' -or $PSVersionTable.PSEdition -ne 'Desktop' -or $PSVersionTable.PSVersion.Major -ne 5){throw 'Use Windows PowerShell 5.1.'}
if($SelfTest -and $Restore){throw 'Choose only one mode.'}
$launcherName='MYLIBSilentReporting-v1.exe'
$runnerName='Run-MYLIBCloudReporting.ps1'
$psExe=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
function New-TestedLauncher([string]$Stage) {
    $compiler=Join-Path ([Runtime.InteropServices.RuntimeEnvironment]::GetRuntimeDirectory()) 'csc.exe'
    if(-not (Test-Path -LiteralPath $compiler -PathType Leaf)){throw 'Windows .NET Framework compiler unavailable. No scheduled task changed.'}
    $code=@'
using System;
using System.Diagnostics;
using System.IO;
internal static class MYLIBSilentReporting {
    // GUI executable: no console created for this parent. No arbitrary command
    // line, external downloads, elevation, credential access or logging.
    public static int Main(string[] args) {
        try {
            if (args.Length != 0) return 1;
            string folder = AppDomain.CurrentDomain.BaseDirectory;
            string script = Path.Combine(folder, "Run-MYLIBCloudReporting.ps1");
            string ps = Path.Combine(Environment.SystemDirectory,
                @"WindowsPowerShell\v1.0\powershell.exe");
            if (!File.Exists(script) || !File.Exists(ps)) return 1;
            var info = new ProcessStartInfo(ps);
            info.Arguments = "-NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File \"" + script + "\"";
            info.WorkingDirectory = folder;
            info.UseShellExecute = false;
            info.CreateNoWindow = true;
            info.WindowStyle = ProcessWindowStyle.Hidden;
            using (var child = Process.Start(info)) {
                child.WaitForExit();
                return child.ExitCode;
            }
        } catch { return 1; }
    }
}
'@
    $probe=@'
using System;
using System.Runtime.InteropServices;
public static class ConsoleProbe {
    [DllImport("kernel32.dll")] static extern IntPtr GetConsoleWindow();
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    public static int Main() {
        IntPtr h=GetConsoleWindow();
        if (h != IntPtr.Zero && IsWindowVisible(h)) return 91;
        Console.WriteLine("MYLIB-SYNTHETIC-PROBE");
        return 17;
    }
}
'@
    $src=Join-Path $Stage 'Launcher.cs'
    $probeSrc=Join-Path $Stage 'ConsoleProbe.cs'
    $exe=Join-Path $Stage $launcherName
    $probeExe=Join-Path $Stage 'ConsoleProbe.exe'
    [IO.File]::WriteAllText($src,$code)
    [IO.File]::WriteAllText($probeSrc,$probe)
    & $compiler /nologo /target:winexe /platform:anycpu /optimize+ "/out:$exe" $src | Out-Host
    if($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $exe -PathType Leaf)){throw 'Launcher compile failed.'}
    & $compiler /nologo /target:exe /platform:anycpu "/out:$probeExe" $probeSrc | Out-Host
    if($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $probeExe -PathType Leaf)){throw 'Synthetic probe compile failed.'}
    $fake=Join-Path $Stage $runnerName
    $fixture=@'
$ErrorActionPreference='Stop'
if((Get-Location).Path -ine $PSScriptRoot){exit 92}
# Exercise the same native-child output-capture pattern as the installed reporter.
$result=& (Join-Path $PSScriptRoot 'ConsoleProbe.exe') 2>$null
if($LASTEXITCODE -ne 17 -or ($result -join '') -cne 'MYLIB-SYNTHETIC-PROBE'){exit 93}
exit 17
'@
    [IO.File]::WriteAllText($fake,$fixture)
    $p=Start-Process -FilePath $exe -WorkingDirectory $Stage -Wait -PassThru
    if($p.ExitCode -ne 17){throw ('Synthetic native-child or exit-code probe failed: '+$p.ExitCode)}
    foreach($expected in @(0,1,2)){
        [IO.File]::WriteAllText($fake,('exit '+$expected))
        $p=Start-Process -FilePath $exe -WorkingDirectory $Stage -Wait -PassThru
        if($p.ExitCode -ne $expected){throw 'Launcher did not preserve the child exit code.'}
    }
    Remove-Item -LiteralPath $fake -Force
    $p=Start-Process -FilePath $exe -WorkingDirectory $Stage -Wait -PassThru
    if($p.ExitCode -ne 1){throw 'Launcher did not fail closed for a missing runner.'}
    # Verify PE subsystem (Windows GUI = 2) in addition to the actual child test.
    $bytes=[IO.File]::ReadAllBytes($exe)
    $pe=[BitConverter]::ToInt32($bytes,60)
    if([BitConverter]::ToUInt16($bytes,$pe+24+68) -ne 2){throw 'Launcher is not a GUI-subsystem executable.'}
    Write-Host 'SYNTHETIC WINDOWS LAUNCHER TEST PASSED: GUI executable, native child, working directory and exit codes.'
    return $exe
}
# The synthetic-only mode is also used on a clean Windows CI machine.
if($SelfTest){
    $stage=Join-Path ([IO.Path]::GetTempPath()) ('MYLIB silent test '+[guid]::NewGuid().ToString('N'))
    $null=New-Item -ItemType Directory -Path $stage
    try{$null=New-TestedLauncher $stage}finally{Remove-Item -LiteralPath $stage -Recurse -Force}
    return
}
$verifier=Join-Path $env:LOCALAPPDATA 'MYLIB-Backup\cloud-verifier-v2\automatic-v1'
. (Join-Path $verifier 'CloudVerifierCommon.ps1')
Assert-Windows; Assert-AutoFolder
$reporter=Join-Path $verifier 'dashboard-reporter-v1'
Assert-RealPath $reporter $true
$acl=[IO.Directory]::GetAccessControl($reporter,[Security.AccessControl.AccessControlSections]'Access,Owner')
$rules=@($acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]))
if(-not $acl.AreAccessRulesProtected -or $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $UserIdentity.User.Value -or $rules.Count -ne 1 -or $rules[0].IdentityReference.Value -ne $UserIdentity.User.Value -or $rules[0].AccessControlType -ne 'Allow' -or $rules[0].FileSystemRights -ne 'FullControl'){throw 'Reporter ACL not confirmed.'}
$runner=Join-Path $reporter $runnerName
Assert-RealPath $runner
$launcher=Join-Path $reporter $launcherName
$name='MYLIB Cloud Dashboard Reporting'
$originalArgs='-NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File "'+$runner+'"'
function Get-ReporterTask {
    $tasks=@(Get-ScheduledTask -TaskName $name -TaskPath '\' -ErrorAction Stop)
    if($tasks.Count -ne 1){throw 'Reporter task not uniquely identified.'}
    return $tasks[0]
}
function Get-ActionMode($Task){
    $a=@($Task.Actions)
    if($a.Count -ne 1 -or $a[0].WorkingDirectory -ine $reporter){throw 'Unexpected reporter action; nothing changed.'}
    if($a[0].Execute -ieq $psExe -and $a[0].Arguments -ieq $originalArgs){return 'original'}
    if($a[0].Execute -ieq $launcher -and [string]::IsNullOrEmpty($a[0].Arguments)){return 'silent'}
    throw 'Unknown reporter action; nothing changed.'
}
function Get-ScheduleSignature {
    [xml]$x=Export-ScheduledTask -TaskName $name -TaskPath '\'
    # Enabled is deliberately changed only inside the installation transaction.
    $settings=$x.Task.Settings.CloneNode($true)
    $enabled=$settings.SelectSingleNode("*[local-name()='Enabled']")
    if($enabled){$null=$settings.RemoveChild($enabled)}
    return ($x.Task.Principals.OuterXml+'|'+$x.Task.Triggers.OuterXml+'|'+$settings.OuterXml)
}
function Set-ReporterAction([string]$Mode) {
    if($Mode -eq 'original'){
        $a=New-ScheduledTaskAction -Execute $psExe -Argument $originalArgs -WorkingDirectory $reporter
    }else{
        $a=New-ScheduledTaskAction -Execute $launcher -WorkingDirectory $reporter
    }
    $null=Set-ScheduledTask -TaskName $name -TaskPath '\' -Action $a
    if((Get-ActionMode (Get-ReporterTask)) -ne $Mode){throw 'Task action verification failed.'}
}
$t=Get-ReporterTask
$mode=Get-ActionMode $t
if($t.Principal.LogonType -ne 'Interactive' -or $t.Principal.RunLevel -ne 'Limited'){throw 'Unexpected reporter principal.'}
try{$sid=if($t.Principal.UserId -eq $UserIdentity.User.Value){$UserIdentity.User.Value}else{([Security.Principal.NTAccount]::new($t.Principal.UserId)).Translate([Security.Principal.SecurityIdentifier]).Value}}catch{throw 'Cannot confirm reporter user.'}
if($sid -ne $UserIdentity.User.Value){throw 'Reporter belongs to another user.'}
$target=if($Restore){'original'}else{'silent'}
if($mode -eq $target){
    if($mode -eq 'silent'){Assert-RealPath $launcher}
    Write-Host ('Reporter already in '+$mode+' mode. No changes.')
    return
}
if($t.State -ne 'Ready'){throw 'Reporter must be Ready. Wait for it to finish; no changes made.'}
$signature=Get-ScheduleSignature
$stage=$null
$disabled=$false
$actionAttempted=$false
$enabled=$false
try {
    if(-not $Restore){
        # Pin the known installed v2.2 runner; no edits to its implementation.
        if((Get-FileHash -LiteralPath $runner -Algorithm SHA256).Hash -ine '2ed66a6dc558279b86167390f9cbc1d774e8cc442c0a525df21d1b1d170b85d5'){throw 'Unrecognized installed reporting runner. No changes made.'}
        $stage=Join-Path $reporter ('.silent-test-'+[guid]::NewGuid().ToString('N'))
        $null=New-Item -ItemType Directory -Path $stage
        Assert-RealPath $stage $true
        $tested=New-TestedLauncher $stage
        $testedHash=(Get-FileHash -LiteralPath $tested -Algorithm SHA256).Hash

    }
    # Recheck after compilation. Do not terminate a running reporter.
    if((Get-ReporterTask).State -ne 'Ready' -or (Get-ActionMode (Get-ReporterTask)) -ne $mode -or (Get-ScheduleSignature) -cne $signature){throw 'Reporter changed or became busy; retry later.'}
    $null=Disable-ScheduledTask -TaskName $name -TaskPath '\'
    $disabled=$true
    $workers=@(Get-CimInstance Win32_Process -Filter "Name='powershell.exe' OR Name='node.exe' OR Name='MYLIBSilentReporting-v1.exe'"|Where-Object {$_.ProcessId -ne $PID -and ($_.Name -eq $launcherName -or ($_.CommandLine -and $_.CommandLine -match '(?i)Run-MYLIBCloudReporting\.ps1|cloud-telemetry-cli\.mjs'))})
    if($workers.Count){throw 'Reporter is still running; retry once idle.'}
    if(-not $Restore){
        # The original task is disabled and no reporter worker is present.
        if(Test-Path -LiteralPath $launcher){
            Assert-RealPath $launcher
            [IO.File]::Replace($tested,$launcher,(Join-Path $stage 'previous.exe'))
        }else{[IO.File]::Move($tested,$launcher)}
        if((Get-FileHash -LiteralPath $launcher -Algorithm SHA256).Hash -ne $testedHash){throw 'Launcher copy verification failed.'}
    }
    $actionAttempted=$true
    Set-ReporterAction $target
    if((Get-ScheduleSignature) -cne $signature){throw 'Schedule or principal changed unexpectedly.'}
    $null=Enable-ScheduledTask -TaskName $name -TaskPath '\'
    $enabled=$true
    if((Get-ActionMode (Get-ReporterTask)) -ne $target -or (Get-ScheduleSignature) -cne $signature){throw 'Final task verification failed.'}
}catch{
    $failure=$_
    if($disabled){
        try{
            if($actionAttempted){if($enabled){$null=Disable-ScheduledTask -TaskName $name -TaskPath '\'};Set-ReporterAction $mode}
            $null=Enable-ScheduledTask -TaskName $name -TaskPath '\'
        }catch{throw 'Reporter rollback could not be confirmed. Check the reporting task before continuing. Backup, cloud verification and retention were not changed.'}
    }
    throw $failure
}finally{
    if($stage -and (Test-Path -LiteralPath $stage)){Remove-Item -LiteralPath $stage -Recurse -Force}
}
# Start the same reporter, with the same user and original script. Status is
# confirmed separately; no acceptance is claimed for a task not yet completed.
Start-ScheduledTask -TaskName $name -TaskPath '\'
@{State=if($Restore){'original_reporting_restored'}else{'silent_reporting_pilot_enabled'};Task=$name;ScheduleUnchanged=$true;PrincipalUnchanged=$true;BackupCloudRetentionTasksModified=$false;ProductionDataModified=$false;ReportingAcceptance='started_check_status_after_one_minute'}|ConvertTo-Json

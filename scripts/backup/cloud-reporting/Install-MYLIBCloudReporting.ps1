# Install only the third, metadata-only reporting task.
$ErrorActionPreference='Stop'
$verifier=Join-Path $env:LOCALAPPDATA 'MYLIB-Backup\cloud-verifier-v2\automatic-v1'
. (Join-Path $verifier 'CloudVerifierCommon.ps1')
Assert-Windows
Assert-AutoFolder
if ((Get-TimeZone).Id -ne 'India Standard Time') { throw 'Expected India Standard Time. No timezone change will be made.' }
$cloud=Get-ScheduledTask -TaskName $CloudTaskName
if ($cloud.State -notin @('Ready','Running') -or @($cloud.Triggers | Where-Object { $_ -and $_.Enabled }).Count -eq 0) { throw 'Enable and verify the existing cloud verification task first.' }
$reporter=Join-Path $verifier 'dashboard-reporter-v1'
$name='MYLIB Cloud Dashboard Reporting'
if ((Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) -or (Test-Path -LiteralPath $reporter)) { throw 'Reporter already installed or a partial installation exists. Do not overwrite.' }
$files=@('Run-MYLIBCloudReporting.ps1','cloud-telemetry.mjs','cloud-telemetry-cli.mjs','Collect-MYLIBMaintenance.ps1','maintenance-telemetry.mjs')
foreach($f in $files){ Assert-RealPath (Join-Path $PSScriptRoot $f) }
New-Item -ItemType Directory -Path $reporter | Out-Null
$acl=New-Object System.Security.AccessControl.DirectorySecurity
$acl.SetOwner($UserIdentity.User)
$acl.SetAccessRuleProtection($true,$false)
$acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule($UserIdentity.User,'FullControl','ContainerInherit,ObjectInherit','None','Allow')))
[IO.Directory]::SetAccessControl($reporter,$acl)
foreach($f in $files){
    $src=Join-Path $PSScriptRoot $f
    $dest=Join-Path $reporter $f
    Copy-Item -LiteralPath $src -Destination $dest
    if((Get-FileHash -LiteralPath $src -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath $dest -Algorithm SHA256).Hash){throw 'Reporter install hash mismatch.'}
    if($f.EndsWith('.ps1')){Unblock-File -LiteralPath $dest}
}
$powerShell=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$action=New-ScheduledTaskAction -Execute $powerShell -Argument ('-NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File "'+(Join-Path $reporter 'Run-MYLIBCloudReporting.ps1')+'"') -WorkingDirectory $reporter
$triggers=@()
# Every half hour during the verification window. User logon also reports.
for($i=20;$i -le 47;$i++){ $triggers+=New-ScheduledTaskTrigger -Daily -At ([DateTime]::Today.AddMinutes($i*30+10)) }
$triggers+=New-ScheduledTaskTrigger -AtLogOn -User $UserIdentity.Name
$principal=New-ScheduledTaskPrincipal -UserId $UserIdentity.Name -LogonType Interactive -RunLevel Limited
$settings=New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 20) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$null=Register-ScheduledTask -TaskName $name -Action $action -Trigger $triggers -Principal $principal -Settings $settings -Description 'Report typed cloud verification metadata; no backup, cloud access, or restore.'
Start-ScheduledTask -TaskName $name
Write-Host 'MY LIB dashboard reporting task started. Existing V5 and cloud verification tasks are unchanged.'
Write-Host 'Wait one minute, then run Get-MYLIBCloudReportingStatus.ps1.'

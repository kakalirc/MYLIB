$ErrorActionPreference='Stop'
$name='MYLIB Cloud Dashboard Reporting'
$task=Get-ScheduledTask -TaskName $name
$info=Get-ScheduledTaskInfo -TaskName $name
$reporter=Join-Path $env:LOCALAPPDATA 'MYLIB-Backup\cloud-verifier-v2\automatic-v1\dashboard-reporter-v1'
$file=Join-Path $reporter 'LastReportingStatus.json'
$result=if(Test-Path -LiteralPath $file -PathType Leaf){Get-Content -LiteralPath $file -Raw | ConvertFrom-Json}else{$null}
@{TaskState=[string]$task.State;LastTaskResult=$info.LastTaskResult;Report=$result} | ConvertTo-Json -Depth 5

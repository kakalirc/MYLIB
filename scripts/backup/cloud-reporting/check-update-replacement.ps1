# Isolated actual filesystem test of the helper in the updater, not an
# invocation of the installer. Never reads or alters MY LIB task or data paths.
$ErrorActionPreference='Stop'
$tokens=$null;$errors=$null
$installer=Join-Path $PSScriptRoot 'Update-MYLIBCloudReporting.ps1'
$ast=[System.Management.Automation.Language.Parser]::ParseFile($installer,[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'Installer syntax error.'}
$definition=@($ast.FindAll({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq 'Install-MYLIBReporterFile'},$false))
if($definition.Count -ne 1){throw 'Installer replacement helper missing.'}
. ([scriptblock]::Create($definition[0].Extent.Text))
$root=Join-Path ([IO.Path]::GetTempPath()) ('mylib-replacement-fixture-'+[guid]::NewGuid().ToString('N'))
$null=New-Item -ItemType Directory -Path $root
try{
    $temporary=Join-Path $root 'staged.tmp'
    $destination=Join-Path $root 'runner.ps1'
    [IO.File]::WriteAllText($temporary,'replacement fixture v2')
    [IO.File]::WriteAllText($destination,'original fixture v1')
    Install-MYLIBReporterFile $temporary $destination
    if([IO.File]::ReadAllText($destination) -cne 'replacement fixture v2' -or (Test-Path -LiteralPath $temporary) -or (Test-Path -LiteralPath ($temporary+'.previous'))){throw 'Existing destination replacement failed.'}
    # Exercise creation of a newly introduced reporter module, too.
    $newDestination=Join-Path $root 'new-module.mjs'
    [IO.File]::WriteAllText($temporary,'new module fixture')
    Install-MYLIBReporterFile $temporary $newDestination
    if([IO.File]::ReadAllText($newDestination) -cne 'new module fixture' -or (Test-Path -LiteralPath $temporary) -or (Test-Path -LiteralPath ($temporary+'.previous'))){throw 'New destination install failed.'}
    # An unexpected backup path must not be consumed or overwritten.
    [IO.File]::WriteAllText($temporary,'next update fixture')
    [IO.File]::WriteAllText(($temporary+'.previous'),'unrelated fixture')
    $blocked=$false
    try{Install-MYLIBReporterFile $temporary $destination}catch{$blocked=$true}
    if(-not $blocked -or [IO.File]::ReadAllText($destination) -cne 'replacement fixture v2' -or [IO.File]::ReadAllText(($temporary+'.previous')) -cne 'unrelated fixture'){throw 'Unexpected backup path was not protected.'}
    Write-Host ('Reporter existing/new file replacement and collision protection passed under PowerShell '+$PSVersionTable.PSVersion)
}finally{Remove-Item -LiteralPath $root -Recurse -Force}

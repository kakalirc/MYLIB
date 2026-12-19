# Exercise the actual collector helpers using synthetic metadata only; no
# OneDrive or archive files, scheduled tasks or real backup data are accessed.
$ErrorActionPreference='Stop'
$tokens=$null;$errors=$null
$ast=[System.Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot 'Collect-MYLIBMaintenance.ps1'),[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'Collector syntax error.'}
foreach($name in @('SafeDay','Assert-ActiveMetadataDirectory','ReadInventory')){
    $definitions=@($ast.FindAll({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq $name},$true))
    if($definitions.Count -ne 1){throw 'Expected inventory helper missing.'}
    . ([scriptblock]::Create($definitions[0].Extent.Text))
}
$script:folder=[pscustomobject]@{PSIsContainer=$true;LinkType=$null;Attributes=([IO.FileAttributes]::Directory -bor [IO.FileAttributes]::ReparsePoint)}
$script:entries=@()
function Get-Item {param($LiteralPath,[switch]$Force,$ErrorAction) $script:folder}
function Get-ChildItem {param($LiteralPath,[switch]$Force,$ErrorAction) $script:entries}
function Assert-RealPath($Path,[bool]$Directory=$false){
    if(($script:folder.Attributes -band [IO.FileAttributes]::ReparsePoint) -or [bool]$script:folder.PSIsContainer -ne $Directory){throw 'Strict archive path check'}
}
function Assert-Blocked([scriptblock]$Call){
    $blocked=$false;try{& $Call|Out-Null}catch{$blocked=$true}
    if(-not $blocked){throw 'Unsafe inventory was permitted'}
}
function File-Meta([string]$Name,[long]$Length,[IO.FileAttributes]$Attributes,[bool]$Container=$false,$LinkType=$null){
    [pscustomobject]@{Name=$Name;Length=$Length;Attributes=$Attributes;PSIsContainer=$Container;LinkType=$LinkType}
}
# Match both OneDrive directory and active file attributes seen on the laptop.
$placeholder=[IO.FileAttributes]::Archive -bor [IO.FileAttributes]::ReparsePoint
$script:entries=@(
    (File-Meta 'snap-2026-12-13.enc' 40 $placeholder),
    (File-Meta 'snap-2026-12-19.enc' 40 $placeholder),
    (File-Meta ('blob-'+('a'*64)+'.enc') 50 $placeholder),
    (File-Meta 'unrelated-folder' 0 ([IO.FileAttributes]::Directory) $true)
)
$result=ReadInventory 'synthetic-cloud' $false
if($result.Count -ne 2 -or $result.First -cne '2026-12-13' -or $result.Last -cne '2026-12-19'){throw 'OneDrive placeholder inventory failed'}
$script:folder.LinkType='Junction'
Assert-Blocked {ReadInventory 'synthetic-cloud' $false}
$script:folder.LinkType=$null
Assert-Blocked {ReadInventory 'synthetic-archive' $true}
$script:entries=@((File-Meta 'snap-2026-12-13.enc' 40 $placeholder $false 'SymbolicLink'))
Assert-Blocked {ReadInventory 'synthetic-cloud' $false}
$script:entries=@((File-Meta 'snap-2026-12-32.enc' 40 $placeholder))
Assert-Blocked {ReadInventory 'synthetic-cloud' $false}
$script:entries=@((File-Meta 'snap-2026-12-13.enc' 0 ([IO.FileAttributes]::Directory) $true))
Assert-Blocked {ReadInventory 'synthetic-cloud' $false}
$script:folder.Attributes=[IO.FileAttributes]::Directory
$script:entries=@()
$a=ReadInventory 'synthetic-archive' $true
if($a.Count -ne 0 -or $a.Bytes -ne 0 -or $null -ne $a.First -or $null -ne $a.Last){throw 'Empty archive inventory failed'}
$script:entries=@((File-Meta 'snap-2026-12-13.enc' 40 ([IO.FileAttributes]::Archive)),(File-Meta ('db-'+('a'*64)+'.enc') 90 ([IO.FileAttributes]::Archive)))
$a=ReadInventory 'synthetic-archive' $true
if($a.Count -ne 1 -or $a.Bytes -ne 130){throw 'Archive count/size calculation failed'}
$script:entries=@((File-Meta 'snap-2026-12-13.enc' 40 $placeholder))
Assert-Blocked {ReadInventory 'synthetic-archive' $true}
Write-Host ('OneDrive projected metadata accepted; junctions, linked or invalid encrypted entries and redirected archives rejected; empty and nonempty archive inventory passed under PowerShell '+$PSVersionTable.PSVersion)

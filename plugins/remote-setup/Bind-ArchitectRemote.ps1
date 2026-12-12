[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][ValidatePattern('(?-i)^asdk_app_[A-Za-z0-9][A-Za-z0-9_-]*\z')][string]$AppId,
    [Parameter(Mandatory=$true)][string]$OutputZip
)
$ErrorActionPreference = 'Stop'
if (-not [IO.Path]::IsPathRooted($OutputZip) -or [IO.Path]::GetExtension($OutputZip) -ne '.zip') { throw 'Choose an absolute .zip output path.' }
$target = [IO.Path]::GetFullPath($OutputZip)
if (Test-Path -LiteralPath $target) { throw 'Output already exists; choose a new ZIP.' }
foreach ($denied in @($env:APPDATA,$env:LOCALAPPDATA)) {
    if ($denied -and $target.StartsWith(([IO.Path]::GetFullPath($denied).TrimEnd('\') + '\'), [StringComparison]::OrdinalIgnoreCase)) { throw 'Output must be outside AppData.' }
}
$source = Join-Path $PSScriptRoot 'plugin'
$manifest = Get-Content -LiteralPath (Join-Path $source 'plugin.json') -Raw | ConvertFrom-Json
if ($manifest.name -ne 'architect-remote' -or $manifest.extensions.'com.openai'.requires_local_executor) { throw 'Unexpected plugin identity or local execution requirement.' }
$manifest.extensions.'com.openai' | Add-Member -NotePropertyName apps -NotePropertyValue './.app.json' -Force
$mapping = @{ apps = @{ architect = @{ id = $AppId } } }
$parent = [IO.Path]::GetDirectoryName($target)
[IO.Directory]::CreateDirectory($parent) | Out-Null
$staging = Join-Path $parent ('.architect-remote-' + [Guid]::NewGuid().ToString('N'))
$partial = $staging + '.zip'
try {
    [IO.Directory]::CreateDirectory($staging) | Out-Null
    Copy-Item -LiteralPath (Join-Path $source 'skills') -Destination $staging -Recurse
    $encoding = New-Object Text.UTF8Encoding($false)
    [IO.File]::WriteAllText((Join-Path $staging 'plugin.json'), ($manifest | ConvertTo-Json -Depth 20), $encoding)
    [IO.File]::WriteAllText((Join-Path $staging '.app.json'), ($mapping | ConvertTo-Json -Depth 10), $encoding)
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::CreateFromDirectory($staging, $partial)
    $archive = [IO.Compression.ZipFile]::OpenRead($partial)
    try {
        $names = @($archive.Entries | ForEach-Object { $_.FullName.Replace('\','/') })
        if ($names -notcontains 'plugin.json' -or $names -notcontains '.app.json' -or @($names | Where-Object { $_ -match '^skills/[^/]+/SKILL\.md$' }).Count -ne 9) { throw 'Generated ZIP is missing required plugin files.' }
        if (@($names | Where-Object { $_ -notmatch '^(plugin\.json|\.app\.json|skills/)' }).Count -gt 0) { throw 'Unexpected archive entry.' }
    } finally { $archive.Dispose() }
    [IO.File]::Move($partial,$target)
    Write-Output "Created $target. Registration and actual cloud access are not verified by packaging."
} finally {
    if (Test-Path -LiteralPath $staging) { Remove-Item -LiteralPath $staging -Recurse -Force }
    if (Test-Path -LiteralPath $partial) { Remove-Item -LiteralPath $partial -Force }
}

[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$OutputZip,
    [string]$ClientConfigPath
)
$ErrorActionPreference = 'Stop'
if (-not [IO.Path]::IsPathRooted($OutputZip) -or [IO.Path]::GetExtension($OutputZip) -ne '.zip') { throw 'Choose an absolute .zip output path.' }
$target = [IO.Path]::GetFullPath($OutputZip)
if (Test-Path -LiteralPath $target) { throw 'Output already exists; choose a new ZIP.' }
foreach ($denied in @($env:APPDATA,$env:LOCALAPPDATA)) {
    if ($denied -and $target.StartsWith(([IO.Path]::GetFullPath($denied).TrimEnd('\') + '\'), [StringComparison]::OrdinalIgnoreCase)) { throw 'Output must be outside AppData.' }
}
if ($ClientConfigPath) {
    $sourceInfo = Get-Item -LiteralPath $ClientConfigPath
    if ($sourceInfo.PSIsContainer -or $sourceInfo.Length -gt 16384) { throw 'Invalid copied client configuration file.' }
    $raw = Get-Content -LiteralPath $ClientConfigPath -Raw
} else { $raw = Get-Clipboard -Raw }
if (-not $raw -or $raw.Length -gt 16384) { throw 'Copy client configuration from Architect Local.' }
$inputConfig = $raw | ConvertFrom-Json
function ExactProperties($object,[string[]]$expected) {
    if ($null -eq $object) { return $false }
    $actual = @($object.PSObject.Properties.Name | Sort-Object)
    return (($actual -join '|') -ceq (($expected | Sort-Object) -join '|'))
}
if (-not (ExactProperties $inputConfig @('mcpServers')) -or -not (ExactProperties $inputConfig.mcpServers @('architect'))) { throw 'Use the exact Architect Local client configuration.' }
$server = $inputConfig.mcpServers.architect
if (-not (ExactProperties $server @('command','args')) -or $server.command -isnot [string] -or $server.args -isnot [array] -or $server.args.Count -ne 2 -or $server.args[0] -cne '--config' -or $server.args[1] -isnot [string]) { throw 'Unexpected client configuration fields.' }
$bridge = $server.command
$config = $server.args[1]
if (-not [IO.Path]::IsPathRooted($bridge) -or -not [IO.Path]::IsPathRooted($config) -or [IO.Path]::GetFileName($bridge) -ine 'architect-mcp.exe' -or [IO.Path]::GetFileName($config) -ine 'mcp-local.json') { throw 'Select the actual Architect Local bridge and configuration paths.' }
if (-not (Test-Path -LiteralPath $bridge -PathType Leaf) -or -not (Test-Path -LiteralPath ([IO.Path]::GetDirectoryName($config)) -PathType Container)) { throw 'The bridge or configured MCP directory is missing. Open Architect first.' }
$source = Join-Path $PSScriptRoot 'plugin'
$manifest = Get-Content -LiteralPath (Join-Path $source 'plugin.json') -Raw | ConvertFrom-Json
if ($manifest.name -ne 'architect-local' -or -not $manifest.extensions.'com.openai'.requires_local_executor -or $manifest.extensions.'com.openai'.apps) { throw 'Unexpected Local plugin identity.' }
# Only paths, not the contents of the private grant file. Never execute the bridge.
$mcp = @{
    '$schema' = 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json'
    mcpServers = @{ architect = @{ type = 'stdio'; command = $bridge; args = @('--config',$config) } }
}
$parent = [IO.Path]::GetDirectoryName($target)
[IO.Directory]::CreateDirectory($parent) | Out-Null
$staging = Join-Path $parent ('.architect-local-' + [Guid]::NewGuid().ToString('N'))
$partial = $staging + '.zip'
try {
    [IO.Directory]::CreateDirectory($staging) | Out-Null
    Copy-Item -LiteralPath (Join-Path $source 'skills') -Destination $staging -Recurse
    $encoding = New-Object Text.UTF8Encoding($false)
    [IO.File]::WriteAllText((Join-Path $staging 'plugin.json'), ($manifest | ConvertTo-Json -Depth 20), $encoding)
    [IO.File]::WriteAllText((Join-Path $staging 'mcp.json'), ($mcp | ConvertTo-Json -Depth 10), $encoding)
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::CreateFromDirectory($staging, $partial)
    $archive = [IO.Compression.ZipFile]::OpenRead($partial)
    try {
        $names = @($archive.Entries | ForEach-Object { $_.FullName.Replace('\','/') })
        if ($names -notcontains 'plugin.json' -or $names -notcontains 'mcp.json' -or @($names | Where-Object { $_ -match '^skills/[^/]+/SKILL\.md$' }).Count -ne 8) { throw 'Generated ZIP is missing required plugin files.' }
        if (@($names | Where-Object { $_ -notmatch '^(plugin\.json|mcp\.json|skills/)' }).Count -gt 0) { throw 'Unexpected archive entry.' }
    } finally { $archive.Dispose() }
    [IO.File]::Move($partial,$target)
    Write-Output "Created $target. Install in a supported local client; real MCP access is not verified by packaging."
} finally {
    if (Test-Path -LiteralPath $staging) { Remove-Item -LiteralPath $staging -Recurse -Force }
    if (Test-Path -LiteralPath $partial) { Remove-Item -LiteralPath $partial -Force }
}

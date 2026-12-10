[CmdletBinding(DefaultParameterSetName='Zip')]
param(
    [Parameter(Mandatory=$true, ParameterSetName='Zip')][string]$OutputZip,
    [Parameter(Mandatory=$true, ParameterSetName='Codex')][string]$OutputMarketplace,
    [string]$ClientConfigPath
)
$ErrorActionPreference = 'Stop'
$marketplace = $PSCmdlet.ParameterSetName -eq 'Codex'
$outputPath = if ($marketplace) { $OutputMarketplace } else { $OutputZip }
if (-not [IO.Path]::IsPathRooted($outputPath)) { throw 'Choose an absolute output path.' }
if (-not $marketplace -and [IO.Path]::GetExtension($outputPath) -ne '.zip') { throw 'Choose a .zip output path.' }
$target = [IO.Path]::GetFullPath($outputPath)
if (Test-Path -LiteralPath $target) { throw 'Output already exists; choose a new path.' }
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
if (-not (ExactProperties $inputConfig @('mcpServers'))) { throw 'Use the exact Architect Local client configuration.' }
$servers = @($inputConfig.mcpServers.PSObject.Properties)
if ($servers.Count -ne 1) { throw 'Use one Architect Local connection.' }
$serverName = $servers[0].Name
$server = $servers[0].Value
if (-not (ExactProperties $server @('command','args')) -or $server.command -isnot [string] -or $server.args -isnot [array] -or $server.args.Count -ne 2 -or $server.args[0] -cne '--config' -or $server.args[1] -isnot [string]) { throw 'Unexpected client configuration fields.' }
$bridge = $server.command
$config = $server.args[1]
if (-not [IO.Path]::IsPathRooted($bridge) -or -not [IO.Path]::IsPathRooted($config) -or [IO.Path]::GetFileName($bridge) -ine 'architect-mcp.exe') { throw 'Select the actual Architect Local bridge and configuration paths.' }
$configName = [IO.Path]::GetFileName($config)
$workerId = $null
if ($configName -ieq 'mcp-local.json' -and $serverName -ceq 'architect') {
    # Preserve the general Local package identity.
} elseif ($configName -match '^mcp-chat-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})[.]json$') {
    $workerId = $Matches[1].ToLowerInvariant()
    $workerLabel = $workerId.Substring(0, 8)
    if ($serverName -cne ('architect-worker-' + $workerLabel)) { throw 'Worker configuration does not match the grant filename.' }
} else { throw 'Use the exact Local or Local worker configuration copied from Architect.' }
if (-not (Test-Path -LiteralPath $bridge -PathType Leaf) -or -not (Test-Path -LiteralPath ([IO.Path]::GetDirectoryName($config)) -PathType Container)) { throw 'The bridge or configured MCP directory is missing. Open Architect first.' }
$source = Join-Path $PSScriptRoot 'plugin'
$manifest = Get-Content -LiteralPath (Join-Path $source 'plugin.json') -Raw | ConvertFrom-Json
if ($manifest.name -ne 'architect-local' -or -not $manifest.extensions.'com.openai'.requires_local_executor -or $manifest.extensions.'com.openai'.apps) { throw 'Unexpected Local plugin identity.' }
if ($workerId) {
    $manifest.name = 'architect-local-worker-' + $workerId
    $manifest.extensions.'com.openai'.interface.displayName = 'Architect Local Worker ' + $workerLabel
    $manifest.extensions.'com.openai'.interface.shortDescription = 'Scoped chat assignment'
}
# Only paths, not the contents of the private grant file. Never execute the bridge.
$mcp = @{
    '$schema' = 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json'
    mcpServers = @{}
}
$mcp.mcpServers[$serverName] = @{ type = 'stdio'; command = $bridge; args = @('--config',$config) }
$parent = [IO.Path]::GetDirectoryName($target)
[IO.Directory]::CreateDirectory($parent) | Out-Null
$staging = Join-Path $parent ('.architect-local-' + [Guid]::NewGuid().ToString('N'))
$partial = $staging + '.zip'
try {
    $plugin = if ($marketplace) { Join-Path (Join-Path $staging 'plugins') $manifest.name } else { $staging }
    [IO.Directory]::CreateDirectory($plugin) | Out-Null
    Copy-Item -LiteralPath (Join-Path $source 'skills') -Destination $plugin -Recurse
    $encoding = New-Object Text.UTF8Encoding($false)
    [IO.File]::WriteAllText((Join-Path $plugin 'plugin.json'), ($manifest | ConvertTo-Json -Depth 20), $encoding)
    [IO.File]::WriteAllText((Join-Path $plugin 'mcp.json'), ($mcp | ConvertTo-Json -Depth 10), $encoding)
    if ($marketplace) {
        $catalogPath = Join-Path (Join-Path $staging '.agents') 'plugins'
        [IO.Directory]::CreateDirectory($catalogPath) | Out-Null
        $marketName = $manifest.name
        $catalog = @{
            name = $marketName
            plugins = @(@{
                name = $manifest.name
                source = @{ source = 'local'; path = './plugins/' + $manifest.name }
                policy = @{ installation = 'AVAILABLE'; authentication = 'ON_INSTALL' }
                category = 'Productivity'
            })
        }
        [IO.File]::WriteAllText((Join-Path $catalogPath 'marketplace.json'), ($catalog | ConvertTo-Json -Depth 10), $encoding)
        [IO.Directory]::Move($staging,$target)
        Write-Output "Created $target. Add that directory as a local Codex marketplace."
        Write-Output ('Install with: codex plugin add ' + $manifest.name + '@' + $marketName)
        return
    }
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

# Cloudiator 2.0 Sandbox repeat (Avi approved 2026-12-03): bring the linked staging project from M42 to M47 (what
# production runs as 2.0.1), deploy the eight 2.0 Edge functions from a verified LF export, and run the staging-only
# Winter pass and checkout SQL. Run one mode at a time from the Design worktree, in the order of payments.md
# "2.0 Sandbox repeat (staging, M47)":
#   powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\staging\update-2-0.ps1 -Mode <mode> [-Commit 7f52bb81] [-StartDate yyyy-MM-dd]
# Local only: check, stage, webhook-url. Hosted reads: secrets, dryrun, history, settings, pass-state.
# Hosted writes, each on Avi's go: set-webhook-secret, push, deploy, publish-pass, open-checkout, close-checkout.
# Every command is pinned to the staging ref. Nothing prints a key, password, token, secret value or digest. The staging
# database password comes from the DPAPI vault for the database steps only and leaves this process right after.
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidateSet('check', 'stage', 'secrets', 'set-webhook-secret', 'webhook-url', 'dryrun', 'push', 'history', 'deploy',
        'settings', 'publish-pass', 'pass-state', 'open-checkout', 'close-checkout')]
    [string] $Mode,
    [ValidatePattern('^[0-9a-f]{7,40}$')]
    [string] $Commit = '7f52bb81',
    [string] $StartDate
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$OutputEncoding = New-Object System.Text.UTF8Encoding $false

$Design = 'C:\Avi\Studies\Projects\Cloudiator\design'
$Workdir = 'C:\Avi\Studies\Projects\Cloudiator\staging-workdir'
$ProjectRef = 'zfjmhzhpzmfomedkxbhl'
$ProductionCommit = '7f52bb81'
$Cli = Join-Path $Design 'node_modules\@supabase\cli-windows-x64\bin\supabase.exe'
$Checks = Join-Path $Design 'scripts\staging\update-checks.mjs'
$SecretsPath = Join-Path $Workdir '.env.staging.local'
$Evidence = 'C:\Avi\Studies\Projects\Cloudiator\logs\p20-sandbox-repeat-20261203'
$Tar = Join-Path $env:SystemRoot 'System32\tar.exe'
$Functions = @('game-command', 'game-worker', 'game-info', 'season-pass', 'crossovers', 'payment-checkout',
    'payment-webhook', 'payment-reconcile')
$OldLast = '20261125101457_payments.sql'
$NewMigrations = @('20261125191248_friends_parties.sql', '20261129105119_content_2_0.sql', '20261129131256_security_2.sql',
    '20261202135417_quality_title.sql', '20261202165635_pve30_in_flight.sql')
$ApprovedSecretNames = @('PAYPAL_ENV', 'PAYPAL_CLIENT_ID', 'PAYPAL_CLIENT_SECRET', 'PAYPAL_MERCHANT_ID', 'PAYPAL_WEBHOOK_ID',
    'PAYMENT_WEBHOOK_SECRET', 'PAYMENT_RETURN_ORIGIN', 'PAYMENT_RECONCILE_SECRET', 'GAME_ALLOWED_ORIGINS')
$Utf8 = New-Object System.Text.UTF8Encoding $false

if ($PSScriptRoot -ine (Join-Path $Design 'scripts\staging')) { throw 'Run the Design copy of update-2-0.ps1.' }
# Higher-precedence CLI and libpq settings must not route a command to another endpoint.
foreach ($variable in Get-ChildItem Env:) {
    if ($variable.Name -match '^(PG[A-Z_]+|SUPABASE_(?:PROJECT_ID|PROJECT_REF|PROJECT_HOST|API_URL|DB_URL|DB_PASSWORD|POSTGRES_URL|WORKDIR|ENV|DEBUG))$') {
        throw "Remove the CLI environment override $($variable.Name) from this shell first."
    }
}
# The CLI's own stored login on this PC answers Management API calls (as in the 2.0 production release).
Remove-Item Env:SUPABASE_ACCESS_TOKEN -ErrorAction SilentlyContinue
$env:SUPABASE_TELEMETRY_DISABLED = '1'
for ($directory = Get-Item -LiteralPath $Workdir -Force; $null -ne $directory; $directory = $directory.Parent) {
    if (($directory.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        (Test-Path -LiteralPath (Join-Path $directory.FullName '.git'))) {
        throw 'The staging workdir must be outside every Git worktree and have no redirected ancestors.'
    }
}
$null = New-Item -ItemType Directory -Path $Evidence -Force

function Assert-OrdinaryItem([string] $Path, [bool] $IsDirectory = $false) {
    $item = Get-Item -LiteralPath $Path -Force
    if ($item.PSIsContainer -ne $IsDirectory -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'A staging file or directory is redirected or has the wrong type.'
    }
}

function Assert-StagingLink {
    foreach ($path in @('supabase', 'supabase\.temp')) { Assert-OrdinaryItem (Join-Path $Workdir $path) $true }
    $refPath = Join-Path $Workdir 'supabase\.temp\project-ref'
    Assert-OrdinaryItem $refPath
    if ([IO.File]::ReadAllText($refPath).Trim() -cne $ProjectRef) { throw 'The staging workdir is not linked to the staging ref. Stopped.' }
    $cachePath = Join-Path $Workdir 'supabase\.temp\linked-project.json'
    Assert-OrdinaryItem $cachePath
    try { $project = ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($cachePath)) } catch { throw 'The staging link cache is invalid.' }
    if ($project.ref -cne $ProjectRef -or $project.name -ieq 'cloudiator') { throw 'The staging link cache does not identify staging. Stopped.' }
    $poolerPath = Join-Path $Workdir 'supabase\.temp\pooler-url'
    if (Get-Item -LiteralPath $poolerPath -Force -ErrorAction SilentlyContinue) {
        Assert-OrdinaryItem $poolerPath
        $pooler = [IO.File]::ReadAllText($poolerPath).Trim().Replace('[YOUR-PASSWORD]', '')
        if ($pooler -cnotmatch "^postgres(?:ql)?://[a-z0-9_]+\.$ProjectRef(?::[^@/?#]*)?@[a-z0-9.-]+\.pooler\.supabase\.com:(?:5432|6543)/postgres$") {
            throw 'The cached database pooler does not identify the staging project. Stopped.'
        }
    }
}

# Native calls run with 'Continue' (the CLI writes notices to stderr); stderr is dropped because it can quote input.
function Invoke-Native([string] $Exe, [string[]] $Arguments, [string] $InputText) {
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        if ($PSBoundParameters.ContainsKey('InputText')) { $output = $InputText | & $Exe @Arguments 2>$null }
        else { $output = & $Exe @Arguments 2>$null }
        $code = $LASTEXITCODE
    } finally { $ErrorActionPreference = $previous }
    return [pscustomobject]@{ Code = $code; Text = (@($output | ForEach-Object { "$_" }) -join "`n") }
}

function Test-StagingDbPasswordSaved {
    . (Join-Path $env:USERPROFILE '.cloudiator\vault.ps1')
    return (Read-Vault).ContainsKey('CLOUDIATOR_STAGING_DB_PASSWORD')
}

function Invoke-StagingCli([string[]] $Arguments, [string] $Step, [switch] $DatabasePassword) {
    Assert-StagingLink
    try {
        if ($DatabasePassword) {
            . (Join-Path $env:USERPROFILE '.cloudiator\vault.ps1')
            $env:SUPABASE_DB_PASSWORD = Get-VaultSecret 'CLOUDIATOR_STAGING_DB_PASSWORD'
        }
        $result = Invoke-Native $Cli ($Arguments + @('--project-ref', $ProjectRef, '--workdir', $Workdir, '--profile', 'supabase', '--agent', 'no'))
    } finally {
        Remove-Item Env:SUPABASE_DB_PASSWORD -ErrorAction SilentlyContinue
    }
    if ($result.Code -ne 0) { throw "$Step failed (CLI exit $($result.Code)). Stopped; nothing after this step ran." }
    return $result.Text
}

function Invoke-StagingQuery([string] $Sql, [string] $Step) {
    # A file keeps the statement away from PowerShell 5.1 argument quoting. Management API query: no database password.
    $file = Join-Path $Evidence ('query-' + [Guid]::NewGuid().ToString('n') + '.sql')
    [IO.File]::WriteAllText($file, $Sql, $Utf8)
    try { return Invoke-StagingCli @('db', 'query', '--linked', '--file', $file, '--output-format', 'json') $Step }
    finally { Remove-Item -LiteralPath $file -Force -ErrorAction SilentlyContinue }
}

function ConvertFrom-JsonRows([string] $Text) {
    try { $parsed = ConvertFrom-Json -InputObject $Text } catch { throw 'The CLI did not return JSON rows. Stopped.' }
    return , @($parsed | Where-Object { $null -ne $_ })
}

function Assert-Check([string] $Text, [string[]] $Arguments) {
    $result = Invoke-Native 'node' (@($Checks) + $Arguments) $Text
    foreach ($line in $result.Text -split "`n") { if ($line) { Write-Host $line } }
    if ($result.Code -ne 0) { throw 'Stopped at the check above.' }
}

function Save-Evidence([string] $Name, [string] $Text) {
    [IO.File]::WriteAllText((Join-Path $Evidence $Name), $Text, $Utf8)
}

function Resolve-Commit {
    $result = Invoke-Native 'git' @('-C', $Design, 'rev-parse', '--verify', "$Commit^{commit}")
    if ($result.Code -ne 0 -or $result.Text -cnotmatch '^[0-9a-f]{40}$') { throw "Commit $Commit is not in the Design repository." }
    return $result.Text
}

# Every file the update uses, from the commit's tree: ordinary blobs only, M01-M47 exactly, the eight functions present.
function Get-CommitInventory([string] $Sha) {
    $result = Invoke-Native 'git' @('-C', $Design, 'ls-tree', '-r', '--full-tree', $Sha, '--', 'supabase/config.toml', 'supabase/migrations', 'supabase/functions')
    if ($result.Code -ne 0) { throw 'Cannot read the commit inventory.' }
    $inventory = @{}
    foreach ($line in $result.Text -split "`n") {
        if ($line -cnotmatch '^100644 blob ([0-9a-f]{40})\t(supabase/[A-Za-z0-9_./-]+)$') { throw 'Unexpected entry in the commit inventory. Stopped.' }
        $inventory[$Matches[2]] = $Matches[1]
    }
    $migrations = [string[]]@($inventory.Keys | Where-Object { $_.StartsWith('supabase/migrations/') } | ForEach-Object { $_.Substring(20) })
    [Array]::Sort($migrations, [StringComparer]::Ordinal)
    if ($migrations.Count -ne 47 -or ($migrations | Where-Object { $_ -cnotmatch '^\d{14}_[a-z0-9_]+\.sql$' }) -or
        $migrations[0] -cne '20261012050952_identity.sql' -or $migrations[41] -cne $OldLast -or
        (($migrations[42..46]) -join ',') -cne ($NewMigrations -join ',') -or -not $inventory.ContainsKey('supabase/config.toml')) {
        throw 'The commit must hold config.toml and exactly M01-M47 ending with the five 2.0 migrations. Stopped.'
    }
    foreach ($slug in $Functions) {
        if (-not $inventory.ContainsKey("supabase/functions/$slug/index.ts")) { throw "The commit lacks the $slug function. Stopped." }
    }
    foreach ($path in $inventory.Keys) {
        if ($path.StartsWith('supabase/functions/') -and $path -cnotmatch '^supabase/functions/(?:[A-Za-z0-9_-]+/)*[A-Za-z0-9_.-]+\.(?:ts|json|lock)$') {
            throw 'Unexpected file type in the commit''s functions tree. Stopped.'
        }
    }
    return [pscustomobject]@{ Files = $inventory; Migrations = $migrations }
}

# Raw-byte blob hashes (no line-ending filters) and a carriage-return check for each file.
function Assert-FilesMatch([string] $Root, [string[]] $Relative, $Inventory, [string] $What) {
    $paths = [string[]]@($Relative | ForEach-Object { Join-Path $Root ($_.Replace('/', '\')) })
    foreach ($path in $paths) { Assert-OrdinaryItem $path }
    # Paths go as arguments in chunks: PowerShell 5.1 prefixes a BOM to text piped into a native command.
    $hashes = @()
    for ($start = 0; $start -lt $paths.Count; $start += 40) {
        $chunk = $paths[$start..([Math]::Min($start + 39, $paths.Count - 1))]
        $result = Invoke-Native 'git' (@('-C', $Design, 'hash-object', '--no-filters', '--') + $chunk)
        if ($result.Code -ne 0) { throw "Cannot hash $What. Stopped." }
        $hashes += @($result.Text -split "`n" | Where-Object { $_ })
    }
    if ($hashes.Count -ne $paths.Count) { throw "Cannot hash $What. Stopped." }
    for ($index = 0; $index -lt $paths.Count; $index++) {
        if ($hashes[$index] -cne $Inventory.Files[$Relative[$index]]) { throw "$What differs from the commit at $($Relative[$index]). Stopped." }
        if ([Array]::IndexOf([IO.File]::ReadAllBytes($paths[$index]), [byte]13) -ge 0) { throw "$What has a CRLF file: $($Relative[$index]). Stopped." }
    }
}

function Get-TreeFiles([string] $Root) {
    # Child paths come back in long form, so take the root's long form from its parent listing (8.3 names differ in length).
    $leaf = Split-Path -Leaf $Root
    $rootItem = @(Get-ChildItem -LiteralPath (Split-Path -Parent $Root) -Force | Where-Object { $_.Name -ceq $leaf })
    if ($rootItem.Count -ne 1) { throw 'Cannot resolve a staged tree.' }
    $prefix = $rootItem[0].FullName + '\'
    foreach ($item in Get-ChildItem -LiteralPath $Root -Recurse -Force) {
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'A staged tree contains a redirected file or directory.' }
        if (-not $item.FullName.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) { throw 'A staged tree path is outside its root.' }
        if (-not $item.PSIsContainer) { $item.FullName.Substring($prefix.Length).Replace('\', '/') }
    }
}

function Get-ExportPath([string] $Sha) { return Join-Path $Workdir ('edge-' + $Sha.Substring(0, 8)) }

function Assert-Export([string] $Export, $Inventory) {
    $expected = [string[]]@($Inventory.Files.Keys | Where-Object { $_ -ceq 'supabase/config.toml' -or $_.StartsWith('supabase/functions/') })
    $found = [string[]]@(Get-TreeFiles $Export)
    if ($found.Count -ne $expected.Count -or @($found | Where-Object { $expected -cnotcontains $_ }).Count -ne 0) {
        throw 'The Edge export holds other files than the commit''s config.toml and functions. Stopped.'
    }
    Assert-FilesMatch $Export $expected $Inventory 'The Edge export'
    return $expected.Count
}

function Assert-StagedMigrations($Inventory) {
    $directory = Join-Path $Workdir 'supabase\migrations'
    Assert-OrdinaryItem $directory $true
    $names = [string[]]@(Get-ChildItem -LiteralPath $directory -Force | ForEach-Object { $_.Name })
    [Array]::Sort($names, [StringComparer]::Ordinal)
    if (($names -join ',') -cne ($Inventory.Migrations -join ',')) { throw 'The staging workdir does not hold exactly M01-M47. Run -Mode stage. Stopped.' }
    Assert-FilesMatch $Workdir ([string[]]@($names | ForEach-Object { "supabase/migrations/$_" }) + 'supabase/config.toml') $Inventory 'The staged migrations'
}

function Get-StagingSecretLines {
    Assert-OrdinaryItem $SecretsPath
    $entries = [ordered]@{}
    foreach ($line in [IO.File]::ReadAllLines($SecretsPath)) {
        if ($line -eq '') { continue }
        if ($line -cnotmatch '^([A-Z][A-Z0-9_]*)=(.*)$' -or $ApprovedSecretNames -cnotcontains $Matches[1] -or $entries.Contains($Matches[1])) {
            throw 'The staging dotenv file has a line outside the approved setting names. Stopped.'
        }
        $entries[$Matches[1]] = $Matches[2]
    }
    return $entries
}

function Invoke-DryRunGate($Inventory) {
    Assert-StagedMigrations $Inventory
    $json = Invoke-StagingCli @('db', 'push', '--linked', '--dry-run', '--skip-vault', '--output-format', 'json') 'Migration dry run' -DatabasePassword
    Save-Evidence 'staging-dryrun.json' $json
    Assert-Check $json @('push-summary', 'dry-run')
}

function Invoke-HistoryCheck($Inventory) {
    $json = Invoke-StagingCli @('migration', 'list', '--linked', '--output-format', 'json') 'Linked migration history' -DatabasePassword
    Save-Evidence 'staging-history.json' $json
    Assert-Check $json @('history', (($Inventory.Migrations | ForEach-Object { $_.Substring(0, 14) }) -join ','))
}

function Read-PaymentSettings {
    $rows = ConvertFrom-JsonRows (Invoke-StagingQuery 'select environment, checkout_enabled from public.payment_settings where singleton' 'Reading payment_settings')
    if ($rows.Count -ne 1) { throw 'Staging has no payment_settings singleton. Stopped.' }
    return $rows[0]
}

Assert-StagingLink

switch ($Mode) {
    'check' {
        $sha = Resolve-Commit
        Write-Host "Staging link: $ProjectRef (the link cache does not name production)."
        $version = Invoke-Native $Cli @('--version')
        Write-Host "Supabase CLI: $($version.Text.Trim())"
        $same = (Invoke-Native 'git' @('-C', $Design, 'diff', '--quiet', $ProductionCommit, $sha, '--', 'supabase/functions', 'supabase/migrations', 'supabase/config.toml')).Code -eq 0
        Write-Host "Commit $($sha.Substring(0, 8)): backend $(if ($same) { 'identical to' } else { 'DIFFERENT from' }) production 2.0.1 ($ProductionCommit)."
        $saved = Test-StagingDbPasswordSaved
        Write-Host "Vault CLOUDIATOR_STAGING_DB_PASSWORD: $(if ($saved) { 'saved' } else { 'NOT SAVED (needed by dryrun, push and history)' })"
        $names = @((Get-StagingSecretLines).Keys)
        $missing = @($ApprovedSecretNames | Where-Object { $names -cnotcontains $_ })
        Write-Host "Local .env.staging.local: $($names.Count) of 9 approved names$(if ($missing) { '; missing ' + ($missing -join ', ') })."
        $docker = Invoke-Native 'docker' @('info', '--format', '{{.ServerVersion}}')
        Write-Host "Docker Engine (Edge bundling): $(if ($docker.Code -eq 0) { $docker.Text.Trim() } else { 'NOT REACHABLE (needed by deploy)' })"
        $staged = @(Get-ChildItem -LiteralPath (Join-Path $Workdir 'supabase\migrations') -Force).Count
        Write-Host "Staging workdir migrations: $staged (stage makes it 47)."
        if (-not $saved) { exit 1 }
    }
    'stage' {
        $sha = Resolve-Commit
        $inventory = Get-CommitInventory $sha
        $temporary = Join-Path $Workdir ('.stage-' + [Guid]::NewGuid().ToString('n'))
        $null = New-Item -ItemType Directory -Path (Join-Path $temporary 'tree')
        try {
            # Git writes the archive itself (no PowerShell re-encoding); .gitattributes keeps every text file LF.
            $archive = Invoke-Native 'git' @('-c', 'core.autocrlf=false', '-C', $Design, 'archive', '--format=tar', "--output=$temporary\source.tar",
                $sha, 'supabase/config.toml', 'supabase/migrations', 'supabase/functions')
            if ($archive.Code -ne 0) { throw 'git archive failed. Stopped.' }
            $extract = Invoke-Native $Tar @('-xf', "$temporary\source.tar", '-C', "$temporary\tree")
            if ($extract.Code -ne 0) { throw 'Extracting the archive failed. Stopped.' }
            $tree = Join-Path $temporary 'tree'
            $all = [string[]]@(Get-TreeFiles $tree)
            if ($all.Count -ne $inventory.Files.Count -or @($all | Where-Object { -not $inventory.Files.ContainsKey($_) }).Count -ne 0) {
                throw 'The archive differs from the commit inventory. Stopped.'
            }
            Assert-FilesMatch $tree $all $inventory 'The archive'

            # Migrations: keep each staged file that equals the commit's blob, add the missing ones, then verify all 47.
            $directory = Join-Path $Workdir 'supabase\migrations'
            Assert-OrdinaryItem $directory $true
            $present = [string[]]@(Get-ChildItem -LiteralPath $directory -Force | ForEach-Object { $_.Name })
            $unknown = @($present | Where-Object { $inventory.Migrations -cnotcontains $_ })
            if ($unknown.Count) { throw 'The staging workdir holds a migration that is not in the commit. Inspect it. Stopped.' }
            if ($present.Count) {
                Assert-FilesMatch $Workdir ([string[]]@($present | ForEach-Object { "supabase/migrations/$_" })) $inventory 'An already staged migration'
            }
            $added = @($inventory.Migrations | Where-Object { $present -cnotcontains $_ })
            foreach ($name in $added) { Copy-Item -LiteralPath (Join-Path $tree "supabase\migrations\$name") -Destination (Join-Path $directory $name) }
            Copy-Item -LiteralPath (Join-Path $tree 'supabase\config.toml') -Destination (Join-Path $Workdir 'supabase\config.toml') -Force
            Assert-StagedMigrations $inventory
            Write-Host "Staged M01-M47 and config.toml from $($sha.Substring(0, 8)) (added: $(if ($added) { $added -join ', ' } else { 'none' }))."

            $export = Get-ExportPath $sha
            if (Get-Item -LiteralPath $export -Force -ErrorAction SilentlyContinue) {
                Write-Host "Reusing the Edge export $export ($(Assert-Export $export $inventory) files verified)."
            } else {
                $null = New-Item -ItemType Directory -Path (Join-Path $export 'supabase')
                Copy-Item -LiteralPath (Join-Path $tree 'supabase\config.toml') -Destination (Join-Path $export 'supabase\config.toml')
                Copy-Item -LiteralPath (Join-Path $tree 'supabase\functions') -Destination (Join-Path $export 'supabase\functions') -Recurse
                Write-Host "Exported the Edge functions to $export ($(Assert-Export $export $inventory) files, LF, blob hashes verified)."
            }
            Save-Evidence 'staging-stage.txt' ("commit $sha`n" + (($inventory.Migrations | ForEach-Object { "$($inventory.Files["supabase/migrations/$_"]) $_" }) -join "`n") + "`n")
        } finally {
            Remove-Item -LiteralPath $temporary -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
    'secrets' {
        # Names only. The listing's digests go straight to the check on stdin and are never printed or saved.
        $listing = Invoke-StagingCli @('secrets', 'list', '-o', 'json') 'Listing staging secret names'
        Assert-Check $listing @('secrets')
    }
    'set-webhook-secret' {
        $entries = Get-StagingSecretLines
        if (-not $entries.Contains('PAYMENT_WEBHOOK_SECRET')) {
            $bytes = New-Object byte[] 32
            $random = [Security.Cryptography.RandomNumberGenerator]::Create()
            try { $random.GetBytes($bytes) } finally { $random.Dispose() }
            $content = [IO.File]::ReadAllBytes($SecretsPath)
            $prefix = if ($content.Length -gt 0 -and $content[-1] -ne 10) { "`n" } else { '' }
            [IO.File]::AppendAllText($SecretsPath, $prefix + 'PAYMENT_WEBHOOK_SECRET=' + (($bytes | ForEach-Object { $_.ToString('x2') }) -join '') + "`n", $Utf8)
            [Array]::Clear($bytes, 0, $bytes.Length)
            Write-Host 'Added a new PAYMENT_WEBHOOK_SECRET to .env.staging.local (value not shown).'
            $entries = Get-StagingSecretLines
        }
        if ($entries['PAYMENT_WEBHOOK_SECRET'] -cnotmatch '^[a-f0-9]{64}$') { throw 'PAYMENT_WEBHOOK_SECRET in .env.staging.local is not 64 lowercase hex characters. Stopped.' }
        $temporary = Join-Path $env:USERPROFILE ('.cloudiator\tmp-' + [Guid]::NewGuid().ToString('n'))
        $null = New-Item -ItemType Directory -Path $temporary
        try {
            $file = Join-Path $temporary 'edge.env'
            [IO.File]::WriteAllText($file, 'PAYMENT_WEBHOOK_SECRET=' + $entries['PAYMENT_WEBHOOK_SECRET'] + "`n", $Utf8)
            $answer = ConvertFrom-Json -InputObject (Invoke-StagingCli @('secrets', 'set', '--env-file', $file, '--output-format', 'json') 'Setting PAYMENT_WEBHOOK_SECRET on staging')
            if ($answer.project_ref -cne $ProjectRef -or $answer.count -ne 1) { throw 'The CLI did not confirm one secret on the staging ref. Stopped.' }
            Write-Host "Set PAYMENT_WEBHOOK_SECRET on $ProjectRef (1 name; value not shown)."
        } finally {
            Remove-Item -LiteralPath $temporary -Recurse -Force -ErrorAction SilentlyContinue
            Remove-Variable entries -ErrorAction SilentlyContinue
        }
    }
    'webhook-url' {
        $entries = Get-StagingSecretLines
        $key = $entries['PAYMENT_WEBHOOK_SECRET']
        if ($key -cnotmatch '^[a-f0-9]{64}$') { throw 'Run -Mode set-webhook-secret first. Stopped.' }
        Set-Clipboard -Value "https://$ProjectRef.supabase.co/functions/v1/payment-webhook?callback=$key"
        Remove-Variable key, entries
        Write-Host 'Copied the staging webhook address to the clipboard (not shown). Paste it as the URL of the existing staging'
        Write-Host 'webhook in the PayPal Sandbox app (keep its ID and its eight events), save, then clear the clipboard.'
    }
    'dryrun' {
        Invoke-DryRunGate (Get-CommitInventory (Resolve-Commit))
    }
    'push' {
        $inventory = Get-CommitInventory (Resolve-Commit)
        Invoke-DryRunGate $inventory
        $json = Invoke-StagingCli @('db', 'push', '--linked', '--skip-vault', '--yes', '--output-format', 'json') 'Migration push' -DatabasePassword
        Save-Evidence 'staging-push.json' $json
        Assert-Check $json @('push-summary', 'push')
        Invoke-HistoryCheck $inventory
    }
    'history' {
        Invoke-HistoryCheck (Get-CommitInventory (Resolve-Commit))
    }
    'deploy' {
        $sha = Resolve-Commit
        $inventory = Get-CommitInventory $sha
        $export = Get-ExportPath $sha
        if (-not (Get-Item -LiteralPath $export -Force -ErrorAction SilentlyContinue)) { throw 'Run -Mode stage first. Stopped.' }
        $count = Assert-Export $export $inventory
        Write-Host "Edge export verified: $count files at $($sha.Substring(0, 8))."
        if ((Invoke-Native 'docker' @('info', '--format', '{{.ServerVersion}}')).Code -ne 0) { throw 'Start Docker Desktop first (the CLI bundles with Docker). Stopped.' }
        $since = [DateTimeOffset]::UtcNow.AddMinutes(-2).ToUnixTimeMilliseconds()
        $previous = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        try {
            $lines = @(& $Cli functions deploy @Functions --project-ref $ProjectRef --workdir $export --profile supabase --agent no 2>&1 | ForEach-Object { "$_" })
            $code = $LASTEXITCODE
        } finally { $ErrorActionPreference = $previous }
        # Keep the bundling lines and errors; drop URLs and CLI update notices.
        $kept = @($lines | Where-Object { $_ -notmatch '://|new version|recommend updating' -and $_ -match '(Bundling|Deploying) Function|Deployed|rror|ailed' })
        Save-Evidence 'staging-deploy.txt' (($kept -join "`n") + "`nexit $code`n")
        foreach ($line in $kept) { Write-Host $line }
        if ($code -ne 0) { throw "Edge deploy failed (CLI exit $code). Stopped." }
        $listing = Invoke-Native $Cli @('functions', 'list', '--project-ref', $ProjectRef, '--profile', 'supabase', '--agent', 'no', '-o', 'json')
        if ($listing.Code -ne 0) { throw 'Listing the staging functions failed. Stopped.' }
        Save-Evidence 'staging-functions.json' $listing.Text
        Assert-Check $listing.Text @('functions', "$since")
    }
    'settings' {
        $settings = Read-PaymentSettings
        Write-Host "payment_settings: environment $($settings.environment), checkout_enabled $($settings.checkout_enabled)."
    }
    'publish-pass' {
        if (-not $StartDate) { throw 'Pass -StartDate yyyy-MM-dd (UTC).' }
        Assert-Check '' @('pass-window', $StartDate)
        $settings = Read-PaymentSettings
        if ($settings.environment -cne 'sandbox' -or $settings.checkout_enabled -ne $false) {
            throw 'Publish with staging in sandbox and checkout closed (payments.md "Publishing the Winter pass"). Stopped.'
        }
        # payments.md "Publishing the Winter pass", with the validated date; boundaries come back as epoch seconds.
        $sql = "with launch as (select date '$StartDate'::timestamp at time zone 'UTC' as starts_at) " +
            "update private.season_passes pass set starts_at=launch.starts_at, sales_end_at=launch.starts_at+interval '624 hours', " +
            "ends_at=launch.starts_at+interval '672 hours', claims_end_at=launch.starts_at+interval '840 hours', status='published' " +
            "from launch where pass.access_sku='season-pass-winter' and pass.status='draft' " +
            "returning pass.id, pass.access_sku, pass.status, extract(epoch from pass.starts_at)::bigint as starts_at_s, " +
            "extract(epoch from pass.sales_end_at)::bigint as sales_end_at_s, extract(epoch from pass.ends_at)::bigint as ends_at_s, " +
            "extract(epoch from pass.claims_end_at)::bigint as claims_end_at_s"
        $json = Invoke-StagingQuery $sql 'Publishing the staging Winter pass'
        Save-Evidence 'staging-publish-pass.json' $json
        Assert-Check $json @('publication', $StartDate)
    }
    'pass-state' {
        $rows = ConvertFrom-JsonRows (Invoke-StagingQuery ("select s->>'phase' as phase, s->'season'->>'sku' as sku, " +
            "s->'season'->>'startsAt' as starts_at, s->'season'->>'salesEndAt' as sales_end_at, s->>'checkoutOpen' as checkout_open " +
            'from (select public.season_pass_state(null) as s) state') 'Reading the Season pass')
        if ($rows.Count -ne 1) { throw 'The Season pass read returned no row. Stopped.' }
        $state = $rows[0]
        Write-Host "Season pass: phase $($state.phase), sku $($state.sku), starts $($state.starts_at), sales end $($state.sales_end_at), checkoutOpen $($state.checkout_open)."
    }
    'open-checkout' {
        $rows = ConvertFrom-JsonRows (Invoke-StagingQuery ("update public.payment_settings set checkout_enabled=true " +
            "where singleton and environment='sandbox' and not checkout_enabled returning environment, checkout_enabled") 'Opening staging checkout')
        if ($rows.Count -ne 1 -or $rows[0].environment -cne 'sandbox' -or $rows[0].checkout_enabled -ne $true) {
            throw 'Staging checkout did not open from closed sandbox. Read -Mode settings. Stopped.'
        }
        Write-Host 'Staging checkout open: environment sandbox, checkout_enabled True.'
    }
    'close-checkout' {
        $rows = ConvertFrom-JsonRows (Invoke-StagingQuery ("update public.payment_settings set checkout_enabled=false " +
            "where singleton and environment='sandbox' returning environment, checkout_enabled") 'Closing staging checkout')
        if ($rows.Count -ne 1 -or $rows[0].environment -cne 'sandbox' -or $rows[0].checkout_enabled -ne $false) {
            throw 'Staging checkout did not report closed sandbox. Read -Mode settings. Stopped.'
        }
        Write-Host 'Staging checkout closed: environment sandbox, checkout_enabled False.'
    }
}

[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$Design = 'C:\Avi\Studies\Projects\Cloudiator\design'
$Workdir = 'C:\Avi\Studies\Projects\Cloudiator\staging-workdir'
$ProjectRef = 'zfjmhzhpzmfomedkxbhl'
$Cli = Join-Path $Design 'node_modules\@supabase\cli-windows-x64\bin\supabase.exe'
$Functions = @('payment-checkout', 'payment-webhook', 'payment-reconcile', 'game-command')
$SecretsPath = Join-Path $Workdir '.env.staging.local'

if ($PSScriptRoot -ine (Join-Path $Design 'scripts\staging') -or (Get-Location).Path -ine $Workdir) {
    throw 'Run the Design copy of deploy.ps1 without arguments from the staging workdir.'
}
for ($directory = Get-Item -LiteralPath $Workdir -Force; $null -ne $directory; $directory = $directory.Parent) {
    if (($directory.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        (Test-Path -LiteralPath (Join-Path $directory.FullName '.git'))) {
        throw 'The staging path must be outside every Git worktree and have no redirected ancestors.'
    }
}

function Assert-OrdinaryItem([string]$Path, [bool]$IsDirectory = $false) {
    $item = Get-Item -LiteralPath $Path -Force
    if ($item.PSIsContainer -ne $IsDirectory -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'A staging file or directory is redirected or has the wrong type.'
    }
}

function Assert-StagedFileMatchesDesign([string]$RelativePath) {
    $staged = Join-Path $Workdir $RelativePath
    Assert-OrdinaryItem $staged
    if ((Get-FileHash -LiteralPath $staged).Hash -ne (Get-FileHash -LiteralPath (Join-Path $Design $RelativePath)).Hash) {
        throw "The staged file differs from Design: $RelativePath"
    }
}

function Get-StagedFunctionFiles([string]$Directory) {
    foreach ($item in Get-ChildItem -LiteralPath $Directory -Force) {
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw 'The staged functions tree contains a redirected file or directory.'
        }
        if ($item.PSIsContainer) {
            Get-StagedFunctionFiles $item.FullName
        } else {
            $item.FullName.Substring($Workdir.Length + 1).Replace('\', '/')
        }
    }
}

function Assert-StagingLink {
    foreach ($path in @('supabase', 'supabase\.temp')) {
        Assert-OrdinaryItem (Join-Path $Workdir $path) $true
    }
    $refPath = Join-Path $Workdir 'supabase\.temp\project-ref'
    Assert-OrdinaryItem $refPath
    if ([IO.File]::ReadAllText($refPath).Trim() -cne $ProjectRef) {
        throw 'The linked project ref must be the staging ref.'
    }

    $cachePath = Join-Path $Workdir 'supabase\.temp\linked-project.json'
    Assert-OrdinaryItem $cachePath
    try { $project = ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($cachePath)) }
    catch { throw 'The staging link cache is invalid.' }
    if ($project.ref -cne $ProjectRef -or $project.name -ieq 'cloudiator') {
        throw 'The staging link cache does not identify the staging project.'
    }

    $poolerPath = Join-Path $Workdir 'supabase\.temp\pooler-url'
    if (Get-Item -LiteralPath $poolerPath -Force -ErrorAction SilentlyContinue) {
        Assert-OrdinaryItem $poolerPath
        $pooler = [IO.File]::ReadAllText($poolerPath).Trim().Replace('[YOUR-PASSWORD]', '')
        if ($pooler -cnotmatch "^postgres(?:ql)?://[a-z0-9_]+\.$ProjectRef(?::[^@/?#]*)?@[a-z0-9.-]+\.pooler\.supabase\.com:(?:5432|6543)/postgres$") {
            throw 'The cached database pooler does not identify the staging project.'
        }
    }
}

function Assert-StagingSecrets {
    Assert-OrdinaryItem $SecretsPath
    $names = @('PAYPAL_ENV', 'PAYPAL_CLIENT_ID', 'PAYPAL_CLIENT_SECRET', 'PAYPAL_MERCHANT_ID',
        'PAYPAL_WEBHOOK_ID', 'PAYMENT_WEBHOOK_SECRET', 'PAYMENT_RETURN_ORIGIN', 'PAYMENT_RECONCILE_SECRET', 'GAME_ALLOWED_ORIGINS')
    $values = @{}
    foreach ($line in [IO.File]::ReadAllLines($SecretsPath)) {
        $entry = $line -split '=', 2
        if ($entry.Count -ne 2 -or $entry[0] -cnotin $names -or $values.ContainsKey($entry[0])) {
            throw 'The staging dotenv file must contain exactly the approved setting names.'
        }
        $values.Add($entry[0], $entry[1])
    }
    if ($values.Count -ne $names.Count -or $values.PAYPAL_ENV -cne 'sandbox' -or
        $values.PAYMENT_RETURN_ORIGIN -cne 'https://example.com' -or
        $values.GAME_ALLOWED_ORIGINS -cne 'https://example.com' -or
        $values.PAYMENT_WEBHOOK_SECRET -cnotmatch '^[a-f0-9]{64}$' -or
        $values.PAYMENT_RECONCILE_SECRET -cnotmatch '^[a-f0-9]{64}$') {
        throw 'The staging dotenv file is missing a required setting or contains an invalid value.'
    }
    foreach ($name in @('PAYPAL_CLIENT_ID', 'PAYPAL_CLIENT_SECRET', 'PAYPAL_MERCHANT_ID', 'PAYPAL_WEBHOOK_ID')) {
        if ($values[$name] -cnotmatch '^[A-Za-z0-9._+/=-]+$') {
            throw 'The staging dotenv file contains an invalid PayPal identifier or credential.'
        }
    }
}

function Invoke-StagingCli([string[]]$Command, [string]$Step) {
    Assert-StagingLink
    # The native CLI can write warnings to stderr even on success. Keep raw CLI
    # diagnostics private because database or secret-related failures may quote input.
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $output = & $Cli @Command --project-ref $ProjectRef --workdir $Workdir --profile supabase --agent no --output-format json 2>$null
        $exitCode = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $previous
    }
    if ($exitCode -ne 0) { throw "$Step failed (CLI exit $exitCode). Staging deployment stopped." }
    return $output -join "`n"
}

function Invoke-StagingJson([string[]]$Command, [string]$Step) {
    $output = Invoke-StagingCli $Command $Step
    try { return ConvertFrom-Json -InputObject $output }
    catch { throw "$Step did not return the expected JSON. Staging deployment stopped." }
}

function Assert-PushSummary($Summary, [bool]$IsDryRun) {
    $listed = @($Summary.migrations)
    if ($Summary.dryRun -isnot [bool] -or $Summary.dryRun -ne $IsDryRun -or
        $Summary.upToDate -isnot [bool] -or $Summary.upToDate -ne $false -or
        $Summary.seeds -isnot [array] -or $Summary.seeds.Count -ne 0 -or
        $Summary.roles -isnot [array] -or $Summary.roles.Count -ne 0 -or
        ($listed -join "`n") -cne ($migrations -join "`n")) {
        throw 'The database push summary must list exactly M01 through M42 and no seeds or roles.'
    }
}

# Higher precedence CLI environment settings and libpq settings must not route
# a connection to a different endpoint. A normal logged-in shell supplies no overrides.
foreach ($variable in Get-ChildItem Env:) {
    if ($variable.Name -match '^(PG[A-Z_]+|SUPABASE_(?:PROJECT_ID|PROJECT_REF|PROJECT_HOST|API_URL|DB_URL|DB_PASSWORD|POSTGRES_URL|WORKDIR|ENV|DEBUG))$') {
        throw "Remove the staging CLI environment override $($variable.Name) from this shell."
    }
}
$env:SUPABASE_TELEMETRY_DISABLED = '1'
Assert-StagingLink
foreach ($folder in @($Workdir, (Join-Path $Workdir 'supabase'))) {
    $otherEnv = @(Get-ChildItem -LiteralPath $folder -Force -Filter '.env*' |
        Where-Object { $_.FullName -ine $SecretsPath })
    if ($otherEnv.Count -ne 0) { throw 'The staging workdir contains unexpected dotenv files.' }
}
Assert-StagingSecrets
Assert-OrdinaryItem $Cli

if (Get-Item -LiteralPath (Join-Path $Workdir 'supabase\config.json') -Force -ErrorAction SilentlyContinue) {
    throw 'The staging workdir must use config.toml.'
}
Assert-StagedFileMatchesDesign 'supabase/config.toml'

$sourceMigrationDir = Join-Path $Design 'supabase\migrations'
$stageMigrationDir = Join-Path $Workdir 'supabase\migrations'
Assert-OrdinaryItem $stageMigrationDir $true
$migrations = @(Get-ChildItem -LiteralPath $stageMigrationDir -Force | Sort-Object Name | Select-Object -ExpandProperty Name)
$sourceNames = @(Get-ChildItem -LiteralPath $sourceMigrationDir -File -Filter '*.sql' | Sort-Object Name | Select-Object -ExpandProperty Name)
if ($migrations.Count -ne 42 -or $migrations[0] -cne '20261012050952_identity.sql' -or
    $migrations[-1] -cne '20261125101457_payments.sql' -or
    ($migrations -join "`n") -cne ($sourceNames -join "`n")) {
    throw 'The staging workdir must contain exactly Design migrations M01 through M42.'
}
foreach ($name in $migrations) {
    Assert-StagedFileMatchesDesign "supabase/migrations/$name"
}
$functionRoot = Join-Path $Workdir 'supabase\functions'
Assert-OrdinaryItem $functionRoot $true
$sourceFunctionFiles = @(& git -C $Design ls-files -- supabase/functions | Sort-Object)
if ($LASTEXITCODE -ne 0) { throw 'Cannot read the Design function inventory.' }
$stagedFunctionFiles = @(Get-StagedFunctionFiles $functionRoot | Sort-Object)
if (($stagedFunctionFiles -join "`n") -cne ($sourceFunctionFiles -join "`n")) {
    throw 'The staged functions tree must match Design.'
}
foreach ($file in $stagedFunctionFiles) {
    Assert-StagedFileMatchesDesign $file
}

$dbPush = @('db', 'push', '--linked', '--skip-vault')
$dryRun = Invoke-StagingJson ($dbPush + '--dry-run') 'Migration dry run'
Assert-PushSummary $dryRun $true
Write-Output 'Dry run verified M01 through M42 and no seeds or roles.'

$push = Invoke-StagingJson ($dbPush + '--yes') 'Migration push'
Assert-PushSummary $push $false
$history = @( (Invoke-StagingJson @('migration', 'list', '--linked') 'Migration history').migrations )
if ($history.Count -ne $migrations.Count) { throw 'Linked staging migration history has an unexpected row count.' }
for ($index = 0; $index -lt $migrations.Count; $index++) {
    $version = $migrations[$index].Substring(0, 14)
    if ($history[$index].remote -cne $version -or $history[$index].local -cne $version) {
        throw 'Linked staging migration history does not match M01 through M42.'
    }
}
Write-Output 'Linked staging migration history verified M01 through M42.'

Assert-StagingSecrets
$secrets = Invoke-StagingJson @('secrets', 'set', '--env-file', $SecretsPath) 'Setting staging secrets'
if ($secrets.project_ref -cne $ProjectRef -or $secrets.count -ne 9) {
    throw 'Secret upload did not confirm the staging ref and the nine approved settings.'
}
Write-Output 'Set the nine approved secrets on staging.'

# The staged config.toml supplies each function's verify_jwt setting.
foreach ($slug in $Functions) {
    $null = Invoke-StagingCli @('functions', 'deploy', $slug, '--use-docker') "Deploying $slug"
    Write-Output "Deployed $slug to staging."
}

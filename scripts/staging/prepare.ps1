[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$Design = 'C:\Avi\Studies\Projects\Cloudiator\design'
$Workdir = 'C:\Avi\Studies\Projects\Cloudiator\staging-workdir'
$ProjectRef = 'zfjmhzhpzmfomedkxbhl'
$Cli = Join-Path $Design 'node_modules\@supabase\cli-windows-x64\bin\supabase.exe'

if ($args.Count -ne 0 -or $PSScriptRoot -ine (Join-Path $Design 'scripts\staging')) {
    throw 'Run the Design copy of prepare.ps1 without arguments.'
}
foreach ($variable in Get-ChildItem Env:) {
    if ($variable.Name -match '^(PG[A-Z_]+|SUPABASE_(?:PROJECT_ID|PROJECT_REF|PROJECT_HOST|API_URL|DB_URL|DB_PASSWORD|POSTGRES_URL|WORKDIR|ENV|DEBUG))$') {
        throw "Remove the staging CLI environment override $($variable.Name) from the shell before preparing or linking."
    }
}
for ($directory = Get-Item -LiteralPath (Split-Path -Parent $Workdir); $null -ne $directory; $directory = $directory.Parent) {
    if (($directory.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        (Test-Path -LiteralPath (Join-Path $directory.FullName '.git'))) {
        throw 'The staging parent must be outside every Git worktree and have no redirected ancestors.'
    }
}
if (Get-Item -LiteralPath $Workdir -Force -ErrorAction SilentlyContinue) {
    throw 'The staging workdir already exists. Preserve it and inspect it before preparing a fresh copy.'
}
if (-not (Test-Path -LiteralPath $Cli -PathType Leaf)) {
    throw 'The installed Design Supabase CLI is missing.'
}

# Copy project source only. In particular, Git's inventory excludes the local
# function dependencies, dotenv files and all existing Supabase link state.
$files = @(& git -C $Design ls-files -- supabase/config.toml supabase/migrations supabase/functions)
if ($LASTEXITCODE -ne 0) { throw 'Cannot read the Design source inventory.' }
$migrations = @($files | Where-Object { $_ -match '^supabase/migrations/\d{14}_[a-z0-9_]+\.sql$' })
if ($migrations.Count -ne 42 -or $migrations[0] -cne 'supabase/migrations/20261012050952_identity.sql' -or
    $migrations[-1] -cne 'supabase/migrations/20261125101457_payments.sql' -or
    $files -cnotcontains 'supabase/config.toml') {
    throw 'Expected Design config.toml and exactly migrations M01 through M42.'
}
foreach ($slug in @('payment-checkout', 'payment-webhook', 'payment-reconcile', 'game-command')) {
    if ($files -cnotcontains "supabase/functions/$slug/index.ts") { throw 'A required Edge Function is missing.' }
}
foreach ($relative in $files) {
    if ($relative -cne 'supabase/config.toml' -and $relative -cnotin $migrations -and
        $relative -cnotmatch '^supabase/functions/(?:[A-Za-z0-9_-]+/)*[A-Za-z0-9_.-]+\.(?:ts|json|lock)$') {
        throw 'Unexpected file in the Design staging inventory.'
    }
    $file = Get-Item -LiteralPath (Join-Path $Design $relative) -Force
    if ($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'The staging source inventory must contain ordinary files.'
    }
    for ($directory = $file.Directory; $null -ne $directory; $directory = $directory.Parent) {
        if ($directory.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw 'The staging source must have ordinary directories.'
        }
    }
}

$null = New-Item -ItemType Directory -Path $Workdir
foreach ($relative in $files) {
    $destination = Join-Path $Workdir $relative
    $null = New-Item -ItemType Directory -Path (Split-Path -Parent $destination) -Force
    Copy-Item -LiteralPath (Join-Path $Design $relative) -Destination $destination
}

Write-Output "Prepared $Workdir with M01 through M42. Run this link command in Avi's interactive terminal."
Write-Output "& '$Cli' link --project-ref $ProjectRef --workdir '$Workdir' --profile supabase"

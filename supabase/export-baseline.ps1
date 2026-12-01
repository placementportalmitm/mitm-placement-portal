# Run from PowerShell. Copy the host and user from Supabase's Connect dialog.
[CmdletBinding()]
param(
    [string] $DatabaseHost = (Read-Host 'Session pooler host (host name only)'),
    [string] $DatabaseUser = (Read-Host 'Session pooler user (usually postgres.PROJECT_REF)'),
    [string[]] $AppSchema = @('public'),
    [string] $PostgresBin = 'C:\Program Files\PostgreSQL\18\bin'
)

$ErrorActionPreference = 'Stop'
if ($DatabaseHost -notmatch '^[a-zA-Z0-9.-]+$' -or $DatabaseUser -notmatch '^[a-zA-Z0-9_.-]+$') {
    throw 'Use only the host and user fields from Connect. Enter the password at the PostgreSQL prompt.'
}
foreach ($schema in $AppSchema) {
    if ($schema -cnotmatch '^[a-z_][a-z0-9_]*$') {
        throw "Expected a lowercase application schema name, received '$schema'."
    }
}

$dump = Join-Path $PostgresBin 'pg_dump.exe'
$psql = Join-Path $PostgresBin 'psql.exe'
foreach ($exe in @($dump, $psql)) {
    if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw "Missing PostgreSQL tool: $exe" }
}
$folder = Join-Path $PSScriptRoot ('local-exports/' + [guid]::NewGuid().ToString('N'))
$null = New-Item -Path $folder -ItemType Directory -Force
$connection = @('--host', $DatabaseHost, '--port', '5432', '--username', $DatabaseUser,
                '--dbname', 'dbname=postgres sslmode=require', '--password')
$schemaArgs = @($AppSchema | ForEach-Object { "--schema=$_" })

Write-Host 'Exporting schema definitions, ownership and grants. PostgreSQL will prompt for your password.'
& $dump @connection @schemaArgs --schema-only --strict-names --encoding=UTF8 --file (Join-Path $folder 'schema.sql')
if ($LASTEXITCODE -ne 0) { throw "Schema export failed. Disregard the incomplete capture in $folder" }

Write-Host 'Exporting permission metadata. Enter the same password at the second prompt.'
& $psql @connection -X --set ON_ERROR_STOP=1 --csv --pset footer=off --file (Join-Path $PSScriptRoot 'review-permissions.sql') --output (Join-Path $folder 'permissions.csv')
if ($LASTEXITCODE -ne 0) { throw "Permission export failed. Disregard the incomplete capture in $folder" }
Write-Host "Completed both exports in $folder"

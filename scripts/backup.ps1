param([string]$PgDumpPath = 'pg_dump')
$ErrorActionPreference = 'Stop'
$backupRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
Set-Location -LiteralPath $backupRoot
# Check prerequisites before reading credentials or creating an output file.
if ($PgDumpPath -eq 'pg_dump' -and !(Get-Command pg_dump -ErrorAction SilentlyContinue)) {
    $portableDump = Join-Path $backupRoot '.tools/pg17/pgsql/bin/pg_dump.exe'
    if (Test-Path -LiteralPath $portableDump) { $PgDumpPath = $portableDump }
}
$dumpTool = (Get-Command $PgDumpPath -ErrorAction Stop).Source
$nodeTool = (Get-Command node -ErrorAction Stop).Source
$connectionJson = & $nodeTool --input-type=module -e "import fs from 'node:fs';import {parseEnv} from 'node:util';const e=parseEnv(fs.readFileSync('.env.local','utf8'));const u=new URL(e.DATABASE_URL);if(!['postgres:','postgresql:'].includes(u.protocol))throw Error('Invalid database URL');process.stdout.write(JSON.stringify({host:u.hostname,port:u.port||'5432',user:decodeURIComponent(u.username),password:decodeURIComponent(u.password),database:decodeURIComponent(u.pathname.slice(1)),sslmode:u.searchParams.get('sslmode')||'require'}));" 2>$null
if ($LASTEXITCODE -ne 0) { throw 'Could not load private database configuration.' }
$connection = $connectionJson | ConvertFrom-Json
$backupDirectory = Join-Path $backupRoot 'backups'
$null = New-Item -ItemType Directory -Path $backupDirectory -Force
# Restrict the private dump directory to this Windows user and SYSTEM.
$backupUserSid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
& icacls.exe $backupDirectory /inheritance:r /grant:r "*$($backupUserSid):(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' *> $null
if ($LASTEXITCODE -ne 0) { throw 'Could not secure the backup directory.' }
$backupFile = Join-Path $backupDirectory ('needle-drop-' + [DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ') + '.dump')
$partialFile = $backupFile + '.partial'
$backupEnv = @{
    PGHOST = $connection.host; PGPORT = $connection.port; PGUSER = $connection.user
    PGPASSWORD = $connection.password; PGDATABASE = $connection.database
    PGSSLMODE = $connection.sslmode; PGCONNECT_TIMEOUT = '15'
}
$previousEnv = @{}
try {
    foreach ($key in $backupEnv.Keys) {
        $previousEnv[$key] = [Environment]::GetEnvironmentVariable($key, 'Process')
        [Environment]::SetEnvironmentVariable($key, [string]$backupEnv[$key], 'Process')
    }
    # Credentials stay out of process arguments and console output. Dumps contain
    # personal data and auth records: never commit them or upload them to Render.
    & $dumpTool --format=custom --no-owner --file=$partialFile 2>$null
    if ($LASTEXITCODE -ne 0) { throw 'Backup failed. Check connectivity, permissions, and pg_dump version; any partial dump must not be used.' }
    if ((Get-Item -LiteralPath $partialFile).Length -eq 0) { throw 'Backup produced an empty file.' }
    Move-Item -LiteralPath $partialFile -Destination $backupFile
    $dumpHash = (Get-FileHash -LiteralPath $backupFile -Algorithm SHA256).Hash.ToLowerInvariant()
    [System.IO.File]::WriteAllText($backupFile + '.sha256', $dumpHash, [System.Text.UTF8Encoding]::new($false))
    Write-Output "Backup saved privately to $backupFile"
    Write-Output 'Copy it to encrypted off-device storage. A successful dump does not verify restore compatibility.'
} finally {
    foreach ($key in $previousEnv.Keys) {
        [Environment]::SetEnvironmentVariable($key, $previousEnv[$key], 'Process')
    }
    $connection = $null
    $connectionJson = $null
}

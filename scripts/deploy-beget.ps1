$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$envFile = Join-Path $root '.env'
if (Test-Path $envFile) {
  Get-Content $envFile | ForEach-Object {
    if ($_ -match '^\s*#' -or $_ -notmatch '=') { return }
    $name, $value = $_.Split('=', 2)
    [Environment]::SetEnvironmentVariable($name.Trim(), $value.Trim(), 'Process')
  }
}

$hostName = $env:BEGET_SFTP_HOST
$user = $env:BEGET_SFTP_USER
$remote = $env:BEGET_SFTP_PATH
$port = if ($env:BEGET_SFTP_PORT) { $env:BEGET_SFTP_PORT } else { '22' }

if (-not $hostName -or -not $user -or -not $remote) {
  throw 'Set BEGET_SFTP_HOST, BEGET_SFTP_USER and BEGET_SFTP_PATH in .env'
}

$php = Join-Path $root 'php'
$target = "${user}@${hostName}:$remote"

ssh -p $port "${user}@${hostName}" "mkdir -p '$remote/src' '$remote/data' '$remote/games'"
scp -P $port `
  (Join-Path $php 'index.php') `
  (Join-Path $php '.htaccess') `
  (Join-Path $php 'router.php') `
  (Join-Path $php 'games.php') `
  "${target}/"
scp -P $port -r (Join-Path $php 'src/.') "${target}/src/"
scp -P $port (Join-Path $php 'data/.htaccess') (Join-Path $php 'data/.gitkeep') "${target}/data/"
scp -P $port (Join-Path $php 'games/.htaccess') (Join-Path $php 'games/README.md') "${target}/games/"
ssh -p $port "${user}@${hostName}" "chmod 755 '$remote/data' '$remote/games'"

Write-Output "Uploaded directory service to $remote"
Write-Output "Game builds were not uploaded. Use scripts/deploy-beget-games.ps1 or the Deploy Beget Games action."

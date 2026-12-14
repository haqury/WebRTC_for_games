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

ssh -p $port "${user}@${hostName}" "mkdir -p '$remote/src' '$remote/data'"
scp -P $port (Join-Path $php 'index.php') (Join-Path $php '.htaccess') (Join-Path $php 'router.php') "${target}/"
scp -P $port -r (Join-Path $php 'src/.') "${target}/src/"
scp -P $port (Join-Path $php 'data/.htaccess') (Join-Path $php 'data/.gitkeep') "${target}/data/"
ssh -p $port "${user}@${hostName}" "chmod 755 '$remote/data'"

Write-Output "Uploaded PHP service to $remote"

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$source = Join-Path $root 'examples/signal-puzzle'
$output = Join-Path $root 'dist'
New-Item -ItemType Directory -Force -Path $output | Out-Null
$archive = Join-Path $output 'signal-puzzle-1.0.0.zip'
Compress-Archive -Path (Join-Path $source '*') -DestinationPath $archive -Force
Write-Output "Created $archive"

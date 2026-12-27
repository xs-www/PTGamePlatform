# @static-doc
# 作用：把单机 HTML5、Cocos、M4 relay 与 M5 dedicated 示例打成 dist/*.zip（含各自声明的 client/server 等顶层目录）。
#
# ## 契约与约束
# - ZIP 条目一律 POSIX 斜杠路径，避免 Compress-Archive 的 Windows 反斜杠；不打包 creator 源工程。
# - 以错误即停方式重建四个固定文件名；server/ 仅存在时打包，Dockerfile 保持不变。
# @end-static-doc

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = Split-Path -Parent $PSScriptRoot
$output = Join-Path $root 'dist'
New-Item -ItemType Directory -Force -Path $output | Out-Null

function New-ExampleZip {
  param(
    [Parameter(Mandatory = $true)][string]$Name,
    [Parameter(Mandatory = $true)][string]$Version,
    [Parameter(Mandatory = $true)][string]$SourceName
  )
  $source = Join-Path $root "examples/$SourceName"
  $archive = Join-Path $output "$Name-$Version.zip"
  if (Test-Path $archive) { Remove-Item -LiteralPath $archive -Force }
  # Compress-Archive on Windows may store backslashes; the package contract requires POSIX paths.
  $stream = [IO.File]::Open($archive, [IO.FileMode]::CreateNew)
  $zip = [IO.Compression.ZipArchive]::new($stream, [IO.Compression.ZipArchiveMode]::Create)
  try {
    $prefix = $source.TrimEnd('\', '/') + [IO.Path]::DirectorySeparatorChar
    $items = @()
    foreach ($top in @('manifest.json', 'metadata', 'client', 'server')) {
      $item = Join-Path $source $top
      if (Test-Path $item) { $items += Get-Item -LiteralPath $item }
    }
    $files = $items | ForEach-Object {
      if ($_.PSIsContainer) { Get-ChildItem -LiteralPath $_.FullName -Recurse -File }
      else { $_ }
    }
    foreach ($file in $files) {
      $entry = $file.FullName.Substring($prefix.Length).Replace('\', '/')
      [IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
        $zip, $file.FullName, $entry, [IO.Compression.CompressionLevel]::Optimal
      ) | Out-Null
    }
  } finally {
    $zip.Dispose()
    $stream.Dispose()
  }
  Write-Output "Created $archive"
}

New-ExampleZip -Name 'signal-puzzle' -Version '1.0.0' -SourceName 'signal-puzzle'
New-ExampleZip -Name 'cocos-signal' -Version '1.0.0' -SourceName 'cocos-signal'
New-ExampleZip -Name 'signal-duel' -Version '1.0.0' -SourceName 'signal-duel'
New-ExampleZip -Name 'signal-station' -Version '1.0.0' -SourceName 'signal-station'

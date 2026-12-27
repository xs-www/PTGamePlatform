# @static-doc
# 作用：同步 SDK/adapter 源码到 Cocos 资产并调用 Cocos Creator 3.8.8 CLI 生成真实 Web Mobile 导出。
#
# ## 契约与约束
# - 需要 COCOS_CREATOR_EXE 或 -CreatorExe；从 packages/*/src 复制 vendor 副本，避免包内路径依赖。
# - CLI 以 build Task Finished 标志判成功，随后复制到 examples/cocos-signal/client 并修正标题/语言。
# - 仅清理本次新增的 CocosCreator 进程，不触碰用户已开的编辑器。
# @end-static-doc

param(
  [string]$CreatorExe = $env:COCOS_CREATOR_EXE
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$project = Join-Path $root 'examples/cocos-signal/creator'
$vendor = Join-Path $project 'assets/scripts/vendor'
$sdkSource = Join-Path $root 'packages/sdk/src/index.ts'
$adapterSource = Join-Path $root 'packages/cocos-adapter/src/index.ts'
$buildDir = Join-Path $project 'build/web-mobile'
$clientDir = Join-Path $root 'examples/cocos-signal/client'
$log = Join-Path $root '.data/cocos-build.out.log'
$err = Join-Path $root '.data/cocos-build.err.log'
New-Item -ItemType Directory -Force -Path $vendor, (Split-Path $log) | Out-Null

# Cocos resolves TypeScript modules from its asset database. Keep the example
# self-contained while deriving both vendor modules from the single source tree.
Copy-Item -LiteralPath $sdkSource -Destination (Join-Path $vendor 'gameplatform-sdk.ts') -Force
$adapter = [IO.File]::ReadAllText($adapterSource).Replace("from '@gameplatform/sdk'", "from './gameplatform-sdk'")
[IO.File]::WriteAllText((Join-Path $vendor 'gameplatform-cocos-adapter.ts'), $adapter, [Text.UTF8Encoding]::new($false))

if (-not $CreatorExe) { $CreatorExe = Join-Path $root '.data/cocos-creator/CocosCreator.exe' }
if (-not (Test-Path -LiteralPath $CreatorExe)) {
  throw 'Cocos Creator executable not found. Set COCOS_CREATOR_EXE or pass -CreatorExe (tested with 3.8.8).'
}
$CreatorExe = (Resolve-Path -LiteralPath $CreatorExe).Path
if (Test-Path -LiteralPath $buildDir) { Remove-Item -LiteralPath $buildDir -Recurse -Force }
Remove-Item -LiteralPath $log, $err -Force -ErrorAction SilentlyContinue

$hadElectronNode = Test-Path Env:ELECTRON_RUN_AS_NODE
$oldElectronNode = $env:ELECTRON_RUN_AS_NODE
if ($hadElectronNode) { Remove-Item Env:ELECTRON_RUN_AS_NODE }
$beforeIds = @(Get-Process CocosCreator -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
$built = $false
try {
  # CreateProcess does not expose CLI exit status for Electron builder shells:
  # 3.8.8 may leave renderer children running after a successful build. Poll
  # the explicit success marker, then clean up only processes we introduced.
  $process = Start-Process -FilePath $CreatorExe -PassThru -RedirectStandardOutput $log -RedirectStandardError $err -ArgumentList @(
    '--project', $project,
    '--build', 'platform=web-mobile;debug=false;buildPath=project://build;outputName=web-mobile'
  )
  $deadline = (Get-Date).AddMinutes(10)
  while ((Get-Date) -lt $deadline) {
    Start-Sleep -Milliseconds 700
    if (Test-Path -LiteralPath $log) {
      $logText = Get-Content -LiteralPath $log -Raw -ErrorAction SilentlyContinue
      if ($logText -match 'build Task \(web-mobile\) Finished') {
        $built = $true
        break
      }
    }
    if ($process.HasExited) {
      Start-Sleep -Milliseconds 500
      if (Test-Path -LiteralPath $log) {
        $logText = Get-Content -LiteralPath $log -Raw -ErrorAction SilentlyContinue
        if ($logText -match 'build Task \(web-mobile\) Finished') { $built = $true; break }
      }
      break
    }
  }
  if (-not $built) {
    if (Test-Path -LiteralPath $log) { Get-Content -LiteralPath $log -Tail 60 }
    if (Test-Path -LiteralPath $err) { Get-Content -LiteralPath $err -Tail 30 }
    throw 'Cocos Creator web-mobile build did not report success.'
  }
  for ($i = 0; $i -lt 30 -and -not (Test-Path -LiteralPath (Join-Path $buildDir 'index.html')); $i++) {
    Start-Sleep -Milliseconds 300
  }
  if (-not (Test-Path -LiteralPath (Join-Path $buildDir 'index.html'))) {
    throw 'Cocos Creator reported success but build/web-mobile/index.html is missing.'
  }
  if (Test-Path -LiteralPath $clientDir) { Remove-Item -LiteralPath $clientDir -Recurse -Force }
  Copy-Item -LiteralPath $buildDir -Destination $clientDir -Recurse
  $indexPath = Join-Path $clientDir 'index.html'
  $index = [IO.File]::ReadAllText($indexPath)
  $index = $index.Replace('<html>', '<html lang="zh-CN">')
  $index = [regex]::Replace($index, '<title>.*?</title>', '<title>信号灯谜题 · Cocos</title>')
  [IO.File]::WriteAllText($indexPath, $index, [Text.UTF8Encoding]::new($false))
  Write-Output 'Cocos Web Mobile export copied to examples/cocos-signal/client.'
} finally {
  if ($hadElectronNode) { $env:ELECTRON_RUN_AS_NODE = $oldElectronNode }
  Get-Process CocosCreator -ErrorAction SilentlyContinue |
    Where-Object { $beforeIds -notcontains $_.Id } |
    Stop-Process -Force -ErrorAction SilentlyContinue
}

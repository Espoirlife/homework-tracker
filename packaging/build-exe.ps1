#Requires -Version 5
# 注意：本文件必须以「UTF-8 带 BOM」保存，否则 Windows PowerShell 5.1 会按 GBK 解析导致中文乱码报错。
$ErrorActionPreference = 'Stop'

$root    = Split-Path -Parent $PSScriptRoot
$dist    = Join-Path $root 'dist'
$out     = Join-Path $root 'release'
$srcCs   = Join-Path $PSScriptRoot 'Launcher.cs'
$exePath = Join-Path $out '作业统计工具.exe'
$node    = Join-Path (Split-Path -Parent $root) '.toolchain\node-v22.14.0-win-x64'
$csc     = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'

if (-not (Test-Path $csc)) {
  $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
}
if (-not (Test-Path $csc)) {
  throw '找不到 .NET Framework 编译器 csc.exe，无法生成 exe。'
}

Write-Host '[1/4] 构建前端静态文件...' -ForegroundColor Cyan
Push-Location $root
try {
  if (Test-Path $node) { $env:PATH = "$node;$env:PATH" }
  $npm = if (Test-Path (Join-Path $node 'npm.cmd')) { Join-Path $node 'npm.cmd' } else { 'npm.cmd' }
  & $npm run build
  if ($LASTEXITCODE -ne 0) { throw '前端构建失败，请先修复上面的错误。' }
} finally {
  Pop-Location
}

Write-Host '[2/4] 收集静态资源...' -ForegroundColor Cyan
$files = Get-ChildItem -Path $dist -Recurse -File
if ($files.Count -eq 0) { throw "$dist 是空的，前端构建没有产出文件。" }

$resArgs = foreach ($f in $files) {
  $rel = $f.FullName.Substring($dist.Length).TrimStart('\', '/').Replace('\', '/')
  "/resource:$($f.FullName),site/$rel"
}
Write-Host "      共 $($files.Count) 个文件，合计 $([math]::Round(($files | Measure-Object Length -Sum).Sum / 1KB, 1)) KB"

Write-Host '[3/4] 编译启动器...' -ForegroundColor Cyan
if (-not (Test-Path $out)) { New-Item -ItemType Directory -Path $out | Out-Null }
if (Test-Path $exePath) { Remove-Item $exePath -Force }

$cscArgs = @(
  '/nologo'
  '/target:winexe'
  '/optimize+'
  '/platform:anycpu'
  '/warnaserror-'
  '/codepage:65001'
  '/reference:System.dll'
  '/reference:System.Drawing.dll'
  '/reference:System.Windows.Forms.dll'
  "/out:$exePath"
) + $resArgs + @($srcCs)

& $csc $cscArgs
if ($LASTEXITCODE -ne 0) { throw '启动器编译失败。' }

Write-Host '[4/4] 完成' -ForegroundColor Green
$size = [math]::Round((Get-Item $exePath).Length / 1MB, 2)
Write-Host ""
Write-Host "  成品：$exePath" -ForegroundColor Green
Write-Host "  体积：$size MB"
Write-Host ""
Write-Host '  双击即可运行，无需安装。可直接拷到其他 Windows 电脑或 U 盘使用。'

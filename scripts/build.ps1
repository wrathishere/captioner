# Build the installer on a Windows PC. Requires Node.js 22+ and Python 3.13 (build machine only).
#   powershell -ExecutionPolicy Bypass -File scripts\build.ps1            (with NVIDIA support, ~1.5 GB)
#   powershell -ExecutionPolicy Bypass -File scripts\build.ps1 -CpuOnly   (much smaller)
param([switch]$CpuOnly)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
function Check($what) { if ($LASTEXITCODE -ne 0) { throw "$what failed" } }
$v = python -c "import sys; print('%d.%d' % sys.version_info[:2])"
if ($v -ne '3.13') { throw "Python 3.13 is required to build (found $v)." }
npm ci; Check 'npm ci'
& "$PSScriptRoot\fetch-runtime.ps1" -CpuOnly:$CpuOnly
npm run dist; Check 'Installer build'
Write-Host "`nInstaller is in the release folder."

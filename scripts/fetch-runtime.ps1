# Builds vendor\python and vendor\ffmpeg, which are bundled into the installer.
# Needs Python 3.13 on the BUILD machine (for pip). End users need nothing.
param([switch]$CpuOnly)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = Split-Path $PSScriptRoot -Parent
$vendor = Join-Path $root 'vendor'
$work = Join-Path $vendor 'download'
$py = Join-Path $vendor 'python'
$ff = Join-Path $vendor 'ffmpeg'
function Check($what) { if ($LASTEXITCODE -ne 0) { throw "$what failed" } }

Remove-Item -Recurse -Force $py, $ff, $work -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force $py, $ff, $work | Out-Null

# 3.13.17 is the last 3.13 release python.org publishes Windows binaries for.
$version = '3.13.17'
Invoke-WebRequest "https://www.python.org/ftp/python/$version/python-$version-embed-amd64.zip" -OutFile "$work\python.zip"
Expand-Archive "$work\python.zip" $py
"python313.zip`n.`nLib\site-packages" | Set-Content -Encoding ascii "$py\python313._pth"
$site = "$py\Lib\site-packages"
python -m pip install --target $site --only-binary=:all: --platform win_amd64 --python-version 3.13 -r "$root\backend\requirements.txt"
Check 'Installing Python packages'

if (-not $CpuOnly) {
  # NVIDIA libraries for GPU transcription. main.js adds this folder to PATH.
  python -m pip download --no-deps --only-binary=:all: --platform win_amd64 --python-version 3.13 -r "$root\requirements-gpu.txt" -d "$work\gpu"
  Check 'Downloading NVIDIA libraries'
  New-Item -ItemType Directory -Force "$py\nvidia", "$work\gpu-files" | Out-Null
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  foreach ($wheel in Get-ChildItem "$work\gpu\*.whl") {
    [IO.Compression.ZipFile]::ExtractToDirectory($wheel.FullName, "$work\gpu-files\$($wheel.BaseName)")
  }
  Get-ChildItem "$work\gpu-files" -Recurse -Filter *.dll | Copy-Item -Destination "$py\nvidia"
  Get-ChildItem "$work\gpu-files" -Recurse -Include LICENSE*, License* -File | ForEach-Object {
    Copy-Item $_.FullName "$py\nvidia\$($_.Directory.Name)-$($_.Name)"
  }
}

# Microsoft C++ runtime, so a clean PC does not need the redistributable installed.
foreach ($dll in 'msvcp140.dll', 'msvcp140_1.dll', 'concrt140.dll', 'vcomp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll') {
  Copy-Item "$env:WINDIR\System32\$dll" $py -Force
}

# FFmpeg (GPL build with libass, x264, x265, NVENC).
$headers = @{ 'User-Agent' = 'caption-studio' }
if ($env:GITHUB_TOKEN) { $headers.Authorization = "Bearer $env:GITHUB_TOKEN" }
$release = Invoke-RestMethod 'https://api.github.com/repos/BtbN/FFmpeg-Builds/releases/tags/latest' -Headers $headers
$asset = $release.assets |
  Where-Object { $_.name -match '^ffmpeg-n(\d+\.\d+)-latest-win64-gpl-\d+\.\d+\.zip$' } |
  Sort-Object { [version]($_.name -replace '^ffmpeg-n(\d+\.\d+)-.*$', '$1') } | Select-Object -Last 1
if (-not $asset) { throw 'No FFmpeg release build found' }
Write-Host "Using $($asset.name)"
Invoke-WebRequest $asset.browser_download_url -OutFile "$work\ffmpeg.zip"
Expand-Archive "$work\ffmpeg.zip" "$work\ffmpeg"
Get-ChildItem "$work\ffmpeg" -Recurse -Include ffmpeg.exe, ffprobe.exe | Copy-Item -Destination $ff
Get-ChildItem "$work\ffmpeg" -Recurse -Filter LICENSE.txt | Copy-Item -Destination $ff

Remove-Item -Recurse -Force $work
Write-Host 'Runtimes ready.'

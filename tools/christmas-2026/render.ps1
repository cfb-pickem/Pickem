param([string]$Proj = "C:\xmas\proj", [string]$Out = "C:\xmas\out\draft.mp4", [string]$Fps = "30", [string]$Extra = "")
$env:HYPERFRAMES_NO_TELEMETRY = "1"; $env:DO_NOT_TRACK = "1"; $env:HYPERFRAMES_NO_UPDATE_CHECK = "1"; $env:CI = "1"
$env:HYPERFRAMES_NO_AUTO_INSTALL = "1"; $env:HYPERFRAMES_NO_OPTIONAL_INSTALL = "1"; $env:PRODUCER_RESTRICT_PAGE_NETWORK = "true"
$env:HYPERFRAMES_BROWSER_PATH = "C:\Program Files\Google\Chrome\Application\chrome.exe"
$env:HYPERFRAMES_FFMPEG_PATH = "C:\xmas\bin\ffmpeg.exe"; $env:HYPERFRAMES_FFPROBE_PATH = "C:\xmas\bin\ffprobe.exe"
$env:HYPERFRAMES_CONFIG_DIR = "C:\xmas\state\config"; $env:HYPERFRAMES_CACHE_DIR = "C:\xmas\state\cache"; $env:HYPERFRAMES_RENDER_LOCK_DIR = "C:\xmas\state\lock"
$env:PATH = "C:\xmas\node-v25.9.0-win-x64;C:\xmas\bin;" + $env:PATH
New-Item -ItemType Directory -Force (Split-Path $Out) | Out-Null
$t = Get-Date
$a = @("C:\xmas\hf\node_modules\hyperframes\bin\hyperframes.mjs", "render", $Proj, "-o", $Out, "--fps", $Fps, "--workers", "6",
       "--protocol-timeout", "900000", "--refuse-outside-files", "--experimental-fast-capture=false", "--quiet")
if ($Extra) { $a += $Extra.Split(" ") }
& C:\xmas\node-v25.9.0-win-x64\node.exe @a 2>&1 | Select-Object -Last 25
"rc=$LASTEXITCODE secs=$([int]((Get-Date) - $t).TotalSeconds)"

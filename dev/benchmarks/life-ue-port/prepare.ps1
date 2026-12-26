param(
    [Parameter(Mandatory)] [string]$Manifest,
    [string]$EngineRoot = "D:\Program Files\Epic Games\UE_5.9"
)
$ErrorActionPreference = "Stop"
$root = (Resolve-Path "$PSScriptRoot/../../..").Path
$work = Join-Path $root ".tmp/life-ue-project"
$out = Join-Path $root ".tmp/life-ue-results"
New-Item -ItemType Directory -Force -Path $work,$out | Out-Null
Copy-Item "$PSScriptRoot/template/*" $work -Recurse -Force
$env:LIFE_PORT_MANIFEST=(Resolve-Path $Manifest).Path
$env:LIFE_PORT_OUTPUT=$out
$exe=Join-Path $EngineRoot "Engine/Binaries/Win64/UnrealEditor-Cmd.exe"
if (!(Test-Path $exe)) {throw "UnrealEditor-Cmd not installed at $exe"}
$script = Join-Path $PSScriptRoot "import_scene.py"
$project= Join-Path $work "LifePort.uproject"
$receipt = Join-Path $out "import-receipt.json"
if (Test-Path $receipt) {Remove-Item $receipt}
& $exe $project -run=pythonscript "-script=$script" -NullRHI -NoShaderCompile -Unattended -NoP4 -NoSplash -stdout -FullStdOutLogOutput "-abslog=$out/import.log"
if ($LASTEXITCODE -ne 0 -or !(Test-Path $receipt)) {throw "Native UE import preflight failed. See $out/import.log"}
node "$PSScriptRoot/verify_import.mjs" $env:LIFE_PORT_MANIFEST $receipt
if ($LASTEXITCODE -ne 0) {throw "Asset transform verification failed"}
Get-Content $receipt

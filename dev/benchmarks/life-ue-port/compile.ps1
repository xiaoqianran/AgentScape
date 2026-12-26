param([string]$EngineRoot = "D:\Program Files\Epic Games\UE_5.9")
$ErrorActionPreference="Stop"
$root=(Resolve-Path "$PSScriptRoot/../../..").Path
$work=Join-Path $root ".tmp/life-ue-project"
$out=Join-Path $root ".tmp/life-ue-results"
if (!(Test-Path "$work/Content/LifePort.umap") -or !(Test-Path "$out/import-receipt.json")){throw "Run prepare.ps1 first"}
Copy-Item "$PSScriptRoot/template/Source" "$work" -Recurse -Force
$project=Join-Path $work "LifePort.uproject"
$descriptor=Get-Content $project -Raw | ConvertFrom-Json -AsHashtable
$descriptor.Modules=@(@{Name="LifePort"; Type="Runtime"; LoadingPhase="Default"})
$descriptor | ConvertTo-Json -Depth 10 | Set-Content -Encoding utf8NoBOM $project
$config=Get-Content "$PSScriptRoot/template/Config/DefaultEngine.ini" -Raw
$config=$config.Replace("GameDefaultMap=/Game/LifePort","GameDefaultMap=/Game/LifePort`nGlobalDefaultGameMode=/Script/LifePort.LifePortGameMode").Replace("[/Script/Engine.Engine]","[/Script/Engine.Engine]`nLocalPlayerClassName=/Script/LifePort.LifePortPlayer")
$config | Set-Content -Encoding utf8NoBOM "$work/Config/DefaultEngine.ini"
$build=Join-Path $EngineRoot "Engine/Build/BatchFiles/Build.bat"
& $build LifePortEditor Win64 Development "-Project=$project" -WaitMutex -NoHotReload -MaxParallelActions=2 -NoUBA -NoXGE
if ($LASTEXITCODE -ne 0){throw "Unreal native benchmark module build failed ($LASTEXITCODE)"}
if (!(Test-Path "$work/Binaries/Win64/UnrealEditor-LifePort.dll")){throw "Benchmark module missing"}

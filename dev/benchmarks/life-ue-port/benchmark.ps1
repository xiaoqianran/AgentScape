param(
    [Parameter(Mandatory)] [string]$Manifest,
    [string]$EngineRoot = "D:\Program Files\Epic Games\UE_5.9",
    [switch]$CaptureOnly,
    [string]$RunName = ("run-"+(Get-Date -Format "yyyyMMdd-HHmmss"))
)
$ErrorActionPreference="Stop"
$root=(Resolve-Path "$PSScriptRoot/../../..").Path
$work=Join-Path $root ".tmp/life-ue-project"
$out=Join-Path $root ".tmp/life-ue-results"
$manifestPath=(Resolve-Path $Manifest).Path
$desc=Get-Content $manifestPath -Raw|ConvertFrom-Json
$receipt=Get-Content "$out/import-receipt.json" -Raw|ConvertFrom-Json
if ($receipt.sourceSha256 -ne $desc.scene.sha256){throw "Imported map hash mismatch"}
if (!(Test-Path "$work/Binaries/Win64/UnrealEditor-LifePort.dll")){throw "Compile first"}
$actual=(Get-FileHash -Algorithm SHA256 (Join-Path (Split-Path $manifestPath) $desc.scene.glb)).Hash.ToLower()
if ($actual -ne $desc.scene.sha256){throw "Original GLB hash mismatch"}
if ($RunName -notmatch "^[a-zA-Z0-9_-]+$"){throw "Invalid RunName"}
$out=Join-Path $out $RunName
if (Test-Path $out){throw "Run output already exists: $out"}
New-Item -ItemType Directory -Path $out | Out-Null
$exe=Join-Path $EngineRoot "Engine/Binaries/Win64/UnrealEditor-Cmd.exe"
$project=Join-Path $work "LifePort.uproject"
$args=@($project,"/Game/LifePort","-game","-d3d12","-windowed","-ResX=$($desc.render.width)","-ResY=$($desc.render.height)","-ForceRes","-NoVSync","-NoSound","-NoSplash","-Unattended","-NoP4","-stdout","-FullStdOutLogOutput","-LifeManifest=$manifestPath","-LifeOutput=$out","-abslog=$out/benchmark.log")
if($CaptureOnly){$args+="-LifeCaptureOnly"}
$monitor=$null
$game=$null
$cpuSamples=[System.Collections.Generic.List[object]]::new()
try {
    $nvidia=Get-Command nvidia-smi -ErrorAction SilentlyContinue
    if($nvidia){
        $monitor=Start-Process -FilePath $nvidia.Source -ArgumentList @("--query-gpu=timestamp,name,utilization.gpu,memory.used,power.draw","--format=csv,noheader,nounits","-lms","250") -RedirectStandardOutput "$out/gpu.csv" -RedirectStandardError "$out/gpu-error.txt" -NoNewWindow -PassThru
    }
    # Windows Start-Process needs quoting around every argument that may contain a space.
    $quoted=($args | ForEach-Object {'"'+($_ -replace '"','\"')+'"'}) -join ' '
    $game=Start-Process -FilePath $exe -ArgumentList $quoted -RedirectStandardOutput "$out/ue-stdout.txt" -RedirectStandardError "$out/ue-stderr.txt" -NoNewWindow -PassThru
    Write-Output "Owned UE PID: $($game.Id) / $out"
    $deadline=[DateTime]::UtcNow.AddMinutes(10)
    while(!$game.HasExited){
        if([DateTime]::UtcNow -gt $deadline){throw "UE runtime benchmark exceeded 10 minutes"}
        try {$game.Refresh();$cpuSamples.Add([pscustomobject]@{utc=[DateTime]::UtcNow.ToString("o");pid=$game.Id;cpuSeconds=$game.TotalProcessorTime.TotalSeconds;workingSetBytes=$game.WorkingSet64})}catch{}
        Start-Sleep -Milliseconds 500
    }
    $game.WaitForExit()
    if($game.ExitCode -ne 0){throw "UE runtime benchmark failed ($($game.ExitCode))"}
}
finally {
    if($game -and !$game.HasExited){Stop-Process -Id $game.Id; $game.WaitForExit()}
    if($monitor -and !$monitor.HasExited){Stop-Process -Id $monitor.Id; $monitor.WaitForExit()}
    $cpuSamples | Export-Csv -NoTypeInformation -Encoding utf8 "$out/cpu.csv"
}

Write-Output "Result directory: $out"
if (!(Test-Path "$out/ue-view.png")){throw "Comparison screenshot missing"}
if (!$CaptureOnly){Get-Content "$out/ue-result.json"}

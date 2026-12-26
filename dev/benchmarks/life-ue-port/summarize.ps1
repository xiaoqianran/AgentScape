param([Parameter(Mandatory)][string]$RunDir,[string]$ReferencePng)
$ErrorActionPreference="Stop"
$culture=[Globalization.CultureInfo]::InvariantCulture
$run=(Resolve-Path $RunDir).Path
$metrics=Get-Content "$run/ue-result.json" -Raw|ConvertFrom-Json
$match=Select-String -Path "$run/benchmark.log" -Pattern '^\[(?<stamp>\d{4}\.\d{2}\.\d{2}-\d{2}\.\d{2}\.\d{2}:\d{3})\].*LIFE_PORT_RESULT' | Select-Object -Last 1
if(!$match){throw "Measurement end not logged"}
$end=[datetime]::SpecifyKind([datetime]::ParseExact($match.Matches[0].Groups['stamp'].Value,"yyyy.MM.dd-HH.mm.ss:fff",$culture),[DateTimeKind]::Utc)
$start=$end.AddMilliseconds(-$metrics.wallTimeMs)
$g=@(Get-Content "$run/gpu.csv"|ForEach-Object {
    $fields=$_ -split ',\s*'
    if($fields.Count -ge 5){
        $local=[datetime]::ParseExact($fields[0],"yyyy/MM/dd HH:mm:ss.fff",$culture)
        $utc=[datetime]::SpecifyKind($local,[DateTimeKind]::Local).ToUniversalTime()
        if($utc -ge $start -and $utc -le $end){[pscustomobject]@{Util=[double]$fields[2];VramMiB=[double]$fields[3]}}
    }
})
$c=@(Import-Csv "$run/cpu.csv"|Where-Object { $t=[datetimeoffset]::Parse($_.utc).UtcDateTime; $t -ge $start -and $t -le $end })
$cores=if($c.Count -ge 2){([double]$c[-1].cpuSeconds-[double]$c[0].cpuSeconds)/(([datetimeoffset]::Parse($c[-1].utc)-[datetimeoffset]::Parse($c[0].utc)).TotalSeconds)}else{$null}
$report=[ordered]@{measurementUtcStart=$start.ToString("o");measurementUtcEnd=$end.ToString("o");gpuSamples=$g.Count;gpuUtilAveragePct=($g|Measure-Object Util -Average).Average;gpuUtilPeakPct=($g|Measure-Object Util -Maximum).Maximum;gpuWholeCardVramPeakMiB=($g|Measure-Object VramMiB -Maximum).Maximum;cpuSamples=$c.Count;processCpuEffectiveCores=$cores;processCpuPctOfLogicalProcessors=if($null -ne $cores){$cores/[Environment]::ProcessorCount*100}else{$null};processWorkingSetPeakMiB=($c|ForEach-Object{[double]$_.workingSetBytes/1MB}|Measure-Object -Maximum).Maximum}
Add-Type -AssemblyName System.Drawing
$bitmap=[System.Drawing.Bitmap]::new("$run/ue-view.png")
$reference=$null
try{
    if($ReferencePng){$reference=[System.Drawing.Bitmap]::new((Resolve-Path $ReferencePng).Path);if($reference.Width -ne $bitmap.Width -or $reference.Height -ne $bitmap.Height){throw "Reference resolution mismatch"}}
    $bg=$bitmap.GetPixel(0,0)
    $foreground=0;$comparisonForeground=0;$intersection=0;$union=0;$colorError=0;$count=0;$colors=[Collections.Generic.HashSet[string]]::new()
    for($y=0;$y -lt $bitmap.Height;$y+=4){for($x=0;$x -lt $bitmap.Width;$x+=4){
        $p=$bitmap.GetPixel($x,$y);$null=$colors.Add("$($p.R),$($p.G),$($p.B)")
        $isA=([Math]::Abs($p.R-232)+[Math]::Abs($p.G-238)+[Math]::Abs($p.B-230) -gt 6)
        if($isA){$foreground++};$count++
        if($reference){
            $q=$reference.GetPixel($x,$y)
            $isB=([Math]::Abs($q.R-232)+[Math]::Abs($q.G-238)+[Math]::Abs($q.B-230) -gt 6)
            if($isB){$comparisonForeground++};if($isA -or $isB){$union++}
            if($isA -and $isB){$intersection++;$colorError+=[Math]::Abs($p.R-$q.R)+[Math]::Abs($p.G-$q.G)+[Math]::Abs($p.B-$q.B)}
        }
    }}
    $report.resolution=@($bitmap.Width,$bitmap.Height)
    $report.backgroundRgb=@($bg.R,$bg.G,$bg.B)
    $report.pixelSamples=$count
    $report.foregroundSamples=$foreground
    $report.sampledColors=$colors.Count
    if($reference){$report.referenceForegroundSamples=$comparisonForeground;$report.foregroundIoU=if($union){$intersection/$union}else{0};$report.overlapMeanAbsoluteRgbError=if($intersection){$colorError/($intersection*3)}else{$null}}
}finally {$bitmap.Dispose();if($reference){$reference.Dispose()}}
$report|ConvertTo-Json -Depth 5|Tee-Object -FilePath "$run/measurement-summary.json"

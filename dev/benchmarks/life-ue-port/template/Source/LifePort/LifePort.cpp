#include "LifePort.h"
#include "Modules/ModuleManager.h"
#include "Camera/CameraActor.h"
#include "Camera/CameraComponent.h"
#include "Engine/GameViewportClient.h"
#include "Engine/World.h"
#include "GameFramework/PlayerController.h"
#include "HAL/PlatformTime.h"
#include "HAL/PlatformMisc.h"
#include "HAL/FileManager.h"
#include "Misc/CommandLine.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Misc/Parse.h"
#include "Serialization/JsonSerializer.h"
#include "SceneView.h"
#include "DynamicRHI.h"
#include "UnrealClient.h"
#if WITH_EDITOR
#include "AssetCompilingManager.h"
#include "ShaderCompiler.h"
#endif

IMPLEMENT_PRIMARY_GAME_MODULE(FDefaultGameModuleImpl, LifePort, "LifePort");
FLinearColor ULifePortPlayer::ClearColor = FLinearColor(FColor::FromHex(TEXT("e8eee6")));
float ULifePortPlayer::FarCm = 10000;
bool ULifePortPlayer::CalcSceneViewInitOptions(FSceneViewInitOptions& Options, FViewport* Viewport, FViewElementDrawer* Drawer, int32 StereoViewIndex)
{
    if (!Super::CalcSceneViewInitOptions(Options, Viewport, Drawer, StereoViewIndex)) return false;
    Options.BackgroundColor = ClearColor;
    Options.OverrideFarClippingPlaneDistance = FarCm;
    return true;
}

ALifePortGameMode::ALifePortGameMode()
{
    PrimaryActorTick.bCanEverTick=true;
    DefaultPawnClass=nullptr;
    HUDClass=nullptr;
}

static FVector FromGLTF(const TArray<TSharedPtr<FJsonValue>>& A)
{
    check(A.Num()==3);
    return FVector(A[0]->AsNumber()*100,A[2]->AsNumber()*100,A[1]->AsNumber()*100);
}

void ALifePortGameMode::StartPlay()
{
    Super::StartPlay();
    FString Manifest, Data;
    TSharedPtr<FJsonObject> Root;
    if (!FParse::Value(FCommandLine::Get(),TEXT("LifeManifest="),Manifest) || !FParse::Value(FCommandLine::Get(),TEXT("LifeOutput="),Output)
        || !FFileHelper::LoadFileToString(Data,*Manifest) || !FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Data),Root) || !Root.IsValid())
    {
        UE_LOG(LogTemp,Error,TEXT("LIFE_PORT_INVALID_MANIFEST"));
        bFinished=true; FPlatformMisc::RequestExitWithStatus(false,2); return;
    }
    check(Root->GetIntegerField(TEXT("version"))==1 && Root->GetStringField(TEXT("coordinateSystem"))==TEXT("gltf-rh-y-up-meters"));
    SourceSha=Root->GetObjectField(TEXT("scene"))->GetStringField(TEXT("sha256"));
    const auto Render=Root->GetObjectField(TEXT("render"));
    check(Render->GetStringField(TEXT("mode"))==TEXT("unlit")&&!Render->GetBoolField(TEXT("vsync"))&&Render->GetIntegerField(TEXT("targetFps"))==0);
    Width=Render->GetIntegerField(TEXT("width")); Height=Render->GetIntegerField(TEXT("height"));
    ULifePortPlayer::ClearColor=FLinearColor(FColor::FromHex(Render->GetStringField(TEXT("clearColor"))));
    const auto Cam=Root->GetObjectField(TEXT("camera"));
    const auto Bench=Root->GetObjectField(TEXT("benchmark"));
    Duration=Cam->GetNumberField(TEXT("durationSec"));
    Warmup=Bench->GetNumberField(TEXT("warmupSec")); Measure=Bench->GetNumberField(TEXT("measureSec"));
    ULifePortPlayer::FarCm=Cam->GetNumberField(TEXT("far"))*100;
    HorizontalFov=FMath::RadiansToDegrees(2*FMath::Atan(FMath::Tan(FMath::DegreesToRadians(Cam->GetNumberField(TEXT("fovY"))*0.5))*Width/double(Height)));
    for(const auto& Item:Cam->GetArrayField(TEXT("keyframes")))
    {
        const auto Key=Item->AsObject();
        Keys.Add({Key->GetNumberField(TEXT("t")),FromGLTF(Key->GetArrayField(TEXT("position"))),FromGLTF(Key->GetArrayField(TEXT("target")))});
    }
    check(Keys.Num()>=2&&Keys[0].Time==0&&Keys.Last().Time==Duration);
    if (APlayerController* PC=GetWorld()->GetFirstPlayerController())
    {
        Camera=GetWorld()->SpawnActor<ACameraActor>();
        auto* Comp=Camera->GetCameraComponent();
        Comp->SetFieldOfView(HorizontalFov);
        Comp->SetAspectRatio(float(Width)/Height);
        Comp->bConstrainAspectRatio=true;
        check(FMath::IsNearlyEqual(Cam->GetNumberField(TEXT("near")),0.05)); // engine NearClipPlane=5 cm
        PC->SetViewTarget(Camera);
        PC->bShowMouseCursor=false;
        Pose(0);
    }
    else { UE_LOG(LogTemp,Error,TEXT("LIFE_PORT_NO_PLAYER"));bFinished=true;FPlatformMisc::RequestExitWithStatus(false,3);return; }
    if(auto* View=GetWorld()->GetGameViewport())
    {
        View->EngineShowFlags.SetPostProcessing(false);
        View->EngineShowFlags.SetTonemapper(false);
        View->EngineShowFlags.SetAntiAliasing(false);
        View->EngineShowFlags.SetDynamicShadows(false);
    }
    // Shader/asset compilation is startup, not a measured render frame.
#if WITH_EDITOR
    FAssetCompilingManager::Get().FinishAllCompilation();
    if(GShaderCompilingManager&&GShaderCompilingManager->IsCompiling()) GShaderCompilingManager->FinishAllCompilation();
#endif
    bCaptureOnly=FParse::Param(FCommandLine::Get(),TEXT("LifeCaptureOnly"));
    IFileManager::Get().MakeDirectory(*Output,true);
    UE_LOG(LogTemp,Display,TEXT("LIFE_PORT_START sha=%s fovX=%.4f"),*SourceSha,HorizontalFov);
}

void ALifePortGameMode::Pose(double T)
{
    if (!Camera) return;
    T=FMath::Fmod(FMath::Max(0.0,T),Duration);
    int32 I=0;
    while(I<Keys.Num()-2 && T>Keys[I+1].Time)++I;
    const FKey& A=Keys[I]; const FKey& B=Keys[I+1];
    const double K=(T-A.Time)/(B.Time-A.Time);
    const FVector Position=FMath::Lerp(A.Position,B.Position,K);
    const FVector Target=FMath::Lerp(A.Target,B.Target,K);
    Camera->SetActorLocationAndRotation(Position,(Target-Position).Rotation());
}

void ALifePortGameMode::Tick(float DeltaSeconds)
{
    Super::Tick(DeltaSeconds);
    if (bFinished||!Camera) return;
    auto* View=GetWorld()->GetGameViewport();
    if(!View||!View->Viewport)return;
    const FIntPoint Size=View->Viewport->GetSizeXY();
    const double Now=FPlatformTime::Seconds();
    // Capture one common comparison view before warmup; it is never a measured frame.
    if (Start==0)
    {
        Pose(0);
        if(CaptureStart==0)CaptureStart=Now;
        if(!bCaptured&&Now-CaptureStart>=1)
        {
            FScreenshotRequest::RequestScreenshot(FPaths::Combine(Output,TEXT("ue-view.png")),false,false);
            bCaptured=true;
            return;
        }
        if(bCaptured&&!FScreenshotRequest::IsScreenshotRequested()&&FPaths::FileExists(FPaths::Combine(Output,TEXT("ue-view.png"))))
        {
            if(bCaptureOnly){bFinished=true;FPlatformMisc::RequestExit(false);return;}
            Start=Last=Now;
        }
        else if(Now-CaptureStart>30)
        {
            UE_LOG(LogTemp,Error,TEXT("LIFE_PORT_CAPTURE_MISSING"));
            bFinished=true;FPlatformMisc::RequestExitWithStatus(false,5);
        }
        return;
    }
    const double T=Now-Start;
    Pose(T<Warmup?T:T-Warmup);
    if(T>=Warmup&&Last>=Start+Warmup)FrameMs.Add((Now-Last)*1000);
    if(T>=Warmup+Measure)Finish(Size);
    Last=Now;
}

void ALifePortGameMode::Finish(const FIntPoint& Size)
{
    bFinished=true;
    FString CSV=TEXT("frame,wall_frame_ms\n");
    double Total=0; for(int32 I=0;I<FrameMs.Num();++I){CSV+=FString::Printf(TEXT("%d,%.6f\n"),I,FrameMs[I]);Total+=FrameMs[I];}
    TArray<double> Sorted=FrameMs;Sorted.Sort();
    const auto Percentile=[&](double P){return Sorted.Num()?Sorted[FMath::Clamp(FMath::CeilToInt(P*Sorted.Num())-1,0,Sorted.Num()-1)]:0.0;};
    const FString RHI=GDynamicRHI?GDynamicRHI->GetName():TEXT("unknown");
    const FString Report=FString::Printf(TEXT("{\"sourceSha256\":\"%s\",\"resolution\":[%d,%d],\"expectedResolution\":[%d,%d],\"rhi\":\"%s\",\"frameCount\":%d,\"warmupSec\":%.3f,\"measureSec\":%.3f,\"wallTimeMs\":%.3f,\"fps\":%.3f,\"p50Ms\":%.3f,\"p95Ms\":%.3f,\"p99Ms\":%.3f,\"timing\":\"game_tick_wall_interval_not_GPU_timestamp\"}\n"),*SourceSha,Size.X,Size.Y,Width,Height,*RHI,FrameMs.Num(),Warmup,Measure,Total,Total>0?FrameMs.Num()*1000.0/Total:0,Percentile(.5),Percentile(.95),Percentile(.99));
    FFileHelper::SaveStringToFile(CSV,*FPaths::Combine(Output,TEXT("ue-frames.csv")));
    FFileHelper::SaveStringToFile(Report,*FPaths::Combine(Output,TEXT("ue-result.json")));
    UE_LOG(LogTemp,Display,TEXT("LIFE_PORT_RESULT %s"),*Report);
    FPlatformMisc::RequestExitWithStatus(false,(Size.X==Width&&Size.Y==Height&&FrameMs.Num()>1)?0:4);
}

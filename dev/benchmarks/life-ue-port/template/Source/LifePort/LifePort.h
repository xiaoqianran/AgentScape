#pragma once
#include "CoreMinimal.h"
#include "Engine/LocalPlayer.h"
#include "GameFramework/GameModeBase.h"
#include "LifePort.generated.h"

class ACameraActor;
UCLASS()
class ULifePortPlayer final : public ULocalPlayer
{
    GENERATED_BODY()
public:
    virtual bool CalcSceneViewInitOptions(FSceneViewInitOptions& Options, FViewport* Viewport, FViewElementDrawer* Drawer=nullptr, int32 StereoViewIndex=INDEX_NONE) override;
    static FLinearColor ClearColor;
    static float FarCm;
};

UCLASS()
class ALifePortGameMode final : public AGameModeBase
{
    GENERATED_BODY()
public:
    ALifePortGameMode();
    virtual void StartPlay() override;
    virtual void Tick(float DeltaSeconds) override;
private:
    struct FKey { double Time; FVector Position; FVector Target; };
    TArray<FKey> Keys;
    TArray<double> FrameMs;
    UPROPERTY() TObjectPtr<ACameraActor> Camera;
    FString Output;
    FString SourceSha;
    double CaptureStart=0, Start=0, Last=0, Warmup=5, Measure=10, Duration=10;
    float HorizontalFov=90;
    int32 Width=1280,Height=720;
    bool bCaptureOnly=false,bFinished=false,bCaptured=false;
    void Pose(double Time);
    void Finish(const FIntPoint& Size);
};

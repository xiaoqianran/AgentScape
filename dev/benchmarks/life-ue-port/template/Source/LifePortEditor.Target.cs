using UnrealBuildTool;
public class LifePortEditorTarget : TargetRules
{
    public LifePortEditorTarget(TargetInfo Target) : base(Target)
    {
        Type = TargetType.Editor;
        DefaultBuildSettings = BuildSettingsVersion.Latest;
        IncludeOrderVersion = EngineIncludeOrderVersion.Latest;
        ExtraModuleNames.Add("LifePort");
    }
}

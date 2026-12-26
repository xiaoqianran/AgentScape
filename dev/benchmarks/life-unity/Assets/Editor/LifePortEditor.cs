using System;
using System.IO;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;

public static class LifePortEditor
{
    public static void Preflight()
    {
        try
        {
            var manifest=LifePort.Argument("-lifeManifest");
            if(manifest!=null){
                var scene=LifeGlb.Load(manifest);
                Debug.Log($"LIFE_PORT_PREFLIGHT meshes={scene.meshNodes} triangles={scene.triangles} materials={scene.materials} sha256={scene.sha256}");
            }else Debug.Log("LIFE_PORT_COMPILER_OK "+Application.unityVersion);
            EditorApplication.Exit(0);
        }catch(Exception ex){Debug.LogException(ex);EditorApplication.Exit(1);}
    }
    public static void Build()
    {
        try{
            PlayerSettings.colorSpace=ColorSpace.Linear;
            PlayerSettings.enableFrameTimingStats=true;
            PlayerSettings.SetGraphicsAPIs(BuildTarget.StandaloneWindows64,new[]{GraphicsDeviceType.Direct3D11});
            const string pipelinePath="Assets/GeneratedPipeline.asset";
            var pipeline=AssetDatabase.LoadAssetAtPath<LifePipelineAsset>(pipelinePath);
            if(pipeline==null){pipeline=ScriptableObject.CreateInstance<LifePipelineAsset>();AssetDatabase.CreateAsset(pipeline,pipelinePath);}
            GraphicsSettings.defaultRenderPipeline=pipeline;
            QualitySettings.renderPipeline=pipeline;
            var scene=EditorSceneManager.NewScene(NewSceneSetup.EmptyScene,NewSceneMode.Single);
            new GameObject("Life portable benchmark").AddComponent<LifePort>();
            const string scenePath="Assets/Generated.unity";
            EditorSceneManager.SaveScene(scene,scenePath);
            Directory.CreateDirectory("Build");
            var result=BuildPipeline.BuildPlayer(new[]{scenePath},"Build/LifePort.exe",BuildTarget.StandaloneWindows64,BuildOptions.None);
            Debug.Log("LIFE_PORT_BUILD "+result.summary.result);
            EditorApplication.Exit(result.summary.result==UnityEditor.Build.Reporting.BuildResult.Succeeded?0:1);
        }catch(Exception ex){Debug.LogException(ex);EditorApplication.Exit(1);}
    }
}

using System;
using System.IO;
using System.Linq;
using System.Collections;
using System.Collections.Generic;
using UnityEngine;
using Unity.Profiling;
using static LifeJson;
using Obj=System.Collections.Generic.Dictionary<string,object>;
using Arr=System.Collections.Generic.List<object>;

public sealed class LifePort:MonoBehaviour
{
    [Serializable] public sealed class Frame{
        public double frameMs,cpuFrameMs,cpuMainMs,cpuRenderMs,gpuMs;
        public long drawCalls=-1,triangles=-1;
    }
    [Serializable] public sealed class Report{
        public string engine,renderer,gpu,sha256,mode;
        public int width,height,meshNodes,sceneTriangles,materials;
        public double elapsedSec;
        public long workingSetBytes,unityAllocatedBytes;
        public Frame[] frames;
    }
    LifeGlb scene;Camera cam;Arr frames;float duration,warmup,measure;int width,height;
    double start,previous,measureStart;bool measuring,finished;string output;
    List<Frame> samples=new List<Frame>();FrameTiming[] timings=new FrameTiming[1];
    ProfilerRecorder drawCalls,triangles;
    public static string Argument(string key){
        var args=Environment.GetCommandLineArgs();int at=Array.IndexOf(args,key);return at>=0&&at+1<args.Length?args[at+1]:null;
    }
    void Start(){
        try{
            string manifest=Argument("-lifeManifest");output=Argument("-lifeOutput");
            if(manifest==null||output==null)throw new ArgumentException("-lifeManifest and -lifeOutput required");
            scene=LifeGlb.Load(manifest);var render=O(scene.manifest,"render");
            if(S(render,"mode")!="unlit"||Get(render,"vsync") is bool v&&v||I(render,"targetFps")!=0)throw new ArgumentException("Only unlit unlocked render contract");
            width=I(render,"width");height=I(render,"height");
            QualitySettings.vSyncCount=0;QualitySettings.antiAliasing=0;
            Application.targetFrameRate=-1;Application.runInBackground=true;
            Screen.SetResolution(width,height,FullScreenMode.Windowed);
            var c=O(scene.manifest,"camera");duration=F(c,"durationSec");frames=A(c,"keyframes");
            if(duration<=0||frames.Count<2)throw new ArgumentException("Camera path invalid");
            cam=new GameObject("Portable camera").AddComponent<Camera>();cam.fieldOfView=F(c,"fovY");
            cam.nearClipPlane=F(c,"near");cam.farClipPlane=F(c,"far");cam.clearFlags=CameraClearFlags.SolidColor;if(!ColorUtility.TryParseHtmlString(S(render,"clearColor","#e8eee6"),out var clear))throw new ArgumentException("Invalid background");cam.backgroundColor=clear;cam.allowHDR=false;cam.allowMSAA=false;
            var b=O(scene.manifest,"benchmark");warmup=F(b,"warmupSec");measure=F(b,"measureSec");
            if(warmup<0||measure<=0)throw new ArgumentException("Bad benchmark duration");
            try{drawCalls=ProfilerRecorder.StartNew(ProfilerCategory.Render,"Draw Calls Count",1);}catch(Exception){}
            try{triangles=ProfilerRecorder.StartNew(ProfilerCategory.Render,"Triangles Count",1);}catch(Exception){}
            SetCamera(0);
            start=previous=Time.realtimeSinceStartupAsDouble;
        }catch(Exception e){Debug.LogException(e);Application.Quit(1);enabled=false;}
    }
    void SetCamera(float time){
        int i=0;while(i+2<frames.Count&&F((Obj)frames[i+1],"t")<=time)i++;
        var a=(Obj)frames[i];var b=(Obj)frames[i+1];float span=F(b,"t")-F(a,"t");
        if(span<=0)throw new ArgumentException("Non-increasing keyframes");
        float u=Mathf.Clamp01((time-F(a,"t"))/span);
        var pos=Vector3.Lerp(LifeGlb.Point(A(a,"position")),LifeGlb.Point(A(b,"position")),u);
        var target=Vector3.Lerp(LifeGlb.Point(A(a,"target")),LifeGlb.Point(A(b,"target")),u);
        cam.transform.position=pos;
        cam.transform.rotation=Quaternion.LookRotation(target-pos,Vector3.up);
    }
    void Update(){
        if(finished)return;
        double now=Time.realtimeSinceStartupAsDouble;
        if(!measuring&&now-start>=warmup){
            if(Screen.width!=width||Screen.height!=height){Debug.LogError("Resolution mismatch");Application.Quit(2);enabled=false;return;}
            measuring=true;measureStart=previous=now;
        }
        float pathTime=(float)(measuring?now-measureStart:now-start)%duration;SetCamera(pathTime);
        FrameTimingManager.CaptureFrameTimings();
        if(measuring&&now>previous){
            var sample=new Frame{frameMs=(now-previous)*1000};
            if(FrameTimingManager.GetLatestTimings(1,timings)>0){
                sample.cpuFrameMs=timings[0].cpuFrameTime;sample.cpuMainMs=timings[0].cpuMainThreadFrameTime;sample.cpuRenderMs=timings[0].cpuRenderThreadFrameTime;sample.gpuMs=timings[0].gpuFrameTime;
            }
            if(drawCalls.Valid)sample.drawCalls=drawCalls.LastValue;
            if(triangles.Valid)sample.triangles=triangles.LastValue;
            samples.Add(sample);
        }
        previous=now;
        if(measuring&&now-measureStart>=measure){
            finished=true;
            StartCoroutine(Complete(now-measureStart));
        }
    }
    IEnumerator Complete(double elapsed){
        var report=new Report{engine="Unity "+Application.unityVersion,renderer=SystemInfo.graphicsDeviceType.ToString(),gpu=SystemInfo.graphicsDeviceName,
            sha256=scene.sha256,mode="unlit",width=Screen.width,height=Screen.height,meshNodes=scene.meshNodes,sceneTriangles=scene.triangles,materials=scene.materials,
            elapsedSec=elapsed,workingSetBytes=System.Diagnostics.Process.GetCurrentProcess().WorkingSet64,unityAllocatedBytes=UnityEngine.Profiling.Profiler.GetTotalAllocatedMemoryLong(),frames=samples.ToArray()};
        File.WriteAllText(output,JsonUtility.ToJson(report,true));
        Debug.Log($"LIFE_PORT_DONE frames={samples.Count} seconds={elapsed}");
        // Screenshot captured separately at first keyframe after timed pass.
        SetCamera(0);yield return new WaitForEndOfFrame();var screenshot=ScreenCapture.CaptureScreenshotAsTexture();
        File.WriteAllBytes(Path.ChangeExtension(output,".png"),screenshot.EncodeToPNG());Destroy(screenshot);
        Application.Quit(0);
    }
    void OnDestroy(){if(drawCalls.Valid)drawCalls.Dispose();if(triangles.Valid)triangles.Dispose();}
}

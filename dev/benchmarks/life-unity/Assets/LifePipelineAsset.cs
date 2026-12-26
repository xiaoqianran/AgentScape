// One-pass static unlit SRP; no external URP/HDRP package required.
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.RendererUtils;

public sealed class LifePipelineAsset:RenderPipelineAsset
{
    protected override RenderPipeline CreatePipeline()=>new LifePipeline();
}
sealed class LifePipeline:RenderPipeline
{
    static readonly ShaderTagId Unlit=new ShaderTagId("SRPDefaultUnlit");
    readonly CommandBuffer cmd=new CommandBuffer{name="Life unlit"};
    protected override void Render(ScriptableRenderContext context,List<Camera> cameras){
        foreach(var camera in cameras){
            if(!camera.TryGetCullingParameters(out var p))continue;
            var visible=context.Cull(ref p);
            context.SetupCameraProperties(camera);
            cmd.Clear();
            cmd.SetRenderTarget(BuiltinRenderTextureType.CameraTarget);
            cmd.ClearRenderTarget(true,true,camera.backgroundColor.linear);
            var opaque=new RendererListDesc(Unlit,visible,camera){sortingCriteria=SortingCriteria.CommonOpaque,renderQueueRange=RenderQueueRange.opaque};
            var transparent=new RendererListDesc(Unlit,visible,camera){sortingCriteria=SortingCriteria.CommonTransparent,renderQueueRange=RenderQueueRange.transparent};
            cmd.DrawRendererList(context.CreateRendererList(opaque));
            cmd.DrawRendererList(context.CreateRendererList(transparent));
            context.ExecuteCommandBuffer(cmd);
            context.Submit();
        }
    }
    protected override void Dispose(bool disposing){if(disposing)cmd.Release();base.Dispose(disposing);}
}

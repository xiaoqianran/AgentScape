using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Security.Cryptography;
using UnityEngine;
using UnityEngine.Rendering;
using static LifeJson;
using Obj=System.Collections.Generic.Dictionary<string,object>;
using Arr=System.Collections.Generic.List<object>;

public sealed class LifeGlb
{
    public GameObject root;
    public int meshNodes,triangles,materials;
    public string sha256;
    public Obj manifest;
    Obj gltf; byte[] bin;
    Material[] mats;
    Material defaultMat;
    readonly Dictionary<int,Texture2D> textures=new Dictionary<int,Texture2D>();
    readonly Dictionary<int,List<(Mesh,Material)>> meshes=new Dictionary<int,List<(Mesh,Material)>>();
    public static Vector3 Point(Arr a)=>new Vector3(N(a,0),N(a,1),-N(a,2));
    static Vector3 V(Arr a)=>new Vector3(N(a,0),N(a,1),N(a,2));
    static void Check(bool value,string message){if(!value)throw new InvalidDataException(message);}
    static Obj Item(Arr a,int i)=>(Obj)a[i];
    public static LifeGlb Load(string manifestPath){
        var scene=new LifeGlb();
        scene.manifest=Parse(File.ReadAllText(manifestPath));
        Check(I(scene.manifest,"version")==1&&S(scene.manifest,"coordinateSystem")=="gltf-rh-y-up-meters","Manifest version/coordinate system unsupported");
        var input=O(scene.manifest,"scene");
        string path=Path.Combine(Path.GetDirectoryName(Path.GetFullPath(manifestPath)),S(input,"glb"));
        byte[] file=File.ReadAllBytes(path);
        using(var sha=SHA256.Create())scene.sha256=BitConverter.ToString(sha.ComputeHash(file)).Replace("-","").ToLowerInvariant();
        Check(string.Equals(scene.sha256,S(input,"sha256"),StringComparison.OrdinalIgnoreCase),"GLB SHA256 mismatch");
        Check(file.Length>=20&&BitConverter.ToUInt32(file,0)==0x46546C67&&BitConverter.ToUInt32(file,4)==2&&BitConverter.ToUInt32(file,8)==file.Length,"Invalid GLB2");
        for(int off=12;off<file.Length;){
            Check(off+8<=file.Length,"Invalid GLB chunk");int n=BitConverter.ToInt32(file,off);uint type=BitConverter.ToUInt32(file,off+4);off+=8;Check(n>=0&&n<=file.Length-off,"Invalid GLB chunk length");
            if(type==0x4E4F534A)scene.gltf=Parse(System.Text.Encoding.UTF8.GetString(file,off,n).TrimEnd('\0',' '));
            else if(type==0x004E4942){scene.bin=new byte[n];Buffer.BlockCopy(file,off,scene.bin,0,n);}
            off+=n;
        }
        Check(scene.gltf!=null&&scene.bin!=null,"No GLB JSON/BIN");
        Check(A(scene.gltf,"extensionsRequired")==null||A(scene.gltf,"extensionsRequired").Count==0,"Required glTF extension unsupported");
        Check(A(scene.gltf,"skins")==null&&A(scene.gltf,"animations")==null,"Animated/skinned GLB not supported by static benchmark");
        var buffers=A(scene.gltf,"buffers");Check(buffers!=null&&buffers.Count==1&&S(Item(buffers,0),"uri")==null,"Embedded buffer only");
        scene.root=new GameObject("Life district");
        var list=A(scene.gltf,"materials");scene.mats=new Material[list?.Count??0];
        for(int i=0;i<scene.mats.Length;i++)scene.mats[i]=scene.CreateMaterial(Item(list,i));
        scene.defaultMat=scene.CreateMaterial(new Obj());scene.materials=scene.mats.Length;
        var nodes=A(scene.gltf,"nodes");var current=Item(A(scene.gltf,"scenes"),I(scene.gltf,"scene",0));
        foreach(var i in A(current,"nodes"))scene.Node(nodes,Convert.ToInt32(i),scene.root.transform,new HashSet<int>());
        return scene;
    }
    Texture2D Texture(int index){
        if(textures.TryGetValue(index,out var t))return t;
        var texture=Item(A(gltf,"textures"),index);var image=Item(A(gltf,"images"),I(texture,"source"));
        Check(S(image,"mimeType")=="image/png"||S(image,"mimeType")=="image/jpeg","Embedded PNG/JPEG only");
        var view=Item(A(gltf,"bufferViews"),I(image,"bufferView"));int start=I(view,"byteOffset",0),len=I(view,"byteLength");
        Check(I(view,"buffer",0)==0&&start>=0&&len>=0&&start<=bin.Length-len,"Invalid image view");
        var data=new byte[len];Buffer.BlockCopy(bin,start,data,0,len);
        t=new Texture2D(2,2,TextureFormat.RGBA32,true,false);Check(t.LoadImage(data,true),"Texture decode failed");
        int samplerIndex=I(texture,"sampler");
        var sampler=samplerIndex>=0?Item(A(gltf,"samplers"),samplerIndex):new Obj();
        TextureWrapMode Wrap(int w){return w==33071?TextureWrapMode.Clamp:w==33648?TextureWrapMode.Mirror:TextureWrapMode.Repeat;}
        t.wrapModeU=Wrap(I(sampler,"wrapS",10497));t.wrapModeV=Wrap(I(sampler,"wrapT",10497));
        var min=I(sampler,"minFilter",9987);t.filterMode=min==9728||min==9984?FilterMode.Point:min==9987?FilterMode.Trilinear:FilterMode.Bilinear;
        textures.Add(index,t);return t;
    }
    Material CreateMaterial(Obj m){
        var shader=Resources.Load<Shader>("LifeUnlit");Check(shader!=null,"Benchmark shader missing");
        var mat=new Material(shader);
        var pbr=O(m,"pbrMetallicRoughness");var f=pbr==null?null:A(pbr,"baseColorFactor");
        mat.SetVector("_BaseColor",f==null?Vector4.one:new Vector4(N(f,0),N(f,1),N(f,2),N(f,3)));
        var info=pbr==null?null:O(pbr,"baseColorTexture");
        if(info!=null){Check(I(info,"texCoord",0)==0&&O(info,"extensions")==null,"Only untransformed UV0 supported");mat.mainTexture=Texture(I(info,"index"));}
        mat.SetFloat("_Cull",Get(m,"doubleSided",false) is bool doubleSided&&doubleSided?0:2);
        string alpha=S(m,"alphaMode","OPAQUE");
        if(alpha=="MASK")mat.SetFloat("_Cutoff",F(m,"alphaCutoff",0.5f));
        else if(alpha=="BLEND"){mat.SetFloat("_SrcBlend",5);mat.SetFloat("_DstBlend",10);mat.SetFloat("_ZWrite",0);mat.renderQueue=3000;}
        else Check(alpha=="OPAQUE","Unsupported alpha mode");
        return mat;
    }
    struct Data{public int at,stride,count,type,components;public bool normalized;}
    Data Accessor(int number){
        var a=Item(A(gltf,"accessors"),number);
        Check(O(a,"sparse")==null&&I(a,"bufferView")>=0,"Sparse accessor unsupported");
        var view=Item(A(gltf,"bufferViews"),I(a,"bufferView"));Check(I(view,"buffer",0)==0&&O(view,"extensions")==null,"Compressed or external accessor");
        int type=I(a,"componentType"),size=type==5126||type==5125?4:type==5123||type==5122?2:type==5121||type==5120?1:0;
        string form=S(a,"type");int components=form=="VEC4"?4:form=="VEC3"?3:form=="VEC2"?2:form=="SCALAR"?1:0;
        int start=I(view,"byteOffset",0)+I(a,"byteOffset",0),count=I(a,"count"),stride=I(view,"byteStride",size*components);
        int end=I(view,"byteOffset",0)+I(view,"byteLength");
        Check(size>0&&components>0&&stride>=size*components&&count>0&&start>=0&&
          end<=bin.Length&&(long)start+(long)(count-1)*stride+size*components<=end,"Accessor range");
        return new Data{at=start,stride=stride,count=count,type=type,components=components,normalized=Get(a,"normalized",false) is bool flag&&flag};
    }
    float Component(Data a,int i,int k){
        int size=a.type==5126||a.type==5125?4:a.type==5123||a.type==5122?2:1;int p=a.at+i*a.stride+k*size;
        switch(a.type){case 5126:return BitConverter.ToSingle(bin,p);case 5121:return bin[p]/(a.normalized?255f:1f);case 5123:return BitConverter.ToUInt16(bin,p)/(a.normalized?65535f:1f);case 5120:return Math.Max(-1,(sbyte)bin[p]/(a.normalized?127f:1f));case 5122:return Math.Max(-1,BitConverter.ToInt16(bin,p)/(a.normalized?32767f:1f));default:throw new InvalidDataException("Vertex component type");}
    }
    List<(Mesh,Material)> Geometry(int index){
        if(meshes.TryGetValue(index,out var found))return found;
        var result=new List<(Mesh,Material)>();
        foreach(Obj p in A(Item(A(gltf,"meshes"),index),"primitives")){
            Check(I(p,"mode",4)==4&&O(p,"extensions")==null&&A(p,"targets")==null,"Only static, noncompressed triangle primitives");
            var attr=O(p,"attributes");var pos=Accessor(I(attr,"POSITION"));Check(pos.components==3,"Position VEC3 required");
            var vertices=new Vector3[pos.count];var colors=new Color[pos.count];
            for(int i=0;i<vertices.Length;i++){vertices[i]=new Vector3(Component(pos,i,0),Component(pos,i,1),-Component(pos,i,2));colors[i]=Color.white;}
            var mesh=new Mesh{name="GLTF mesh "+index,indexFormat=IndexFormat.UInt32};mesh.vertices=vertices;
            if(I(attr,"TEXCOORD_0")>=0){var a=Accessor(I(attr,"TEXCOORD_0"));Check(a.count==pos.count&&a.components==2,"UV count");var uv=new Vector2[a.count];for(int i=0;i<uv.Length;i++)uv[i]=new Vector2(Component(a,i,0),1-Component(a,i,1));mesh.uv=uv;}
            if(I(attr,"COLOR_0")>=0){var a=Accessor(I(attr,"COLOR_0"));Check(a.count==pos.count&&(a.components==3||a.components==4),"Vertex color count");for(int i=0;i<colors.Length;i++)colors[i]=new Color(Component(a,i,0),Component(a,i,1),Component(a,i,2),a.components==4?Component(a,i,3):1);}
            mesh.colors=colors;
            if(I(attr,"NORMAL")>=0){var a=Accessor(I(attr,"NORMAL"));Check(a.count==pos.count&&a.components==3,"Normal count");var normal=new Vector3[a.count];for(int i=0;i<normal.Length;i++)normal[i]=new Vector3(Component(a,i,0),Component(a,i,1),-Component(a,i,2));mesh.normals=normal;}
            int[] idx;
            if(I(p,"indices")>=0){var a=Accessor(I(p,"indices"));Check(a.components==1&&(a.type==5121||a.type==5123||a.type==5125),"Unsigned triangle indices required");idx=new int[a.count];for(int i=0;i<idx.Length;i++){int at=a.at+i*a.stride;idx[i]=a.type==5121?bin[at]:a.type==5123?BitConverter.ToUInt16(bin,at):checked((int)BitConverter.ToUInt32(bin,at));}}
            else idx=Enumerable.Range(0,pos.count).ToArray();
            Check(idx.Length%3==0&&idx.All(i=>i>=0&&i<pos.count),"Triangle index range");
            for(int i=0;i<idx.Length;i+=3){int temp=idx[i+1];idx[i+1]=idx[i+2];idx[i+2]=temp;}
            mesh.SetIndices(idx,MeshTopology.Triangles,0);mesh.RecalculateBounds();mesh.UploadMeshData(true);
            int mat=I(p,"material");result.Add((mesh,mat<0?defaultMat:mats[mat]));
        }
        meshes.Add(index,result);return result;
    }
    void Node(Arr nodes,int index,Transform parent,HashSet<int> path){
        Check(path.Add(index),"Cyclic glTF node");var node=Item(nodes,index);
        var go=new GameObject(S(node,"name","node-"+index));var t=go.transform;t.SetParent(parent,false);
        var matrix=A(node,"matrix");
        if(matrix!=null){
            var m=new Matrix4x4();for(int c=0;c<4;c++)for(int r=0;r<4;r++)m[r,c]=N(matrix,c*4+r)*(r==2?-1:1)*(c==2?-1:1);
            var x=(Vector3)m.GetColumn(0);var y=(Vector3)m.GetColumn(1);var z=(Vector3)m.GetColumn(2);
            var scale=new Vector3(x.magnitude,y.magnitude,z.magnitude);if(m.determinant<0)scale.x=-scale.x;
            Check(Math.Abs(scale.x)>1e-8&&scale.y>1e-8&&scale.z>1e-8,"Singular matrix");
            var rot=Quaternion.LookRotation(z/scale.z,y/scale.y);var p=(Vector3)m.GetColumn(3);var reconstructed=Matrix4x4.TRS(p,rot,scale);
            for(int c=0;c<4;c++)for(int r=0;r<4;r++)Check(Mathf.Abs(reconstructed[r,c]-m[r,c])<1e-3f,"Sheared node matrix unsupported");
            t.localPosition=p;t.localRotation=rot;t.localScale=scale;
        }else{
            var v=A(node,"translation");if(v!=null)t.localPosition=Point(v);
            v=A(node,"rotation");if(v!=null)t.localRotation=new Quaternion(-N(v,0),-N(v,1),N(v,2),N(v,3));
            v=A(node,"scale");if(v!=null)t.localScale=V(v);
        }
        int mesh=I(node,"mesh");if(mesh>=0){foreach(var primitive in Geometry(mesh)){
            var child=new GameObject("primitive");child.transform.SetParent(t,false);
            child.AddComponent<MeshFilter>().sharedMesh=primitive.Item1;var renderer=child.AddComponent<MeshRenderer>();renderer.sharedMaterial=primitive.Item2;renderer.shadowCastingMode=ShadowCastingMode.Off;renderer.receiveShadows=false;
            meshNodes++;triangles+=(int)primitive.Item1.GetIndexCount(0)/3;
        }}
        var children=A(node,"children");if(children!=null)foreach(var child in children)Node(nodes,Convert.ToInt32(child),t,path);
        path.Remove(index);
    }
}

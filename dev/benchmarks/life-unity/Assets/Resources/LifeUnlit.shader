Shader "LifePort/Unlit" {
Properties {
    _MainTex ("Base color", 2D) = "white" {}
    _BaseColor ("Factor", Vector) = (1,1,1,1)
    _Cull ("Cull", Float) = 2
    _SrcBlend ("Source", Float) = 1
    _DstBlend ("Destination", Float) = 0
    _ZWrite ("Depth write", Float) = 1
    _Cutoff ("Alpha cutoff", Float) = -1
}
SubShader {
    Tags { "RenderType"="Opaque" }
    Cull [_Cull]
    Blend [_SrcBlend] [_DstBlend]
    ZWrite [_ZWrite]
    Pass { Tags { "LightMode"="SRPDefaultUnlit" }
        CGPROGRAM
        #pragma vertex vert
        #pragma fragment frag
        #include "UnityCG.cginc"
        sampler2D _MainTex; float4 _BaseColor; float _Cutoff;
        struct appdata { float4 vertex:POSITION; float2 uv:TEXCOORD0; float4 color:COLOR; };
        struct v2f { float4 vertex:SV_POSITION; float2 uv:TEXCOORD0; float4 color:COLOR; };
        v2f vert(appdata v) { v2f o; o.vertex=UnityObjectToClipPos(v.vertex); o.uv=v.uv; o.color=v.color; return o; }
        fixed4 frag(v2f i):SV_Target { fixed4 c=tex2D(_MainTex,i.uv)*_BaseColor*i.color; clip(c.a-_Cutoff); return c; }
        ENDCG
    }
}
}

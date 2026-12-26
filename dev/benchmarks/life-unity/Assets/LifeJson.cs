// Small strict JSON reader for this offline portable-scene tool, no package downloads.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;

using Obj=System.Collections.Generic.Dictionary<string,object>;
using Arr=System.Collections.Generic.List<object>;
public sealed class LifeJson
{
    readonly string s; int i;
    LifeJson(string text){s=text;}
    public static Obj Parse(string text){var p=new LifeJson(text); var result=p.Value() as Obj; p.Ws(); if(result==null||p.i!=text.Length)throw new FormatException("JSON object required");return result;}
    void Ws(){while(i<s.Length&&char.IsWhiteSpace(s[i]))i++;}
    bool Take(char ch){Ws();if(i<s.Length&&s[i]==ch){i++;return true;}return false;}
    void Expect(char ch){if(!Take(ch))throw new FormatException("Expected "+ch+" at "+i);}
    object Value(){
        Ws(); if(i>=s.Length)throw new FormatException("Unexpected end");
        if(s[i]=='{'){i++;var o=new Obj();if(Take('}'))return o;do{string k=Str();Expect(':');o.Add(k,Value());}while(Take(','));Expect('}');return o;}
        if(s[i]=='['){i++;var a=new Arr();if(Take(']'))return a;do{a.Add(Value());}while(Take(','));Expect(']');return a;}
        if(s[i]=='"')return Str();
        foreach(var word in new[]{"true","false","null"})if(s.Substring(i).StartsWith(word,StringComparison.Ordinal)){i+=word.Length;return word=="null"?null:(object)(word=="true");}
        int start=i;while(i<s.Length&&"-+0123456789.eE".IndexOf(s[i])>=0)i++;
        if(start==i)throw new FormatException("Invalid value at "+i);
        return double.Parse(s.Substring(start,i-start),NumberStyles.Float,CultureInfo.InvariantCulture);
    }
    string Str(){
        Expect('"');var b=new StringBuilder();
        while(i<s.Length){char c=s[i++];if(c=='"')return b.ToString();if(c<' ')throw new FormatException("Control character");
            if(c!='\\'){b.Append(c);continue;} c=s[i++];
            switch(c){case '"':case '\\':case '/':b.Append(c);break;case 'b':b.Append('\b');break;case 'f':b.Append('\f');break;case 'n':b.Append('\n');break;case 'r':b.Append('\r');break;case 't':b.Append('\t');break;case 'u':b.Append((char)int.Parse(s.Substring(i,4),NumberStyles.HexNumber));i+=4;break;default:throw new FormatException("Invalid escape");}
        }throw new FormatException("Unclosed string");
    }
    public static object Get(Obj o,string key,object fallback=null)=>o.TryGetValue(key,out var v)?v:fallback;
    public static Obj O(Obj o,string key)=>Get(o,key) as Obj;
    public static Arr A(Obj o,string key)=>Get(o,key) as Arr;
    public static int I(Obj o,string key,int fallback=-1)=>Convert.ToInt32(Get(o,key,fallback),CultureInfo.InvariantCulture);
    public static float F(Obj o,string key,float fallback=0)=>Convert.ToSingle(Get(o,key,fallback),CultureInfo.InvariantCulture);
    public static string S(Obj o,string key,string fallback=null)=>Get(o,key,fallback) as string;
    public static float N(Arr a,int n)=>Convert.ToSingle(a[n],CultureInfo.InvariantCulture);
}

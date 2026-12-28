// This renders a deliberately small, passive HTML/CSS subset, not a web IDE.
// The source is parsed in an inert template. Only fresh allow-listed nodes are mounted.
const shell = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy"
content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Private artifact preview</title></head><body></body></html>`;
const unsupported=()=>Object.assign(new Error('ARTIFACT_UNSUPPORTED_PREVIEW'),{code:'ARTIFACT_UNSUPPORTED_PREVIEW'});
// Only fixed stage/category values leave this adapter. Never attach browser
// messages, stack causes, URLs, HTML, CSS, frame bytes, or local paths.
export class ArtifactBrowserFailure extends Error {
  constructor(stage,reason) {
    super('WORKSPACE_READ_FAILED');
    this.code='WORKSPACE_READ_FAILED';
    this.diagnostic={stage,reason};
  }
}
async function browserStage(stage,run){
  try{return await run();}
  catch(error){
    throw new ArtifactBrowserFailure(stage,error?.name==='TimeoutError'?'timeout':
      error?.name==='TargetClosedError'?'target-closed':'browser-error');
  }
}
function render({html,css}) {
  const tags=new Set('main section article header footer nav div span h1 h2 h3 h4 h5 h6 p br hr strong b i em small ul ol li pre code blockquote dl dt dd table thead tbody tr th td title'.split(' '));
  const styles=new Set('color background-color font-size font-weight font-style text-align text-decoration margin margin-top margin-bottom padding padding-top padding-bottom border-radius line-height letter-spacing'.split(' '));
  const reject=()=>{throw new Error('unsupported');};
  const declarations=raw=>{
    const result=[];
    for(const declaration of raw.split(';').map(s=>s.trim()).filter(Boolean)){
      const match=/^([a-z-]+)\s*:\s*([a-zA-Z0-9#.% -]{1,50})$/.exec(declaration);
      if(!match || !styles.has(match[1]) || !CSS.supports(match[1],match[2]) || (!match[2].startsWith('#') && /\d{5}/.test(match[2])))reject();
      result.push([match[1],match[2]]);
    }
    return result;
  };
  let rules=css, nodes=0;
  const output=document.createDocumentFragment(), source=document.createElement('template');
  source.innerHTML=html;
  const copy=(parent,input,depth)=>{
    if(depth>32 || ++nodes>512)reject();
    if(input.nodeType===Node.TEXT_NODE){parent.append(document.createTextNode(input.data));return;}
    if(input.nodeType===Node.COMMENT_NODE)return;
    if(input.nodeType!==Node.ELEMENT_NODE || input.namespaceURI!=='http://www.w3.org/1999/xhtml')reject();
    const name=input.localName;
    if(name==='style' && !input.attributes.length){rules+='\n'+input.textContent;return;}
    if(!tags.has(name))reject();
    const node=document.createElement(name);
    for(const {name:key,value} of input.attributes){
      if(key==='style'){for(const [k,v] of declarations(value))node.style.setProperty(k,v);}
      else if((key==='class'||key==='id') && /^[\w -]{1,100}$/.test(value))node.setAttribute(key,value);
      else reject();
    }
    for(const child of input.childNodes)copy(node,child,depth+1);
    parent.append(node);
  };
  try {
    for(const node of source.content.childNodes)copy(output,node,1);
    // Simple selectors and literal values only. No URL, at-rule, frame, form or script.
    const safeRules=[]; let rest=rules.trim();
    while(rest){
      const match=/^([.#]?[a-zA-Z][\w-]*)\s*\{([^{}]*)\}\s*/.exec(rest);
      if(!match || safeRules.length>=64)reject();
      const properties=declarations(match[2]).map(([k,v])=>k+':'+v);
      safeRules.push(match[1]+'{'+properties.join(';')+'}');rest=rest.slice(match[0].length);
    }
    const style=document.createElement('style');style.textContent=safeRules.join('\n');
    document.body.replaceChildren(style,output);
    return {text:document.body.innerText.slice(0,4096)};
  } catch {return null;}
}
// Owner-approved caption, not OCR or a dump of potentially hidden DOM. Require
// one exact rendered text range, readable contrast, viewport and top hit checks.
function visibleCaption(text) {
  const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
  const color=value=>{
    const parts=value.match(/[\d.]+/g)?.map(Number);
    return parts?.length>=3?{rgb:parts.slice(0,3),alpha:parts[3]??1}:null;
  };
  const luminance=rgb=>rgb.map(v=>{const x=v/255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;})
    .reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
  for(let node;node=walker.nextNode();){
    const at=node.data.indexOf(text),el=node.parentElement;
    if(at<0||!el||el.closest('style,title'))continue;
    const style=getComputedStyle(el),fg=color(style.color);
    if(!fg||fg.alpha!==1||parseFloat(style.fontSize)<12||style.visibility!=='visible')continue;
    let bg=null,hidden=false;
    for(let current=el;current;current=current.parentElement){
      const cs=getComputedStyle(current);
      if(cs.display==='none'||cs.visibility!=='visible'||Number(cs.opacity)<1){hidden=true;break;}
      const c=color(cs.backgroundColor);
      if(!bg&&c?.alpha>0){if(c.alpha!==1){hidden=true;break;}bg=c.rgb;}
    }
    if(hidden)continue;
    const a=luminance(fg.rgb),b=luminance(bg??[255,255,255]);
    if((Math.max(a,b)+.05)/(Math.min(a,b)+.05)<3)continue;
    const range=document.createRange();range.setStart(node,at);range.setEnd(node,at+text.length);
    const rects=[...range.getClientRects()];
    if(rects.length&&rects.every(r=>r.width>0&&r.height>0&&r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight&&
      [.1,.5,.9].every(x=>[.1,.5,.9].every(y=>document.elementFromPoint(r.left+r.width*x,r.top+r.height*y)===el))))return true;
  }
  return false;
}
export function artifactPreview(desk) {
  let page;
  const current=async(p,html,css)=>{
    const result=await browserStage('render',()=>p.evaluate(render,{html,css}));
    if(!result)throw unsupported();
    return result.text;
  };
  const image=async p=>new Blob([await browserStage('screenshot',()=>p.screenshot({type:'png',timeout:5000}))],{type:'image/png'});
  const newPage=()=>browserStage('open-page',()=>desk.context().newPage());
  const setup=p=>browserStage('setup-page',()=>p.setContent(shell));
  const close=p=>browserStage('close-page',()=>p.close());
  async function cleanup(p,failure){
    try{await close(p);}
    catch(error){
      if(!(failure instanceof ArtifactBrowserFailure))throw error;
      // Preserve the primary sanitized stage; a secondary close failure is
      // evidence too, and never records the underlying browser message.
      failure.diagnostic.cleanupReason=error.diagnostic.reason;
    }
  }
  return {
    async preview(html,css) {
      if(!page){
        const next=await newPage();
        try{await setup(next);}
        catch(error){await cleanup(next,error);throw error;}
        page=next;
      }
      return current(page,html,css);
    },
    frame:()=>image(page),
    // A publish cannot change the author's currently displayed private preview.
    async capture(html,css,publicText) {
      const temporary=await newPage();
      let failure;
      try{
        await setup(temporary);await current(temporary,html,css);
        if(publicText!==undefined&&!await browserStage('render',()=>temporary.evaluate(visibleCaption,publicText)))
          throw Object.assign(new Error('ARTIFACT_PUBLIC_TEXT_NOT_VISIBLE'),{code:'ARTIFACT_PUBLIC_TEXT_NOT_VISIBLE'});
        return await image(temporary);
      }
      catch(error){failure=error;throw error;}
      finally{await cleanup(temporary,failure);}
    },
  };
}

// This renders a deliberately small, passive HTML/CSS subset, not a web IDE.
// The source is parsed in an inert template. Only fresh allow-listed nodes are mounted.
const shell = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy"
content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Private artifact preview</title></head><body></body></html>`;
const unsupported=()=>Object.assign(new Error('ARTIFACT_UNSUPPORTED_PREVIEW'),{code:'ARTIFACT_UNSUPPORTED_PREVIEW'});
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
export function artifactPreview(desk) {
  let page;
  const current=async(p,html,css)=>{
    const result=await p.evaluate(render,{html,css});
    if(!result)throw unsupported();
    return result.text;
  };
  const image=async p=>new Blob([await p.screenshot({type:'png',timeout:5000})],{type:'image/png'});
  return {
    async preview(html,css) {
      if(!page){page=await desk.context().newPage();await page.setContent(shell);}
      return current(page,html,css);
    },
    frame:()=>image(page),
    // A publish cannot change the author's currently displayed private preview.
    async capture(html,css) {
      const temporary=await desk.context().newPage();
      try{await temporary.setContent(shell);await current(temporary,html,css);return await image(temporary);}
      finally{await temporary.close();}
    },
  };
}

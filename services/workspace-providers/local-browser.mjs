// Grant to trusted host code only. Each lease has a clean context on a host-owned browser.
// Passive documents never execute script. The optional note app executes one pinned, bundled script only.
import {createHash} from 'node:crypto';
const pageHTML = `<!doctype html><meta charset=utf-8>
<meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';form-action 'none';base-uri 'none'">
<style>*{box-sizing:border-box}body{margin:0;font:22px system-ui;color:white}label{display:grid;place-items:center;
width:100vw;height:100vh;background:#314463;cursor:pointer}input{position:absolute;opacity:0}
input:checked+label{background:#187956}label::after{content:'Desk lamp: off'}input:checked+label::after{content:'Desk lamp: on'}</style>
<input id="lamp" type="checkbox"><label for="lamp"></label>`;

const noteScript = `const input = document.querySelector('input'), output = document.querySelector('output');
input.addEventListener('focus',()=>document.body.dataset.editing='yes');
input.addEventListener('input',()=>output.textContent=input.value || 'Empty note');
input.addEventListener('keydown',e=>{if(e.key==='Enter'){output.textContent='Saved: '+input.value;
document.body.dataset.editing='saved';input.blur();}});`;
const digest = createHash('sha256').update(noteScript).digest('base64');
const noteHTML = `<!doctype html><meta charset=utf-8>
<meta http-equiv="Content-Security-Policy" content="default-src 'none';script-src 'sha256-${digest}';style-src 'unsafe-inline';base-uri 'none';form-action 'none'">
<style>*{box-sizing:border-box}body{margin:0;background:#20364a;color:white;font:20px system-ui}body[data-editing=yes]{background:#4c3878}
body[data-editing=saved]{background:#186448}main{padding:4vh 4vw}input,output{display:block;width:100%;padding:5px;font:inherit}
output{white-space:pre-wrap;overflow-wrap:anywhere}</style>
<main><label>Desk note<input maxlength="128" autocomplete="off"></label><output>Empty note</output></main><script>${noteScript}</script>`;

// A passive off-screen workspace must not share the foreground WebGL
// browser/compositor. Hosts may supply a separate borrowed browser explicitly.
export async function openWorkspaceRenderer(foreground,{workspaceBrowser,launchOptions={}}={}) {
  if(!foreground || workspaceBrowser===foreground)throw Error('WORKSPACE_RENDERER_SHARED');
  const owned=workspaceBrowser?null:await foreground.browserType().launch({...launchOptions,headless:true});
  if(owned===foreground)throw Error('WORKSPACE_RENDERER_SHARED');
  let closing;
  return Object.freeze({browser:workspaceBrowser??owned,close:()=>closing??=(owned?owned.close():Promise.resolve())});
}

export async function withWorkspaceRenderer(foreground,options,run) {
  const renderer=await openWorkspaceRenderer(foreground,options);
  try{return await run(renderer.browser);}
  finally{await renderer.close();}
}

export function localBrowserProvider(browser, options = {}) {
  const {pageHTML: trustedHTML = pageHTML, bindControls, app} = options;
  const dynamic = app === 'note';
  if (app !== undefined && (!dynamic || 'pageHTML' in options || 'bindControls' in options))
    throw new TypeError('The note app only accepts its bundled document and script');
  // Host-selected passive document only. Never serve arbitrary user HTML from a network request.
  if (typeof trustedHTML !== 'string' || trustedHTML.length > 262144) throw new TypeError('Invalid workspace document');
  return { async open({ width, height, input, signal }) {
    signal?.throwIfAborted();
    const context = await browser.newContext({ viewport:{width,height}, deviceScaleFactor:1,
      javaScriptEnabled:dynamic, serviceWorkers:'block', acceptDownloads:false, offline:true });
    try {
      await context.route('**/*', route => route.abort());
      const page = await context.newPage();
      await page.setContent(dynamic ? noteHTML : trustedHTML);
      signal?.throwIfAborted();
      return { ...(dynamic && input ? {
          text: (value, guard) => {guard?.throwIfAborted();return page.keyboard.insertText(value);},
          press: (key, guard) => {guard?.throwIfAborted();return page.keyboard.press(key);},
        } : {}), ...(input && bindControls ? {controls:bindControls(page)} : {}), async capture(signal) {
        signal?.throwIfAborted();
        return new Blob([await page.screenshot({type:'png',timeout:5000})], {type:'image/png'});
      }, async click({x,y}, signal) {
        signal?.throwIfAborted();
        if (!input) throw new Error('Input permission required');
        await page.mouse.click(x,y);
      }, close:() => context.close() };
    } catch (err) { await context.close(); throw err; }
  } };
}

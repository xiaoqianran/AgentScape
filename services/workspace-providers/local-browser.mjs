// Grant to trusted host code only. Each lease has a clean context on a host-owned browser.
// The single bundled page is passive HTML/CSS. No navigation, scripts, network or shell API.
const pageHTML = `<!doctype html><meta charset=utf-8>
<meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';form-action 'none';base-uri 'none'">
<style>*{box-sizing:border-box}body{margin:0;font:22px system-ui;color:white}label{display:grid;place-items:center;
width:100vw;height:100vh;background:#314463;cursor:pointer}input{position:absolute;opacity:0}
input:checked+label{background:#187956}label::after{content:'Desk lamp: off'}input:checked+label::after{content:'Desk lamp: on'}</style>
<input id="lamp" type="checkbox"><label for="lamp"></label>`;

export function localBrowserProvider(browser, {pageHTML: trustedHTML = pageHTML, bindControls} = {}) {
  // Host-selected passive document only. Never serve arbitrary user HTML from a network request.
  if (typeof trustedHTML !== 'string' || trustedHTML.length > 262144) throw new TypeError('Invalid workspace document');
  return { async open({ width, height, input, signal }) {
    signal?.throwIfAborted();
    const context = await browser.newContext({ viewport:{width,height}, deviceScaleFactor:1,
      javaScriptEnabled:false, serviceWorkers:'block', acceptDownloads:false, offline:true });
    try {
      await context.route('**/*', route => route.abort());
      const page = await context.newPage();
      await page.setContent(trustedHTML);
      signal?.throwIfAborted();
      return { ...(input && bindControls ? {controls:bindControls(page)} : {}), async capture(signal) {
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

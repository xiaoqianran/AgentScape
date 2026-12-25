// Trusted local host: authorize exactly one Home viewer and one owner's frame callback.
// Do not bind this to untrusted pages. A viewer is read-only, not an authoring endpoint.
export async function bindHomeArtifactViewer(page,{origin,capture}) {
  if(typeof capture!=='function' || new URL(origin).origin!==origin)throw new TypeError('Invalid Home viewer grant');
  await page.exposeBinding('homeArtifactFrame',async ({frame})=>{
    if(page.isClosed() || frame!==page.mainFrame())throw new Error('HOME_VIEW_FORBIDDEN');
    const url=new URL(frame.url());
    if(url.origin!==origin || url.pathname!=='/desk.html')throw new Error('HOME_VIEW_FORBIDDEN');
    try{
      const blob=await capture();
      if(blob?.type!=='image/png' || blob.size>1048576)throw new Error('invalid frame');
      // Recheck authority after awaiting the source. Never expose the host principal.
      if(page.isClosed() || frame.url()!==url.href)throw new Error('unexpected viewer');
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    }catch{throw new Error('HOME_ARTIFACT_UNAVAILABLE');}
  });
}

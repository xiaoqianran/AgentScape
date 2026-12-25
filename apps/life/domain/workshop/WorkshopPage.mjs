// Trusted Playwright host binding; never install in arbitrary external pages.
export async function bindLifeWorkshopPage(page,{origin,pathname='/apps/life/',capture}){
  if(new URL(origin).origin!==origin||typeof capture!=='function')throw new TypeError('LIFE_WORKSHOP_PAGE_CONFIG');
  const allowed=frame=>!page.isClosed()&&frame===page.mainFrame()&&new URL(frame.url()).origin===origin&&new URL(frame.url()).pathname===pathname;
  let epoch=0;
  await page.exposeBinding('lifeWorkshopFrame',async({frame})=>{
    if(!allowed(frame))throw Error('LIFE_WORKSHOP_FORBIDDEN');
    const generation=epoch,url=frame.url();
    const blob=await capture(),bytes=new Uint8Array(await blob.arrayBuffer());
    if(blob.type!=='image/png'||bytes.length>1048576||!allowed(frame)||frame.url()!==url||generation!==epoch)throw Error('LIFE_WORKSHOP_FORBIDDEN');
    return Array.from(bytes);
  });
  return async active=>{
    ++epoch;if(allowed(page.mainFrame()))await page.evaluate(active=>dispatchEvent(new CustomEvent('life-workshop-display',{detail:active===true})),active);
  };
}

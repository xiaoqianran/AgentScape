import {mountNotation} from './open-grand/src/score/notation.mjs';

// Pinned same-origin, unmodified UMD build; load it only when opening a score.
// A URL asset keeps its 1.5 MB of engraving code out of the application bundle.
const osmdUrl=new URL('./open-grand/src/score/osmd/opensheetmusicdisplay.min.js',import.meta.url).href;
let renderer;
function loadRenderer(){
  if(renderer)return renderer;
  renderer=new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.src=osmdUrl;script.async=true;
    const finish=()=>{script.onload=script.onerror=null;script.remove();};
    script.onload=()=>{const ctor=globalThis.opensheetmusicdisplay?.OpenSheetMusicDisplay;finish();
      if(typeof ctor==='function')resolve(ctor);else reject(Error('五线谱引擎初始化失败'));};
    script.onerror=()=>{finish();reject(Error('五线谱引擎加载失败'));};
    document.head.append(script);
  }).catch(error=>{renderer=undefined;throw error;});
  return renderer;
}

export async function mountPianoScore(element,score,onSeek=()=>{}){
  if(!element||typeof element.replaceChildren!=='function'||!score?.xml||!score.cues?.length)throw Error('没有可显示的乐谱');
  const host=document.createElement('div');host.className='piano-score-view';
  host.style.cssText='position:relative;width:100%;height:clamp(160px,26vh,300px);min-width:0';
  host.setAttribute('aria-label',score.format==='midi'?'MIDI 双谱表（十六分音符量化，4/4 阅读视图）':'MusicXML 五线谱');
  element.replaceChildren(host);
  let view;
  try{
    const ctor=await loadRenderer();
    if(host.parentNode===element)view=await mountNotation(host,score,onSeek,ctor);
    return {update(time){if(Number.isFinite(time))view?.update(time);},dispose(){view?.dispose();host.remove();}};
  }catch(error){host.remove();throw error;}
}


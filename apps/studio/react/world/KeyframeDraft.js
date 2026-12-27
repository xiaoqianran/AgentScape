// Draft-only timeline editing. Runtime remains responsible for final schema,
// target ownership, revision and transactional validation on Apply.
const MAX_TICK=216000;
export function editKeyframeDraft(tracks,trackId,operation){
  if(!Array.isArray(tracks))throw Error('轨道必须为数组');
  const track=tracks.find(t=>t?.id===trackId),frames=track?.keyframes;
  if(!track||!Array.isArray(frames)||!frames.length||frames[0]?.tick!==0||
    frames.some((f,i)=>!Number.isInteger(f?.tick)||f.tick<0||f.tick>MAX_TICK||(i>0&&f.tick<=frames[i-1].tick)))throw Error('请先修正草稿轨道的帧序列');
  let next={...track};
  if(operation.kind==='interpolation'){
    if(!['linear','smooth','step'].includes(operation.value))throw Error('无效的插值模式');
    next.interpolation=operation.value;
  }else{
    const index=operation.index;
    if(!Number.isInteger(index)||index<0||index>=frames.length)throw Error('关键帧不存在');
    next.keyframes=frames.slice();
    if(operation.kind==='move'){
      const tick=operation.tick;
      if(index===0||!Number.isInteger(tick)||tick<=frames[index-1].tick||tick>(frames[index+1]?frames[index+1].tick-1:MAX_TICK)||tick>MAX_TICK)throw Error('关键帧必须保持唯一递增，首帧固定为 0');
      next.keyframes[index]={...frames[index],tick};
    }else if(operation.kind==='environment'){
      if(track.kind!=='environment'||!frames[index].value||typeof frames[index].value!=='object')throw Error('无效的环境帧');
      const value={...frames[index].value};
      if(operation.weather!==undefined){
        if(!['clear','rain','snow','fog','storm','dust'].includes(operation.weather))throw Error('无效的天气');
        value.weather=operation.weather;
      }
      if(operation.daylight!==undefined){
        if(!Number.isFinite(operation.daylight)||operation.daylight<0||operation.daylight>1)throw Error('日光强度必须在 0 到 1 之间');
        value.daylight=operation.daylight;
      }
      if(operation.cloudSeed!==undefined){
        if(!Number.isInteger(operation.cloudSeed)||operation.cloudSeed<0||operation.cloudSeed>0xffffffff)throw Error('云种子必须为 0 至 4294967295 的整数');
        value.cloudSeed=operation.cloudSeed;
      }
      next.keyframes[index]={...frames[index],value};
    }else if(operation.kind==='remove'){
      if(index===0)throw Error('首帧不能删除');
      next.keyframes.splice(index,1);
    }else if(operation.kind==='duplicate'){
      const tick=operation.tick;
      if(!Number.isInteger(tick)||tick<=frames[index].tick||tick>MAX_TICK||frames.some(f=>f.tick===tick))throw Error('复制帧需要一个不重复的后续时间');
      if(frames.length>=128||tracks.reduce((n,t)=>n+(Array.isArray(t?.keyframes)?t.keyframes.length:0),0)>=1024)throw Error('已达到关键帧数量上限');
      next.keyframes.push({tick,value:structuredClone(frames[index].value)});
      next.keyframes.sort((a,b)=>a.tick-b.tick);
    }else throw Error('未知关键帧操作');
  }
  return tracks.map(t=>t===track?next:t);
}

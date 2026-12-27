import {mountScenePiano} from '../../../../application/scene/ScenePiano.js';

export const pianoId='music_hall_piano';
const makeTransport=async(...args)=>(await import('../../../../modules/world/content/open-grand/GrandTransport.js'))
  .createGrandTransport(...args);

export function mountLifeMusicHall(scene,{actorId,id=pianoId,motionOnly=false}={}){
  return mountScenePiano(scene,{id,actorId,label:'音乐厅三角钢琴',makeTransport:motionOnly?undefined:makeTransport});
}

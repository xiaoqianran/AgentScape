import {expect,it} from 'vitest';
import {openScene} from '../../application/scene/SceneFacade.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {createDistrictProject,residentIds} from '../../apps/life/district.js';
import {studioMeeting,studioMeetingCodec} from '../../apps/life/domain/residents/StudioMeeting.js';
import {pumpScene} from '../helpers/pumpScene.js';

it('restores one overdue appointment without simulating the missed day; real arrivals alone complete it',async()=>{
  let now=1000,reopened,restored;
  const options={extensionCodecs:[studioMeetingCodec]};
  const scene=await openScene({project:createDistrictProject(),...options});
  try{
    const agenda=studioMeeting(scene,()=>now);
    await agenda.schedule();const rev=scene.getRevision();await agenda.schedule();
    expect(scene.getRevision()).toBe(rev);
    await expect(agenda.attend()).rejects.toThrow('NOT_DUE');
    const bundle=(await scene.save()).value,old=scene.actors().agents.map(a=>a.position);
    now+=86400000;reopened=await openScenePackage(bundle,options);
    const due=studioMeeting(reopened,()=>now);
    expect(due.state()).toBe('due');
    expect(reopened.actors().agents.map(a=>a.position)).toEqual(old);
    await expect(due.attend(()=>false)).rejects.toThrow('PAUSED');
    expect(due.state()).toBe('due');
    const find=(sc,id)=>sc.actors().agents.find(a=>a.id===id).position;
    // Pause between the two real navigation jobs: A's arrival must not become a meeting.
    let admissions=0;
    await expect(pumpScene(reopened,due.attend(()=>++admissions===1),{maxSteps:12000})).rejects.toThrow('PAUSED');
    expect(due.state()).toBe('due');
    expect(find(reopened,residentIds[0])[0]).toBeCloseTo(13.3,0);
    expect(find(reopened,residentIds[1])[0]).not.toBeCloseTo(14.7,0);
    await pumpScene(reopened,due.attend(),{maxSteps:12000});
    expect(due.state()).toBe('met');
    expect(find(reopened,residentIds[0])[0]).toBeCloseTo(13.3,0);
    expect(find(reopened,residentIds[1])[0]).toBeCloseTo(14.7,0);
    const completed=(await reopened.save()).value;restored=await openScenePackage(completed,options);
    const retry=studioMeeting(restored,()=>now+86400000),v=restored.getRevision();
    expect(retry.state()).toBe('met');await retry.attend();expect(restored.getRevision()).toBe(v);
    expect(find(restored,residentIds[0])).toEqual(find(reopened,residentIds[0]));
  }finally{restored?.close();reopened?.close();scene.close();}
},60000);

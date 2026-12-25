import {expect,it} from 'vitest';
import {createAudioDecisionClient} from '../../sdk/extras/audio-decision.js';
import {createAudioPerceptionRoom} from '../../examples/audio-perception/world.js';
import {createFixtureProvider,fixtureClips} from '../../examples/audio-perception/fixture.js';
import {runAudioPerception} from '../../examples/audio-perception/scenarios.js';

it('reuses one provider for advisory audio decisions with separately simulated audibility',async()=>{
  const fixture=createFixtureProvider(),clips=fixtureClips();
  const client=createAudioDecisionClient({provider:fixture.provider,batchWindowMs:5});
  const room=await createAudioPerceptionRoom();
  try{
    const hearing=room.captureHearing();
    expect(hearing.environment).toMatchObject({actor:'room-npc',source:'door-speaker',occluded:false});
    expect(hearing.media).toMatchObject({actor:'room-npc',source:'living-room-tv'});
    expect(hearing.farEnvironment).toBeNull();
    expect(hearing.farMedia).toBeNull();
    const report=await runAudioPerception({client,clips,hearing});
    const rows=Object.fromEntries(report.rows.map(r=>[r.id,r]));
    expect(rows.turn.hint).toBe('undecided');
    expect(rows.tone.answer.choice).toBe('calm');
    expect(rows.environment.answer.choice).toBe('knocking');
    expect(rows.environment.hearing).toEqual(hearing.environment);
    expect(rows.media.hint).toBe('unknown');
    expect(rows['tts-a'].answer.mapped_score).toBeCloseTo(3.1);
    expect(rows['tts-b'].answer.mapped_score).toBeCloseTo(4.3);
    expect(report.tts.suggestedForHumanReview).toBe('tts-b');
    expect(report.actionsApplied).toBe(0);
    expect(fixture.stats()).toEqual({scriptedInitializations:1,batchSizes:[1,2,2,2]});
    const far=await runAudioPerception({client,clips,firstRequest:false,
      hearing:{environment:hearing.farEnvironment,media:hearing.farMedia}});
    expect(far.rows.filter(r=>r.status==='not-heard').map(r=>r.id)).toEqual(['environment','media']);
    expect(fixture.stats().batchSizes).toEqual([1,2,2,2,2,2]);
  }finally{room.close();client.close();}
},30000);

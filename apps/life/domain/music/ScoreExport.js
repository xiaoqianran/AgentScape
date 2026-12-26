import {writeMidi} from 'midi-file';
import {scoreEvents} from '../../../../modules/world/content/open-grand/GrandTransport.js';

// Piano performance interchange, not a lossless archive of a multi-track source.
// 500 PPQN at 120 BPM = 1 ms per tick; include all three independently recorded pedals.
export function exportPianoMidi(score){
  let tick=0;
  const track=[{deltaTime:0,type:'setTempo',microsecondsPerBeat:500000}];
  for(const [seconds,type,midi,value] of scoreEvents(score)){
    const next=Math.round(seconds*1000);
    track.push(type===3 ? {type:'controller',channel:0,controllerType:midi,value:Math.round(value*127),deltaTime:next-tick}
      : {type:type===1?'noteOn':'noteOff',channel:0,noteNumber:midi,velocity:type===1?Math.round(value):0,deltaTime:next-tick});
    tick=next;
  }
  track.push({deltaTime:Math.max(0,Math.round(score.duration*1000)-tick),type:'endOfTrack'});
  return new Uint8Array(writeMidi({header:{format:0,numTracks:1,ticksPerBeat:500},tracks:[track]}));
}

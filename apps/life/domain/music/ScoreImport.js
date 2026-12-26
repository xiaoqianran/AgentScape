import {readMidi} from './open-grand/src/score/midi.mjs';
import {readXml} from './open-grand/src/score/xml.mjs';

// Bounds apply before allocating a large score or engraving it on the UI thread.
const MAX_BYTES=2*1024*1024, MAX_NOTES=4096, MAX_BARS=512, MAX_TIME=1800;
const invalid=message=>{throw new Error(message);};
const xmlName=name=>String(name??'').replace(/\.(midi?|musicxml|xml)$/i,'').slice(0,200);
const level=v=>Math.max(1,Math.min(127,Math.round(v)));
function check(score){
  if(!score.notes.length)invalid('没有可演奏的钢琴音符（MIDI 21–108，忽略打击乐轨道）');
  if(score.notes.length>MAX_NOTES||!Number.isFinite(score.duration)||score.duration>MAX_TIME||
     score.notes.some(n=>!Number.isFinite(n.time)||n.time<0||!Number.isFinite(n.duration)||n.duration<=0||
        !Number.isInteger(n.midi)||n.midi<21||n.midi>108||!Number.isInteger(n.velocity)||n.velocity<1||n.velocity>127))
    invalid('乐谱数据无效或超过 4096 音符、30 分钟限制');
  return score;
}

function checkSmf(bytes){
  const d=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(d.byteLength<14||d.getUint32(0)!==0x4d546864||d.getUint32(4)!==6||d.getUint16(8)>1)invalid('无效的标准 MIDI 文件');
  const tracks=d.getUint16(10),division=d.getUint16(12);
  if(!tracks||tracks>128||!division||((division&0x8000)&&(!(division&255)||![-24,-25,-29,-30].includes(d.getInt8(12)))))invalid('MIDI 轨道或时间单位无效');
  let offset=14;
  for(let i=0;i<tracks;i++){
    if(offset+8>d.byteLength||d.getUint32(offset)!==0x4d54726b)invalid('MIDI 轨道已截断');
    offset+=8+d.getUint32(offset+4);
    if(offset>d.byteLength)invalid('MIDI 轨道已截断');
  }
  if(offset!==d.byteLength)invalid('MIDI 文件长度无效');
}

// MIDI has no written voices, spelling or hand assignments. Produce a 4/4
// reading view on a 16th-note grid; NEVER quantize the performance events.
function midiNotation(score){
  const cells=new Map(),cues=[];
  let last=0;
  for(const n of score.notes){
    const t=Math.round(n.beat*4);
    if(!Number.isSafeInteger(t)||t<0||t>=16*MAX_BARS)invalid('MIDI 乐谱超过 512 个显示小节');
    last=Math.max(t,last);
    const cell=cells.get(t)??[];
    cell.push(n);cells.set(t,cell);
  }
  const names=['C','C','D','D','E','F','F','G','G','A','A','B'];
  const sharps=new Set([1,3,6,8,10]),lengths=[[16,'whole'],[8,'half'],[4,'quarter'],[2,'eighth'],[1,'16th']];
  const note=(n,len,staff,chord=false)=>{
    const pc=n?.midi%12;
    const pitch=n?'<pitch><step>'+names[pc]+'</step>'+(sharps.has(pc)?'<alter>1</alter>':'')+'<octave>'+(Math.floor(n.midi/12)-1)+'</octave></pitch>':'<rest/>';
    return '<note>'+(chord?'<chord/>':'')+pitch+'<duration>'+len[0]+'</duration><voice>'+staff+'</voice><type>'+len[1]+'</type><staff>'+staff+'</staff></note>';
  };
  const attributes='<attributes><divisions>4</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes>';
  const bars=[];
  for(let index=0;index<=Math.floor(last/16);index++){
    const voices=[];
    for(let staff=1;staff<=2;staff++){
      const out=[];
      const pitches=t=>(cells.get(index*16+t)??[]).filter(n=>staff===(n.midi<60?2:1));
      for(let t=0;t<16;){
        const ns=pitches(t);
        let gap=1;
        while(t+gap<16&&!pitches(t+gap).length)gap++;
        const want=ns.length?Math.max(1,Math.round(4*Math.min(...ns.map(n=>n.beats)))):gap;
        const len=lengths.find(([ticks])=>ticks<=Math.min(want,gap));
        if(ns.length){
          const unique=[...new Map(ns.map(n=>[n.midi,n])).values()].sort((a,b)=>a.midi-b.midi);
          unique.forEach((n,i)=>out.push(note(n,len,staff,i>0)));
        }else out.push(note(null,len,staff));
        t+=len[0];
      }
      voices.push(out.join(''));
    }
    for(let q=0;q<16;q++){const ns=cells.get(index*16+q);if(ns)cues.push({index,q:q/4,time:Math.min(...ns.map(n=>n.time))});}
    bars.push('<measure number="'+(index+1)+'">'+(!index?attributes:'')+voices[0]+'<backup><duration>16</duration></backup>'+voices[1]+'</measure>');
  }
  return {cues,xml:'<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1">'+bars.join('')+'</part></score-partwise>'};
}

function xmlPerformance(doc,title){
  if(doc.querySelector('parsererror'))invalid('MusicXML 解析失败');
  if(doc.getElementsByTagName('*').length>65000||doc.getElementsByTagName('note').length>MAX_NOTES||
     doc.getElementsByTagName('measure').length>MAX_BARS)invalid('MusicXML 乐谱过大');
  const score=readXml(doc); // Normalizes timewise scores, removes external markup.
  let total=0;
  for(const b of score.sequence){total+=b.notes.length;if(total>MAX_NOTES)invalid('展开反复后的乐谱过大');}
  const events=[],notes=[],pedals=[],cues=[],ties=new Map(),dynamics=new Map();
  let start=0;
  for(const bar of score.sequence){
    const onsets=new Set();
    for(const mark of bar.marks)events.push({q:start+mark.q,mark});
    for(const n of bar.notes){
      if(n.grace)continue; // written ornaments remain visible; performance is literal
      const q=start+n.q, id=[n.part,n.voice,n.staff,n.midi].join(':');
      const held=n.tieIn&&ties.get(id);
      if(held)held.end=q+n.duration;
      else {const entry={q,end:q+n.duration,n};events.push(entry);ties.set(id,entry);}
      if(!n.tieOut)ties.delete(id);
      if(!onsets.has(n.q)){events.push({q,cue:{index:bar.index,q:n.q}});onsets.add(n.q);}
    }
    start+=bar.span;
  }
  // Build one tempo map for all parts, including changes during sustained notes.
  const tempos=[{q:0,time:0,bpm:120}];
  events.sort((a,b)=>a.q-b.q||Number(!!b.mark)-Number(!!a.mark));
  for(const e of events){if(e.mark?.bpm>0){
    if(!Number.isFinite(e.mark.bpm)||e.q<0)invalid('MusicXML 速度无效');
    const prev=tempos.at(-1);
    tempos.push({q:e.q,time:prev.time+(e.q-prev.q)*60/prev.bpm,bpm:e.mark.bpm});
  }}
  const seconds=q=>{
    let l=0,r=tempos.length;while(l+1<r){const m=(l+r)>>1;if(tempos[m].q<=q)l=m;else r=m;}
    const t=tempos[l];return t.time+(q-t.q)*60/t.bpm;
  };
  for(const e of events){
    const time=seconds(e.q);
    if(e.mark){
      const {level:dynamic,part,pedal}=e.mark;if(dynamic)dynamics.set(part,dynamic);
      if(pedal){const off=['stop','no','0','discontinue'].includes(pedal);
        if(pedal==='change')pedals.push({time,cc:64,down:0});
        pedals.push({time,cc:64,down:off?0:1});}
    }else if(e.cue)cues.push({...e.cue,time});
    else notes.push({midi:e.n.midi,time,duration:Math.max(.015,seconds(e.end)-time),velocity:level((e.n.level||dynamics.get(e.n.part)||72)+e.n.accent)});
  }
  return check({title:(score.title||title).slice(0,200),format:'musicxml',notes,pedals,cues,
    duration:Math.max(seconds(start),...notes.map(n=>n.time+n.duration)),xml:new XMLSerializer().serializeToString(doc.documentElement)});
}

export async function loadPianoScore(file){
  if(!file||!Number.isFinite(file.size)||file.size<1||file.size>MAX_BYTES)invalid('请选择不超过 2 MiB 的 MIDI 或 MusicXML 文件');
  const bytes=new Uint8Array(await file.arrayBuffer()),title=xmlName(file.name)||'Untitled';
  if(bytes.byteLength!==file.size)invalid('文件长度发生变化');
  if(bytes[0]===77&&bytes[1]===84&&bytes[2]===104&&bytes[3]===100){
    checkSmf(bytes);
    const score=check(readMidi(bytes,title));
    return {...score,pedals:score.continuousPedals.map(p=>({...p,down:Number(p.down)})),format:'midi',...midiNotation(score)};
  }
  let xml=new TextDecoder('utf-8',{fatal:true}).decode(bytes).trim();
  if(!xml.startsWith('<')||/<!ENTITY\b|<!DOCTYPE[^>]*\[/i.test(xml))invalid('仅支持标准 MIDI 和未压缩、无实体声明的 MusicXML');
  xml=xml.replace(/<!DOCTYPE[^>]*>/i,'');
  return xmlPerformance(new DOMParser().parseFromString(xml,'application/xml'),title);
}


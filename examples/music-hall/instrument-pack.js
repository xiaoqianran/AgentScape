const LIMIT = {manifest:256*1024, sample:16*1024*1024, decoded:96*1024*1024, zones:1024};
export const PATCHES = Object.freeze({piano:"钢琴", cello:"大提琴", flute:"长笛", drums:"鼓组"});
export const midiTrackKey = note => [note.track,note.port??0,note.channel,note.program].join(":");
export const defaultPatch = note => note.percussion ? "drums" :
  note.program===42 ? "cello" : note.program===73 ? "flute" : "piano";

const relativePath = value => typeof value==="string" && value.length<=180 &&
  value.split("/").every(item=>item && item!=="." && item!==".." && !/[:\\\u0000-\u001f]/.test(item));
const range = v => Array.isArray(v) && v.length===2 &&
  v.every(n=>Number.isInteger(n) && n>=0 && n<=127) && v[0]<=v[1];
const cancelled = () => new DOMException("已取消音色加载","AbortError");

function instrumentsOf(manifest, files) {
  if (manifest?.version!==1 || typeof manifest.name!=="string" || !manifest.name.trim() ||
      typeof manifest.attribution!=="string" || !manifest.attribution.trim() ||
      !Array.isArray(manifest.instruments) || !manifest.instruments.length || manifest.instruments.length>4)
    throw new Error("音色包清单需要版本 1、名称、署名和乐器列表");
  const instruments=new Map();
  let count=0;
  for (const entry of manifest.instruments) {
    const {id,label,zones}=entry ?? {};
    if (!Object.hasOwn(PATCHES,id) || instruments.has(id) ||
        typeof label!=="string" || !label.trim() || !Array.isArray(zones) || !zones.length)
      throw new Error("音色包包含无效或重复乐器");
    instruments.set(id,{label,zones:zones.map(zone=>{
      const {file,rootMidi,keyRange=[rootMidi,rootMidi],velocityRange=[0,127]}=zone ?? {};
      if (++count>LIMIT.zones || !range(keyRange) || !range(velocityRange) || !range([rootMidi,rootMidi]))
        throw new Error("音色包采样区无效");
      const size=files.get(file)?.size;
      if (!relativePath(file) || !/\.wav$/i.test(file) || !size || size>LIMIT.sample)
        throw new Error("缺少或超出大小的 WAV 采样："+String(file));
      return {file,rootMidi,keyRange,velocityRange};
    })});
  }
  return instruments;
}

function decodedWaveBudget(header, fileBytes, outputSampleRate) {
  const view=new DataView(header), error=()=>new Error("音色包只接受单声道或立体声 PCM WAV");
  if (view.byteLength<44 || view.getUint32(0)!==0x52494646 || view.getUint32(8)!==0x57415645) throw error();
  let rate, channels, stride;
  for (let at=12; at+8<=view.byteLength;) {
    const tag=view.getUint32(at), size=view.getUint32(at+4,true), start=at+8;
    if (start+size>fileBytes) throw error();
    if (tag===0x666d7420 && size>=16 && start+16<=view.byteLength) {
      const format=view.getUint16(start,true), bits=view.getUint16(start+14,true);
      channels=view.getUint16(start+2,true);
      rate=view.getUint32(start+4,true);
      stride=view.getUint16(start+12,true);
      const pcm=format===1 || format===3 || (format===65534 && size>=40 &&
        start+40<=view.byteLength && view.getUint32(start+24,true)===1);
      if (!pcm || ![1,2].includes(channels) || ![8,16,24,32].includes(bits) ||
          rate<8000 || rate>192000 || stride!==channels*bits/8) throw error();
    } else if (tag===0x64617461 && stride && size && size%stride===0)
      return (Math.ceil(size/stride*outputSampleRate/rate)+8)*channels*4;
    at=start+size+(size%2);
  }
  throw error();
}

function pickZone(zones,note) {
  const velocity=Math.round(note.velocity*127);
  let selected;
  for (const zone of zones ?? []) {
    if (zone.keyRange[0]>note.midi || zone.keyRange[1]<note.midi ||
        zone.velocityRange[0]>velocity || zone.velocityRange[1]<velocity) continue;
    if (!selected || Math.abs(zone.rootMidi-note.midi)<Math.abs(selected.rootMidi-note.midi)) selected=zone;
  }
  return selected;
}

export async function openInstrumentPack(fileList,context) {
  const files=new Map();
  let root;
  for (const file of fileList) {
    const parts=(file.webkitRelativePath || file.name).split("/");
    const folder=parts.length>1 ? parts.shift() : "";
    const path=parts.join("/");
    if (root!==undefined && root!==folder || !relativePath(path) || files.has(path))
      throw new Error("请选择一个音色包目录");
    root=folder;
    files.set(path,file);
  }
  const descriptor=files.get("manifest.json");
  if (!descriptor || descriptor.size>LIMIT.manifest) throw new Error("音色包缺少有效的 manifest.json");
  let manifest;
  try { manifest=JSON.parse(await descriptor.text()); }
  catch { throw new Error("音色包 manifest.json 不是有效 JSON"); }
  const instruments=instrumentsOf(manifest,files), cache=new Map();
  let cached=0, queue=Promise.resolve();
  async function decode(path,guarded,pinned) {
    const existing=cache.get(path);
    if (existing) {
      cache.delete(path);
      cache.set(path,existing);
      return existing.buffer;
    }
    if (!guarded()) throw cancelled();
    const file=files.get(path);
    const estimate=decodedWaveBudget(await file.slice(0,65536).arrayBuffer(),file.size,context.sampleRate);
    for (const [key,entry] of cache) {
      if (cached+estimate<=LIMIT.decoded) break;
      if (pinned.has(key)) continue;
      cache.delete(key);
      cached-=entry.bytes;
    }
    if (cached+estimate>LIMIT.decoded) throw new Error("本曲所需音色超过 96 MiB 解码预算");
    const encoded=await file.arrayBuffer();
    if (!guarded()) throw cancelled();
    const buffer=await context.decodeAudioData(encoded);
    if (!guarded()) throw cancelled();
    const bytes=buffer.length*buffer.numberOfChannels*4;
    if (!Number.isSafeInteger(bytes) || bytes<=0 || cached+bytes>LIMIT.decoded)
      throw new Error("本曲所需音色超过 96 MiB 解码预算");
    cache.set(path,{buffer,bytes});
    cached+=bytes;
    return buffer;
  }
  return {
    name:manifest.name, attribution:manifest.attribution,
    label:id=>instruments.get(id)?.label,
    prepare(notes, select, guarded=()=>true) {
      const task=queue.then(async()=>{
        if (!guarded()) throw cancelled();
        const chosen=new Map(), prepared=new Map(), covered=new Set(), pinned=new Set();
        for (const note of notes) {
          const id=select(note), zone=pickZone(instruments.get(id)?.zones,note);
          if (!zone) continue;
          covered.add(note);
          if (!chosen.has(id)) chosen.set(id,new Set());
          chosen.get(id).add(zone);
        }
        for (const [id,zones] of chosen) {
          const decoded=[];
          for (const {file,...zone} of zones) {
            const buffer=await decode(file,guarded,pinned);
            pinned.add(file);
            decoded.push({...zone,buffer});
          }
          prepared.set(id,decoded);
        }
        return {prepared,covered};
      });
      queue=task.catch(()=>{});
      return task;
    },
  };
}

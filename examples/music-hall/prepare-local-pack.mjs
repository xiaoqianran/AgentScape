import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, existsSync, renameSync, rmSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';

const base='.tmp/music-hall-audio';
const [pianoPath=base+'/piano/selection.json', ensemblePath=base+'/ensemble/selection.json',
  outputPath=base+'/concert-pack']=process.argv.slice(2);
const output=resolve(outputPath);
if (existsSync(output)) throw new Error('音色包目录已存在，不覆盖：'+output);
const piano=JSON.parse(readFileSync(pianoPath,'utf8'));
const ensemble=JSON.parse(readFileSync(ensemblePath,'utf8'));
if (piano.license!=='CC-BY-4.0' || piano.recordedModel!=='Steinway Model D' ||
    !Array.isArray(piano.samples) || !Array.isArray(ensemble.samples) ||
    piano.samples.length!==6 || ensemble.samples.length!==9)
  throw new Error('缺少这次试验的已核验来源清单');

const patches=[
  {id:'piano',label:'施坦威 D 实录 · 三个根音／两层力度',zones:[]},
  {id:'cello',label:'大提琴组 · 实录',zones:[]},
  {id:'flute',label:'长笛 · 实录',zones:[]},
  {id:'drums',label:'底鼓／军鼓／闭合踩镲 · 实录',zones:[]},
];
const ranges={
  cello:{36:[36,46],57:[47,62],67:[63,72]},
  flute:{60:[55,67],76:[68,84],93:[85,96]},
  drums:{36:[36,36],38:[38,38],42:[42,42]},
};
const attribution='bitKlavier Grand / Piano Bar (CC BY 4.0), Andrés Villalta, Matt Wang, Jeff Gordon, Katie Chou, Christien Ayers, Dan Trueman; Notefall web encoding; Versilian VSCO 2 CE and VCSL (CC0). 详见 SOURCES.json。';
const sources={piano,ensemble,changes:'选取键区和力度层；钢琴由 Notefall 的 Ogg 转成 PCM16 WAV，未逐样本归一化；其他 WAV 保留原字节。',output:[]};
mkdirSync(dirname(output),{recursive:true});
const temp=mkdtempSync(join(dirname(output),'.concert-pack-'));
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
try {
  for (const {id} of patches) mkdirSync(join(temp,id));
  function add(sample,id,base,keyRange,velocityRange=[0,127]) {
    const {file,rootMidi,sha256}=sample;
    if (basename(file)!==file || !keyRange || !patches.some(patch=>patch.id===id))
      throw new Error('本地音色清单条目无效');
    const src=resolve(dirname(base),file), original=readFileSync(src);
    if (digest(original)!==sha256) throw new Error('原采样 SHA-256 不匹配：'+file);
    const rel=id+'/'+basename(file,extname(file))+'.wav', dest=join(temp,rel);
    if (id==='piano') {
      if (extname(file)!=='.ogg') throw new Error('钢琴转换仅接受已核验的 Ogg 样本');
      const transcode=spawnSync('ffmpeg',['-nostdin','-hide_banner','-loglevel','error','-n','-i',src,
        '-vn','-map_metadata','-1','-c:a','pcm_s16le',dest],{timeout:15000});
      if (transcode.status!==0) throw new Error('钢琴 WAV 转换失败：'+(transcode.error?.message || transcode.stderr?.toString()));
    } else {
      if (sample.license!=='CC0-1.0' || extname(file)!=='.wav') throw new Error('合奏包只接受已核验的 CC0 WAV');
      writeFileSync(dest,original,{flag:'wx'});
    }
    patches.find(patch=>patch.id===id).zones.push({file:rel,rootMidi,keyRange,velocityRange});
    const converted=readFileSync(dest);
    sources.output.push({file:rel,bytes:converted.length,sha256:digest(converted)});
  }
  for (const sample of piano.samples) add(sample,'piano',pianoPath,sample.keyboardRange,sample.velocityRange);
  for (const sample of ensemble.samples) add(sample,sample.instrumentId,ensemblePath,ranges[sample.instrumentId]?.[sample.rootMidi]);
  writeFileSync(join(temp,'manifest.json'),JSON.stringify({version:1,name:'音乐厅实录四轨试验包',attribution,instruments:patches},null,2));
  writeFileSync(join(temp,'SOURCES.json'),JSON.stringify(sources,null,2));
  renameSync(temp,output);
  console.log('音色包已就绪：'+output+'；'+sources.output.length+' 个采样，'+
    sources.output.reduce((total,sample)=>total+sample.bytes,0)+' 字节 WAV');
} catch (error) {
  rmSync(temp,{recursive:true,force:true});
  throw error;
}

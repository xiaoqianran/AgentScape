// Accept only reproducible, quality-preserving gains on the same workload.
const variants=['cloud','cloud-skip','gtao-load','gtao-gather','gtao-guide'];
const median=values=>[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const finiteNonnegative=n=>Number.isFinite(n)&&n>=0;
function validMetric(m,ao=false){
  return finiteNonnegative(m?.mae)&&Number.isInteger(m.max)&&m.max>=0&&m.max<=255&&
    finiteNonnegative(m.over1)&&m.over1<=1&&m.range?.length===2&&
    m.range.every(x=>Number.isInteger(x)&&x>=0&&x<=255)&&m.range[1]-m.range[0]>20&&
    (!ao||(Number.isSafeInteger(m.edges)&&m.edges>0&&finiteNonnegative(m.edgeMae)));
}
function motionQuality(motion){
  if(motion?.frames!==8||motion.reports?.length!==16)return null;
  for(let i=0;i<16;i++){
    const row=motion.reports[i],repeat=i>=8;
    if(row?.frame!==i%8||row.pass!==(repeat?'A-repeat':'B')||
      !row.pose||!['x','z','thin'].every(k=>Number.isFinite(row.pose[k]))||
      !validMetric(row.rgb)||!validMetric(row.ao,true))return null;
    if(repeat&&!equal(row.pose,motion.reports[i-8].pose))return null;
  }
  return motion.reports.every(({pass,rgb,ao})=>pass==='A-repeat'
    ?rgb.max===0&&rgb.mae===0&&rgb.over1===0&&ao.max===0&&ao.mae===0&&ao.over1===0&&ao.edgeMae===0
    :rgb.max<=1&&rgb.over1===0&&ao.max<=1&&ao.over1===0&&ao.edgeMae<=1);
}

export function evaluateHillclimb(report) {
  const fail=reason=>({accepted:false,valid:false,reason});
  if(report?.adapter?.vendor!=='nvidia'||report.adapter.fallback!==false||
    !variants.includes(report.variant)||report.pairs!==5||report.frames!==24||report.warmup!==12||
    report.resolution?.join('x')!=='3840x2160'||report.report?.length!==10||report.images?.length!==3)
    return fail('INVALID_PROTOCOL');
  const rows=report.report,work=rows[0]?.work;
  const effects=['gtao','bloom','volumetric-clouds','shadowed-light-shafts','smaa'];
  const validWork=r=>{
    const extra=report.variant==='gtao-guide'&&r.variant==='B'?1:0;
    if(extra?!equal(r.guide,{width:1920,height:1080}):r.guide!=null)return false;
    const w=r.work;
    return w&&Number.isInteger(w.drawCalls)&&w.drawCalls>extra&&Number.isInteger(w.triangles)&&w.triangles>extra&&
      equal({...w,drawCalls:w.drawCalls-extra,triangles:w.triangles-extra},work);
  };
  if(rows.some(r=>r.health!=='ready'||r.gpu?.samples!==24||
    !Number.isFinite(r.gpu?.p50)||r.gpu.p50<=0||!Number.isFinite(r.gpu?.p95)||r.gpu.p95<r.gpu.p50||
    !validWork(r)||!equal(r.effects,effects)||
    r.work?.gtao?.samples!==24||r.work?.gtao?.resolutionScale!==.5||
    r.work?.gtao?.reconstruction!=='bilateral'||r.work?.cloud?.steps!==20||
    r.work?.shafts?.steps!==32||r.work?.shafts?.status!=='active'))
    return fail('INVALID_MEASUREMENT');
  const changes=[];
  for(let pair=1;pair<=5;pair++){
    const group=rows.slice((pair-1)*2,pair*2);
    if(group.some(r=>r.pair!==pair)||group.map(r=>r.variant).join('')!==(pair%2?'AB':'BA'))return fail('INVALID_PAIR_ORDER');
    const a=group.find(r=>r.variant==='A'),b=group.find(r=>r.variant==='B');
    changes.push({p50:(a.gpu.p50-b.gpu.p50)/a.gpu.p50*100,p95:(a.gpu.p95-b.gpu.p95)/a.gpu.p95*100});
  }
  const dynamicQuality=motionQuality(report.motion);
  if(dynamicQuality===null)return fail('INVALID_MOTION_PROTOCOL');
  const quality=report.images.every(({difference:d,baselineRepeat:r})=>
    validMetric(d)&&d.max<=1&&d.over1===0&&r?.max===0&&r.mae===0&&r.over1===0)&&dynamicQuality;
  const p50=median(changes.map(r=>r.p50)),p95=median(changes.map(r=>r.p95)),wins=changes.filter(r=>r.p50>0).length;
  const accepted=quality&&wins>=4&&p50>=5&&p95>=0;
  return {valid:true,accepted,quality,dynamicQuality,pairedP50Percent:p50,pairedP95Percent:p95,wins,
    reason:!quality?'IMAGE_REGRESSION':accepted?'ACCEPT':'INSUFFICIENT_GAIN'};
}

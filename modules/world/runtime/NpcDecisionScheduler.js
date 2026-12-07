/**
 * Deterministic, work-conserving NPC decision admission.
 * The calendar reserves four foreground, two normal, one background and
 * one global round-robin slot per eight saturated admissions. Unused
 * slots are borrowed. Global service prevents tier migration starving an
 * actor that remains eligible. Eligibility and execution stay in Runtime.
 */
const CALENDAR=['foreground','normal','foreground','background','foreground','normal','foreground','all'];

function lowerBound(entries,id){
  if(id==null)return 0;
  let lo=0,hi=entries.length;
  while(lo<hi){
    const mid=(lo+hi)>>>1;
    if(entries[mid][0].localeCompare(id)<0)lo=mid+1;else hi=mid;
  }
  return lo===entries.length?0:lo;
}

export class NpcDecisionScheduler {
  constructor(){this.reset();}
  reset(){this.nextIds={};this.slot=0;}

  run(entries,tierFor,admit,limit){
    if(!entries.length)return 0;
    const lanes={all:entries,foreground:[],normal:[],background:[]};
    for(const entry of entries)lanes[tierFor(...entry)].push(entry);
    const mixed=['foreground','normal','background'].filter(lane=>lanes[lane].length>0).length>1;
    const scans={},served=new Set();
    const take=lane=>{
      const list=lanes[lane];
      if(!list.length)return false;
      const scan=scans[lane]??={index:lowerBound(list,this.nextIds[lane]),remaining:list.length};
      while(scan.remaining>0){
        const entry=list[scan.index];
        scan.index=(scan.index+1)%list.length;scan.remaining--;
        if(served.has(entry[0])||!admit(...entry))continue;
        served.add(entry[0]);this.nextIds[lane]=list[scan.index][0];
        return true;
      }
      return false;
    };
    let decisions=0;
    while(decisions<limit){
      if(!mixed){
        if(!take('all'))break;
      }else{
        let admitted=false;
        for(let tries=0;tries<CALENDAR.length;tries++){
          const lane=CALENDAR[this.slot];
          this.slot=(this.slot+1)%CALENDAR.length;
          if(take(lane)){admitted=true;break;}
        }
        if(!admitted)break;
      }
      decisions++;
    }
    return decisions;
  }
}

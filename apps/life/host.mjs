import {startLifeHttpHost} from './domain/residents/LifeHostHttp.mjs';
const {LIFE_HOST_DIR:directory,LIFE_UI_ORIGIN:origin,LIFE_HOST_PORT:port='39016',
  LIFE_OPERATOR_TOKEN:operator,LIFE_PLAYER_TOKEN:player,LIFE_A_TOKEN:life_resident_a,LIFE_B_TOKEN:life_resident_b}=process.env;
if(!directory)throw Error('Set LIFE_HOST_DIR to a private host directory');
import {industryPolicy,lifeModelPolicy} from '../agent-host/LifeModelPolicy.js';
const mode=process.env.LIFE_AUTONOMY;
if(mode&&!['off','rule','hybrid','utility','goap','duo'].includes(mode))throw Error('Invalid LIFE_AUTONOMY');
const autonomy=mode==='hybrid'?{policy:lifeModelPolicy(process.env,total=>console.info('Life A · model tokens:',total))}:mode==='rule'?{}:['goap','utility','duo'].includes(mode)?{policy:mode}:null;
if(process.env.LIFE_INDUSTRY){
  if(mode!=='duo'||!['rule','model'].includes(process.env.LIFE_INDUSTRY))throw Error('Use LIFE_AUTONOMY=duo with LIFE_INDUSTRY=rule or model');
  autonomy.industry=process.env.LIFE_INDUSTRY==='model'?{policy:industryPolicy(process.env,n=>console.info('Life industry tokens',n))}:{};
}
const server=await startLifeHttpHost({directory,origin,autonomy,port:Number(port),tokens:{operator,player,life_resident_a,life_resident_b}});
console.log('Life host listening on http://127.0.0.1:'+server.port);
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,async()=>{await server.close();});

import {startLifeHttpHost} from './domain/residents/LifeHostHttp.mjs';
const {LIFE_HOST_DIR:directory,LIFE_UI_ORIGIN:origin,LIFE_HOST_PORT:port='39016',
  LIFE_OPERATOR_TOKEN:operator,LIFE_PLAYER_TOKEN:player,LIFE_A_TOKEN:life_resident_a,LIFE_B_TOKEN:life_resident_b}=process.env;
if(!directory)throw Error('Set LIFE_HOST_DIR to a private host directory');
const server=await startLifeHttpHost({directory,origin,port:Number(port),tokens:{operator,player,life_resident_a,life_resident_b}});
console.log('Life host listening on http://127.0.0.1:'+server.port);
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,async()=>{await server.close();});

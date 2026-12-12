import {SpzWriter} from '@sparkjsdev/spark';
export async function buildGaussianResearchFixture({shDegree=3,layered=false}={}){
 const writer=new SpzWriter({numSplats:8192,shDegree});
 for(let i=0;i<8192;i++){
   const cluster=Math.floor(i/512),j=i%512,angle=j*2.399963229728653,z=1-2*(j+.5)/512,r=Math.sqrt(1-z*z),side=j%2;
   if(layered){
     const row=Math.floor(j/2),x=(row%16-7.5)*.065,y=(Math.floor(row/16)-7.5)*.065;
     writer.setCenter(i,2+(cluster%8)*4+x,2+Math.floor(cluster/8)*4+y,2+(side?.07:-.07));
     writer.setAlpha(i,.88);writer.setRgb(i,side?.08:.92,.12,side?.92:.08);writer.setScale(i,.06,.06,.018);writer.setQuat(i,0,0,0,1);
   }else{
     writer.setCenter(i,2+(cluster%8)*4+.6*r*Math.cos(angle),2+Math.floor(cluster/8)*4+.6*z,2+.6*r*Math.sin(angle));
     writer.setAlpha(i,.85);writer.setRgb(i,cluster%2?.85:.2,.45,cluster%2?.15:.8);writer.setScale(i,.045,.045,.045);writer.setQuat(i,0,0,0,1);
   }
   if(shDegree)writer.setSh(i,...[9,15,21].slice(0,shDegree).map((size,band)=>Float32Array.from({length:size},(_,k)=>.14/(band+1)*Math.sin(k*.72+cluster*.4)+.12*Math.sin(angle+k*.6)/(band+1)+(layered?(side?1:-1)*.12/(band+1):0))));
 }
 return writer.finalize();
}
export function defaultResearchViews(){
 const target=[16,4,2],v=(id,position,split)=>({id,position,target,split,fov:55,near:.1,far:400});
 return [v('front-far',[16,4,-200],'fit'),v('front-mid',[16,4,-85],'fit'),v('back-far',[16,4,204],'fit'),v('back-mid',[16,4,89],'fit'),
   v('oblique-left',[-46,25,-75],'holdout'),v('oblique-right',[80,18,73],'holdout'),v('upper',[16,78,-62],'holdout'),v('close',[16,4,-5],'holdout')];
}

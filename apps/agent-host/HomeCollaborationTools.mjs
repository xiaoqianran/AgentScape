// Optional host composition beside registerActorTools. Never register an author handle on a reviewer's server.
import {z} from 'zod/v4';
const id=z.uuid(),version=z.string().regex(/^[a-f0-9]{64}$/),verdict=z.enum(['approve','changes-requested']);
function tool(server,handle,name,description,fields,call){
  server.registerTool(name,{description,inputSchema:z.object(fields).strict()},async args=>{
    try{
      const value=await call(args);
      if(value instanceof Blob){
        const data=Buffer.from(await value.arrayBuffer()).toString('base64');
        handle.assertLive();return {content:[{type:'image',mimeType:'image/png',data}]};
      }
      handle.assertLive();
      return {content:[{type:'text',text:JSON.stringify(value)}]};
    }catch(error){
      const code=/^(?:PUBLICATION|HOME_REVIEW)_[A-Z_]+$/.test(error?.code??'')?error.code:'HOME_REVIEW_FAILED';
      return {isError:true,content:[{type:'text',text:JSON.stringify({code})}]};
    }
  });
}
export function registerHomeAuthorTools(server,author){
  tool(server,author,'home_review_offer','Request a review of one immutable published version.',{id,version},a=>author.offer(a.id,a.version));
  tool(server,author,'home_review_cancel','Cancel your outstanding assignment.',{id},a=>author.cancel(a.id));
  tool(server,author,'home_review_history','Read the bounded log for this resident pair.',{},()=>author.history());
  tool(server,author,'home_review_verify','Compare the reply evidence with your publication.',{id},a=>author.verify(a.id));
}
export function registerHomeReviewerTools(server,reviewer){
  tool(server,reviewer,'home_review_inbox','Read offers for this reviewer binding.',{},()=>reviewer.inbox());
  for(const name of ['accept','decline','read'])
    tool(server,reviewer,'home_review_'+name,`${name} an assigned published-work review.`,{id},a=>reviewer[name](a.id));
  tool(server,reviewer,'home_review_reply','Submit a verdict after reading the authorized PNG.',{id,verdict},a=>reviewer.reply(a.id,a.verdict));
}

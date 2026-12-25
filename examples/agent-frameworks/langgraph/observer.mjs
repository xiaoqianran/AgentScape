import {Annotation, END, START, StateGraph} from '@langchain/langgraph';

const State = Annotation.Root({observation:Annotation()});
// Import only in a trusted server-side consumer. No Pi, DSH, LLM, credential,
// tools added by the framework, or framework-specific protocol on the wire.
export const observer = {
  id:'langgraph-observer', label:'LangGraph observer',
  async run({tools,signal}) {
    const observe=tools.find(tool=>tool.name==='scene_observe');
    if(!observe) throw new Error('scene_observe not available');
    // Bind the graph and its tools to this run; never cache authorization.
    const graph=new StateGraph(State)
      .addNode('observe',async()=>{
        const result=await observe.execute('observe-current-world',{});
        if(result.isError) throw new Error('World observation failed');
        return {observation:result.content?.find(c=>c.type==='text')?.text ?? ''};
      }).addEdge(START,'observe').addEdge('observe',END).compile();
    const {observation}=await graph.invoke({observation:''},{signal});
    return {message:observation,finishReason:'stop',usage:{modelCalls:0}};
  },
};

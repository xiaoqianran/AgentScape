import React, {StrictMode,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {createSceneObserver,listNativeScenes} from 'agentscape3d-engine';
import {World} from './World.jsx';

function App(){
  const [moved,setMoved]=useState(false);
  const [show,setShow]=useState(true);
  const [rows,setRows]=useState([]);
  function scan(){
    setRows(listNativeScenes().filter(scene=>scene.source==='fiber').map(scene=>({
      id:scene.id,items:createSceneObserver(scene).semantics().items.map(item=>({
        name:item.name,label:item.label,source:item.source,code:item.code,category:item.category,
        position:item.worldPosition,relations:item.relations.map(r=>r.kind)
      }))
    })));
  }
  return <main>
    <button onClick={()=>setMoved(v=>!v)}>移动杯子</button>
    <button onClick={()=>setShow(v=>!v)}>切换画布</button>
    <button onClick={scan}>扫描场景</button>
    <div style={{display:'flex',height:300}}>
      {show&&<World label="CoffeeCup" moved={moved}/>}
      <World label="Book"/>
    </div>
    <pre>{JSON.stringify(rows,null,2)}</pre>
  </main>;
}
createRoot(document.getElementById('root')).render(<StrictMode><App/></StrictMode>);
